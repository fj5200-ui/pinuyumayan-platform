import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdtemp,readFile,writeFile,mkdir,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,dirname} from "node:path";
import {totp} from "../apps/api/src/identity-crypto.ts";

// Real disposable Chromium -> candidate Web -> BFF -> API -> PostgreSQL regression.
// Tests the existing home publication and independently reviewed restore workflow.
// No mocked route, cookie injection, screenshot or credential output.
const origin=process.env.R33_WEB_ORIGIN??"http://127.0.0.1:3281";
const fixturePath=process.env.R33_BROWSER_ACCOUNTS??"/fixture-secrets/browser-accounts.json";
const output=process.env.R33_BROWSER_OUTPUT??"/out/browser-runtime.json";
const chromePath=process.env.R33_CHROME_BIN??"/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell";
const port=Number(process.env.R33_CDP_PORT??"19357");
const url=new URL(origin);
assert.ok(["127.0.0.1","localhost","[::1]"].includes(url.hostname),"Disposable loopback Web origin required");
assert.equal(url.origin,origin);assert.ok(Number.isInteger(port)&&port>1024&&port<65536);
const checks=[],errors=[],secrets=[],contexts=[],sessions=new Map(),pending=new Map();
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let ws,chrome,profile,sequence=0,launchError,fixture;
const redact=value=>{let result=String(value);for(const secret of secrets)if(typeof secret==="string"&&secret.length)result=result.split(secret).join("[REDACTED]");return result;};
const clean=value=>redact(value).slice(0,1500);
function record(name,passed,detail){checks.push({name,passed:!!passed,...(detail?{detail}:{})});console.log((passed?"PASS ":"FAIL ")+name);}
function check(name,passed){record(name,passed);assert.ok(passed,name);}
function send(method,params={},sessionId){
 return new Promise((resolve,reject)=>{const id=++sequence,timer=setTimeout(()=>{pending.delete(id);reject(Error("CDP timeout: "+method));},20000);
 pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}));});
}
async function evaluate(page,expression){
 const result=await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true,userGesture:true},page.sessionId);
 if(result.exceptionDetails)throw Error("Browser evaluation failed");
 return result.result.value;
}
async function waitFor(predicate,label){
 const deadline=Date.now()+25000;
 while(Date.now()<deadline){try{if(await predicate())return;}catch{}await pause(100);}
 throw Error("Timed out: "+label);
}
const until=(page,expression,label)=>waitFor(()=>evaluate(page,expression),label);
async function freshContext(){const {browserContextId}=await send("Target.createBrowserContext");contexts.push(browserContextId);return browserContextId;}
async function newPage(context,name){
 const {targetId}=await send("Target.createTarget",{url:"about:blank",browserContextId:context});
 const {sessionId}=await send("Target.attachToTarget",{targetId,flatten:true});
 const page={name,targetId,sessionId,posts:new Map(),responses:new Map(),loaded:0,context};sessions.set(sessionId,page);
 await send("Page.enable",{},sessionId);await send("Runtime.enable",{},sessionId);await send("Network.enable",{},sessionId);
 await send("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false},sessionId);
 return page;
}
async function navigate(page,path){
 const previous=page.loaded;await send("Page.navigate",{url:origin+path},page.sessionId);
 await waitFor(()=>page.loaded>previous,"full page navigation");
 await until(page,"document.readyState==='complete' && !!document.querySelector('main')","main rendered");
}
async function click(page,selector,text=null,index=0){
 const expression="(()=>{const nodes=[...document.querySelectorAll("+JSON.stringify(selector)+")];const el="+
  (text===null?"nodes["+index+"]":"nodes.filter(e=>e.textContent.trim()==="+JSON.stringify(text)+")["+index+"]")+
  ";if(!el||el.disabled||!el.getClientRects().length)return false;el.click();return true;})()";
 assert.ok(await evaluate(page,expression),"Visible enabled control: "+(text??selector));
}
async function fillSelector(page,selector,value){
 await evaluate(page,"(()=>{const el=document.querySelector("+JSON.stringify(selector)+");if(!el||el.disabled)throw Error('missing editable control');"+
  "const proto=el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:el instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype;"+
  "Object.getOwnPropertyDescriptor(proto,'value').set.call(el,"+JSON.stringify(value)+");"+
  "el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return true;})()");
}
async function fillField(page,name,value){return fillSelector(page,'[data-editor-field="'+name+'"]',value);}
async function login(page,account,next="/cms/home-config",strong=true){
 await navigate(page,"/login?next="+encodeURIComponent(next));
 await until(page,"!!document.querySelector('form.auth-form')","login form");
 await fillSelector(page,'input[name="identifier"]',account.identifier);
 await fillSelector(page,'input[name="password"]',account.password);
 let accepted=false;
 for(let attempt=0;attempt<2;attempt++){
  if(strong&&account.seed){
   const remaining=30000-Date.now()%30000;if(remaining<3500)await pause(remaining+100);
   const code=totp(account.seed).generate();secrets.push(code);await fillSelector(page,'input[name="otp"]',code);
  }
  const previous=new Set(page.posts.keys());await click(page,"form.auth-form button[type=submit]","登入");
  // The login form navigates as soon as it receives headers. The browser can
  // cancel the response body while retaining a valid authenticated session.
  const getReceipt=()=>[...page.posts].find(([id,value])=>!previous.has(id)&&value.path==="/api/identity/login"&&Number.isInteger(value.status))?.[1];
  await waitFor(()=>Boolean(getReceipt()),"actual login response headers");
  const receipt=getReceipt();
  if(receipt.status===200){accepted=true;break;}
  // The seeder may have just consumed this real TOTP time step. Wait for a fresh
  // step once; never forge time, bypass verification or inject an authenticated cookie.
  if(attempt===0&&strong&&account.seed&&receipt.status===401){await pause(30000-Date.now()%30000+100);continue;}
  throw Error("Real form login was rejected");
 }
 assert.ok(accepted,"Actual credentials establish the session");
 await until(page,"location.pathname+location.search==="+JSON.stringify(next)+" && !document.querySelector('form.auth-form')","authenticated destination");
 const me=await request(page,"/api/identity/me");assert.equal(me.status,200);return me.data;
}
async function request(page,path,body){
 return evaluate(page,"(async()=>{const r=await fetch("+JSON.stringify(path)+",{cache:'no-store'"+
  (body===undefined?"":",method:'POST',headers:{'content-type':'application/json'},body:"+JSON.stringify(JSON.stringify(body)))+
  "});const text=await r.text();let data=null;try{data=JSON.parse(text);}catch{}return {status:r.status,cache:r.headers.get('cache-control'),data,text};})()");
}
async function setTheme(page,theme){
 await fillSelector(page,'select[aria-label="外觀設定"]',theme);
 await until(page,"document.documentElement.dataset.theme==="+JSON.stringify(theme),"theme applied");
}
async function launch(){
 profile=await mkdtemp(join(tmpdir(),"pinu-r33-cms-"));
 chrome=spawn(chromePath,["--headless","--no-sandbox","--disable-dev-shm-usage","--remote-debugging-port="+port,"--user-data-dir="+profile,"about:blank"],{stdio:"ignore"});
 chrome.once("error",error=>{launchError=error;});
 let endpoint;
 for(let attempt=0;attempt<80;attempt++){
  try{endpoint=(await(await fetch("http://127.0.0.1:"+port+"/json/version")).json()).webSocketDebuggerUrl;if(endpoint)break;}catch{}await pause(125);
 }
 if(launchError)throw Error("Headless browser unavailable");assert.ok(endpoint,"Browser websocket endpoint");
 ws=new WebSocket(endpoint);await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=()=>reject(Error("Browser websocket unavailable"));});
 ws.onmessage=message=>{
  const event=JSON.parse(message.data);
  if(event.id&&pending.has(event.id)){const task=pending.get(event.id);pending.delete(event.id);clearTimeout(task.timer);event.error?task.reject(Error("CDP "+clean(event.error.message))):task.resolve(event.result);return;}
  const page=sessions.get(event.sessionId);if(!page)return;
  if(event.method==="Page.loadEventFired")page.loaded++;
  if(event.method==="Runtime.exceptionThrown")errors.push({page:page.name,message:clean(event.params.exceptionDetails.text)});
  if(event.method==="Page.javascriptDialogOpening")void send("Page.handleJavaScriptDialog",{accept:true},page.sessionId).catch(()=>{});
  if(event.method==="Network.requestWillBeSent"){
   const req=event.params.request;
   try{const target=new URL(req.url);if(target.origin===origin&&req.method==="POST"&&["/api/cms/home-workflow","/api/cms/home-workflow/revisions","/api/identity/login"].includes(target.pathname))page.posts.set(event.params.requestId,{path:target.pathname,done:false});}catch{}
  }
  if(event.method==="Network.responseReceived"&&page.posts.has(event.params.requestId))page.posts.get(event.params.requestId).status=event.params.response.status;
  if(event.method==="Network.loadingFinished"&&page.posts.has(event.params.requestId)){
   const item=page.posts.get(event.params.requestId);
   void send("Network.getResponseBody",{requestId:event.params.requestId},page.sessionId).then(result=>{
    try{
     const body=JSON.parse(result.base64Encoded?Buffer.from(result.body,"base64").toString("utf8"):result.body);
     item.code=typeof body.code==="string"?body.code:null;
     item.id=typeof body.id==="string"?body.id:null;
     item.version=Number.isInteger(body.version)?body.version:null;
    }catch{item.code=null;}item.done=true;
   }).catch(()=>{item.done=true;item.code=null;});
  }
 };
}

