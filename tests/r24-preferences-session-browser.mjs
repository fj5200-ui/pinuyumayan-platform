import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdtemp,readFile,writeFile,mkdir,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,dirname} from "node:path";

// Focused real-session regression. Shared cookies change only through actual logout/login.
// No mocked route, cookie injection, screenshot or credential output.
const origin=process.env.R24_WEB_ORIGIN??"http://127.0.0.1:3281";
const fixturePath=process.env.R24_BROWSER_ACCOUNTS??"/fixture-secrets/browser-accounts.json";
const output=process.env.R24_SESSION_BROWSER_OUTPUT??"/out/r24-preferences-session-browser-results.json";
const chromePath=process.env.R24_CHROME_BIN??"/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell";
const port=Number(process.env.R24_SESSION_CDP_PORT??"19354");
const url=new URL(origin);
assert.ok(["127.0.0.1","localhost","[::1]"].includes(url.hostname),"Disposable loopback Web origin required");
assert.equal(url.origin,origin);assert.ok(Number.isInteger(port)&&port>1024&&port<65536);
const checks=[],errors=[],secrets=[],contexts=[],sessions=new Map(),pending=new Map();
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let ws,chrome,profile,sequence=0,launchError;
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
 const page={name,targetId,sessionId,posts:new Map(),responses:new Map(),loaded:0};sessions.set(sessionId,page);
 await send("Page.enable",{},sessionId);await send("Runtime.enable",{},sessionId);await send("Network.enable",{},sessionId);
 await send("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false},sessionId);
 return page;
}
async function navigate(page,path){
 const previous=page.loaded;await send("Page.navigate",{url:origin+path},page.sessionId);
 await waitFor(()=>page.loaded>previous,"full page navigation");
 await until(page,"document.readyState==='complete' && !!document.querySelector('main')","main rendered");
}
async function click(page,selector,text){
 assert.ok(await evaluate(page,"(()=>{const el=[...document.querySelectorAll("+JSON.stringify(selector)+")].find(e=>e.textContent.trim()==="+JSON.stringify(text)+");if(!el||el.disabled||!el.getClientRects().length)return false;el.click();return true;})()"),"Visible enabled control: "+text);
}
async function login(page,account,next="/preferences/notifications"){
 await navigate(page,"/login?next="+encodeURIComponent(next));
 await until(page,"!!document.querySelector('form.auth-form')","login form");
 for(const [name,value] of [["identifier",account.identifier],["password",account.password]]){
  await evaluate(page,"(()=>{const el=document.querySelector('input[name="+JSON.stringify(name)+"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,"+JSON.stringify(value)+");el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return true;})()");
 }
 await click(page,"form.auth-form button[type=submit]","登入");
 await until(page,"location.pathname+location.search==="+JSON.stringify(next)+" && !document.querySelector('form.auth-form')","authenticated destination");
 const me=await request(page,"/api/identity/me");assert.equal(me.status,200);return me.data;
}
async function request(page,path,body){
 return evaluate(page,"(async()=>{const r=await fetch("+JSON.stringify(path)+",{cache:'no-store'"+
  (body===undefined?"":",method:'POST',headers:{'content-type':'application/json'},body:"+JSON.stringify(JSON.stringify(body)))+
  "});return {status:r.status,data:await r.json()};})()");
}
async function preferences(page){
 const result=await request(page,"/api/notifications/preferences");assert.equal(result.status,200);
 assert.ok(Number.isInteger(result.data.version)&&typeof result.data.preferences.supportAttention==="boolean");
 return result.data;
}
async function readyPreferences(page){
 await until(page,"!![...document.querySelectorAll('label')].find(e=>e.textContent.includes('服務與支援通知的鈴鐺提醒動效'))?.querySelector('input')","preference controls");
}
async function advanceFixtureVersion(page,snapshot){
 // Preparation only: match A/B versions so a plain CAS conflict cannot mask the regression.
 const body={expectedVersion:snapshot.version,preferences:{...snapshot.preferences,supportAttention:!snapshot.preferences.supportAttention},
  ...(typeof snapshot.context==="string"?{context:snapshot.context}:{})};
 const result=await request(page,"/api/notifications/preferences",body);
 assert.equal(result.status,200,"Legitimate fixture preference preparation");
 assert.equal(result.data.version,snapshot.version+1);return result.data;
}
try{
 const fixture=JSON.parse(await readFile(fixturePath,"utf8"));
 for(const account of [fixture.member,fixture.other]){
  assert.ok(account&&typeof account.identifier==="string"&&typeof account.password==="string","Two disposable password members required");
  secrets.push(account.identifier,account.password,account.seed);
 }
 profile=await mkdtemp(join(tmpdir(),"pinu-r24-session-browser-"));
 chrome=spawn(chromePath,["--headless","--no-sandbox","--disable-dev-shm-usage","--remote-debugging-port="+port,"--user-data-dir="+profile,"about:blank"],{stdio:"ignore"});
 chrome.once("error",error=>{launchError=error;});
 let endpoint;
 for(let attempt=0;attempt<80;attempt++){try{endpoint=(await(await fetch("http://127.0.0.1:"+port+"/json/version")).json()).webSocketDebuggerUrl;if(endpoint)break;}catch{}await pause(125);}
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
   const request=event.params.request;
   try{const target=new URL(request.url);if(target.origin===origin&&target.pathname==="/api/notifications/preferences"&&request.method==="POST")page.posts.set(event.params.requestId,{done:false});}catch{}
  }
  if(event.method==="Network.responseReceived"&&page.posts.has(event.params.requestId))page.posts.get(event.params.requestId).status=event.params.response.status;
  if(event.method==="Network.loadingFinished"&&page.posts.has(event.params.requestId)){
   const item=page.posts.get(event.params.requestId);
   void send("Network.getResponseBody",{requestId:event.params.requestId},page.sessionId).then(result=>{
    try{const body=JSON.parse(result.base64Encoded?Buffer.from(result.body,"base64").toString("utf8"):result.body);item.code=typeof body.code==="string"?body.code:null;}
    catch{item.code=null;}item.done=true;
   }).catch(()=>{item.done=true;item.code=null;});
  }
 };

 const shared=await freshContext(),pageA=await newPage(shared,"stale-preferences");
 const prepB=await newPage(await freshContext(),"fixture-version-preparation");
 const identityA=await login(pageA,fixture.member),identityB=await login(prepB,fixture.other);
 check("two distinct members authenticate through real password forms",identityA.id!==identityB.id&&identityA.level==="password"&&identityB.level==="password");
 let a=await preferences(pageA),b=await preferences(prepB),advances=0;
 while(a.version!==b.version){
  assert.ok(advances++<12,"Fixture versions differ beyond this focused test's preparation bound");
  if(a.version<b.version)a=await advanceFixtureVersion(pageA,a);else b=await advanceFixtureVersion(prepB,b);
 }
 await navigate(pageA,"/preferences/notifications");await readyPreferences(pageA);
 a=await preferences(pageA);b=await preferences(prepB);
 check("A and B preference versions match before the stale-page write",a.version===b.version);
 const baselineB={version:b.version,preferences:b.preferences};
 const draftValue=!a.preferences.supportAttention;
 assert.ok(await evaluate(pageA,"(()=>{const el=[...document.querySelectorAll('label')].find(e=>e.textContent.includes('服務與支援通知的鈴鐺提醒動效'))?.querySelector('input');if(!el||el.disabled)return false;el.click();return true;})()"));
 await until(pageA,"!!document.querySelector('form.member-form button[type=submit]:not(:disabled)')","unsaved A draft");
 check("A's unsaved draft is retained in its original page",await evaluate(pageA,"[...document.querySelectorAll('label')].find(e=>e.textContent.includes('服務與支援通知的鈴鐺提醒動效'))?.querySelector('input')?.checked==="+JSON.stringify(draftValue)));

 const switchPage=await newPage(shared,"account-switch");
 await navigate(switchPage,"/member");
 check("second page initially shares member A's real session",(await request(switchPage,"/api/identity/me")).data.id===identityA.id);
 await click(switchPage,"button","登出");
 await until(switchPage,"location.pathname==='/login' && !!document.querySelector('form.auth-form')","real logout");
 check("real logout revokes A in the shared cookie context",(await request(switchPage,"/api/identity/me")).status===401);
 const switched=await login(switchPage,fixture.other,"/member");
 check("real login changes both tabs to member B",switched.id===identityB.id&&(await request(pageA,"/api/identity/me")).data.id===identityB.id);
 const before=await preferences(switchPage);
 check("B still has its baseline values before A submits",before.version===baselineB.version&&JSON.stringify(before.preferences)===JSON.stringify(baselineB.preferences));

 await send("Target.activateTarget",{targetId:pageA.targetId});
 await pause(100);
 const previousPosts=new Set(pageA.posts.keys());
 await click(pageA,"form.member-form button[type=submit]","儲存變更");
 await waitFor(()=>[...pageA.posts].some(([id,value])=>!previousPosts.has(id)&&value.done),"stale preference response");
 const rejection=[...pageA.posts].find(([id,value])=>!previousPosts.has(id)&&value.done)[1];
 const after=await preferences(switchPage);
 record("stale A draft receives explicit SESSION_CHANGED",rejection.status===409&&rejection.code==="SESSION_CHANGED",{status:rejection.status,code:rejection.code});
 record("member B's preference version and values are unchanged",after.version===baselineB.version&&JSON.stringify(after.preferences)===JSON.stringify(baselineB.preferences));
 const clearedExpression="!document.querySelector('form.member-form') && [...document.querySelectorAll('h2')].some(e=>e.textContent.trim()==='重新確認登入身分') && document.querySelector('main').textContent.includes('已清除未送出的偏好變更') && [...document.querySelectorAll('button')].some(e=>e.textContent.trim()==='重新取得')";
 let cleared=false;
 try{await until(pageA,clearedExpression,"stale draft cleared with session-change notice");cleared=true;}catch{}
 record("stale page clears private draft controls and prompts refresh",cleared);
 if(cleared&&rejection.status===409&&rejection.code==="SESSION_CHANGED"){
  await click(pageA,"button","重新取得");await readyPreferences(pageA);
  const recovered=await preferences(pageA);
  check("refresh safely reloads current member B's unchanged preferences",recovered.version===baselineB.version&&JSON.stringify(recovered.preferences)===JSON.stringify(baselineB.preferences)&&(await request(pageA,"/api/identity/me")).data.id===identityB.id);
 }
 check("no uncaught browser runtime errors",errors.length===0);
}catch(error){record("focused browser run",false,{message:clean(error?.stack??error)});}
finally{
 if(ws?.readyState===WebSocket.OPEN){for(const context of contexts)try{await send("Target.disposeBrowserContext",{browserContextId:context});}catch{}ws.close();}
 if(chrome){chrome.kill();await Promise.race([new Promise(resolve=>chrome.once("exit",resolve)),pause(1500)]);}
 for(const task of pending.values()){clearTimeout(task.timer);task.reject(Error("Browser runner closed"));}pending.clear();
 if(profile)await rm(profile,{recursive:true,force:true});
 const totals={checks:checks.length,passed:checks.filter(row=>row.passed).length,failed:checks.filter(row=>!row.passed).length};
 const evidence={scope:"Real disposable Web/BFF/API/PostgreSQL; two password members, shared browser cookies changed only through actual logout/login. Focused stale-account preference regression, not production acceptance.",sourceCommit:process.env.R24_SOURCE_COMMIT??null,recordedAt:new Date().toISOString(),checks,errors,totals};
 await mkdir(dirname(output),{recursive:true});await writeFile(output,redact(JSON.stringify(evidence,null,2))+"\n",{mode:0o600});
 console.log(JSON.stringify({...totals,output}));if(totals.failed)process.exitCode=1;
}