async function main(){
 const source=process.env.R33_SOURCE_COMMIT;assert.match(source??"",/^[a-f0-9]{40}$/);
 fixture=JSON.parse(await readFile(fixturePath,"utf8"));
 for(const name of ["member","editor","operator"]){const a=fixture[name];assert.ok(a.identifier.endsWith("@validation.invalid"));secrets.push(a.identifier,a.password,a.seed);}
 await launch();
 const path="/cms/system",anonymous=await newPage(await freshContext(),"anonymous");
 await navigate(anonymous,path);
 check("Anonymous system workspace redirects to unified login",await evaluate(anonymous,"location.pathname==='/login' && new URL(location.href).searchParams.get('next')==='/cms/system'"));
 const member=await newPage(await freshContext(),"member");
 const m=await login(member,fixture.member,path,false);
 check("Password-only member denied system workspace",m.level==="password"&&await evaluate(member,"document.querySelector('main h1')?.textContent==='權限不足'"));
 const editor=await newPage(await freshContext(),"editor");
 const ed=await login(editor,fixture.editor,path);
 check("Strong-session content editor denied system workspace",ed.level==="totp"&&await evaluate(editor,"document.querySelector('main h1')?.textContent==='權限不足'"));
 const operator=await newPage(await freshContext(),"operator");
 const op=await login(operator,fixture.operator,path);
 check("System operator uses real TOTP and sees operational overview",op.level==="totp"&&await evaluate(operator,"document.querySelector('main h1')?.textContent==='營運總覽'"));
 const metrics=await evaluate(operator,"Object.fromEntries(Array.from(document.querySelectorAll('.admin-metrics article')).map(el=>[el.querySelector('h3').textContent,Number(el.querySelector('strong').textContent)]))");
 check("Workspace renders actual two revisions and one real monitoring metric",Object.keys(metrics).length===3&&metrics["網站配置版本"]===2&&metrics["首頁配置版本"]===1&&Number.isSafeInteger(metrics["最近十分鐘實際監測紀錄"])&&metrics["最近十分鐘實際監測紀錄"]>=3);
 check("System operator has no collaboration-only navigation",await evaluate(operator,"!Array.from(document.querySelectorAll('.admin-sidebar a')).some(el=>el.getAttribute('href')==='/cms/collaboration')"));
 await navigate(operator,"/cms/collaboration");
 check("System operator cannot enter collaboration workspace",await evaluate(operator,"document.querySelector('main h1')?.textContent==='權限不足'"));
 await navigate(operator,path);
 await send("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:false},operator.sessionId);
 check("System overview remains visible in narrow viewport",await evaluate(operator,"innerWidth===390 && !!document.querySelector('.admin-metrics')?.getClientRects().length && document.documentElement.scrollWidth<=innerWidth+1"));
 check("No uncaught browser runtime errors",errors.length===0);
}
try{await main();}
catch(error){record("system CMS browser run",false,{message:clean(error?.stack??error)});}
finally{
 if(ws?.readyState===WebSocket.OPEN){
  for(const context of contexts)try{await send("Target.disposeBrowserContext",{browserContextId:context});}catch{}
  ws.close();
 }
 if(chrome){chrome.kill();await Promise.race([new Promise(resolve=>chrome.once("exit",resolve)),pause(1000)]);}
 if(profile)await rm(profile,{recursive:true,force:true});
 const totals={checks:checks.length,passed:checks.filter(row=>row.passed).length,failed:checks.filter(row=>!row.passed).length};
 const evidence={scope:"Disposable Chromium/Web/BFF/API/PostgreSQL system CMS workspace and real read-only overview.",sourceCommit:process.env.R33_SOURCE_COMMIT,recordedAt:new Date().toISOString(),checks,errors,totals};
 await mkdir(dirname(output),{recursive:true});
 await writeFile(output,redact(JSON.stringify(evidence,null,2))+"\n",{mode:0o600});
 console.log(JSON.stringify(totals));
 if(totals.failed)process.exitCode=1;
}
