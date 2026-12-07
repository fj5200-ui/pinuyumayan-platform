import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdtemp,readFile,writeFile,mkdir,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {totp} from "../apps/api/src/identity-crypto.ts";

// Real candidate Web -> BFF -> API -> disposable PostgreSQL only.
// This runner never mocks a route, injects an authenticated cookie or logs credentials.
const origin=process.env.R24_WEB_ORIGIN??"http://127.0.0.1:3281";
const fixturePath=process.env.R24_BROWSER_ACCOUNTS??"/fixture-secrets/browser-accounts.json";
const output=process.env.R24_BROWSER_OUTPUT??"/out/r24-support-browser-results.json";
const chromePath=process.env.R24_CHROME_BIN??"/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell";
const debugPort=Number(process.env.R24_CDP_PORT??"19353");
const expectedOrigin=new URL(origin);
assert.ok(["127.0.0.1","localhost","[::1]"].includes(expectedOrigin.hostname),"Browser runner requires the disposable Web container's loopback origin");
assert.equal(expectedOrigin.origin,origin,"R24_WEB_ORIGIN must be an origin without a trailing slash");
assert.ok(Number.isSafeInteger(debugPort)&&debugPort>1024&&debugPort<65536);

const checks=[],errors=[],dialogs=[],contexts=[],pending=new Map(),sessions=new Map(),secrets=[];
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let chrome,ws,profile,sequence=0,fixture,launchError;
const redact=value=>{
 let text=String(value);
 for(const secret of secrets)if(typeof secret==="string"&&secret.length)text=text.split(secret).join("[REDACTED]");
 return text;
};
const clean=value=>redact(value).slice(0,1800);
function check(name,value,detail){
 const row={name,passed:!!value,...(detail?{detail}: {})};checks.push(row);
 assert.ok(value,name);console.log("PASS "+name);
}
function send(method,params={},sessionId){
 return new Promise((resolve,reject)=>{
  const id=++sequence;
  const timer=setTimeout(()=>{pending.delete(id);reject(Error("CDP command timed out: "+method));},20000);
  pending.set(id,{resolve,reject,timer});
  ws.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}));
 });
}
async function evaluate(page,expression){
 const result=await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true,userGesture:true},page.sessionId);
 if(result.exceptionDetails)throw Error("Browser evaluation failed");
 return result.result.value;
}
async function until(page,expression,label,timeout=25000){
 const deadline=Date.now()+timeout;
 while(Date.now()<deadline){
  try{if(await evaluate(page,expression))return;}catch{}
  await delay(100);
 }
 throw Error("Timed out: "+label);
}
function event(page,method,timeout=25000){
 return new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{page.listeners.delete(listener);reject(Error("Browser event timed out: "+method));},timeout);
  const listener=(name,params)=>{if(name===method){clearTimeout(timer);page.listeners.delete(listener);resolve(params);}};
  page.listeners.add(listener);
 });
}
async function pageFor(name){
 const {browserContextId}=await send("Target.createBrowserContext");
 contexts.push(browserContextId);
 const {targetId}=await send("Target.createTarget",{url:"about:blank",browserContextId});
 const {sessionId}=await send("Target.attachToTarget",{targetId,flatten:true});
 const page={name,sessionId,listeners:new Set(),responses:[]};sessions.set(sessionId,page);
 await send("Page.enable",{},sessionId);await send("Runtime.enable",{},sessionId);await send("Network.enable",{},sessionId);
 await send("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false},sessionId);
 return page;
}
async function navigate(page,path){
 const loaded=event(page,"Page.loadEventFired");
 await send("Page.navigate",{url:origin+path},page.sessionId);await loaded;
 await until(page,"document.readyState==='complete' && !!document.querySelector('main')","page main ready");
}
async function click(page,selector,text=null,index=0){
 const result=await evaluate(page,"(()=>{const nodes=[...document.querySelectorAll("+JSON.stringify(selector)+")];const el="+
  (text===null?"nodes["+index+"]":"nodes.filter(x=>x.textContent.trim()==="+JSON.stringify(text)+")["+index+"]")+
  ";if(!el||el.disabled||!el.getClientRects().length)return false;el.click();return true;})()");
 assert.ok(result,"Visible enabled control: "+(text??selector));
}
async function fill(page,name,value){
 // These values remain inside the disposable browser protocol and never enter evidence.
 await evaluate(page,"(()=>{const el=document.querySelector('input[name="+JSON.stringify(name)+"]');if(!el)throw Error('missing input');"+
  "Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,"+JSON.stringify(value)+");"+
  "el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return true;})()");
}
async function json(page,path){
 return evaluate(page,"(async()=>{const r=await fetch("+JSON.stringify(path)+",{cache:'no-store'});"+
  "return {status:r.status,cache:r.headers.get('cache-control'),data:await r.json()};})()");
}
async function inbox(page,filter="support",cursor=null){
 const query=new URLSearchParams({filter,limit:"20",...(cursor?{cursor}: {})});
 const result=await json(page,"/api/notifications?"+query.toString());
 assert.equal(result.status,200,"Real notification BFF response");
 assert.match(result.cache??"",/no-store/,"Private inbox must not be cached");
 assert.equal(result.data.schemaVersion,"1.1.0");
 return result.data;
}
async function readyInbox(page){
 await until(page,"!!document.querySelector('.notice-panel') && !document.querySelector('.notice-skeleton') && !!document.querySelector('.notice-list') && !document.querySelector('.notice-tabs button:disabled')","real notification list");
}
async function settledPanel(page){
 await until(page,"!!document.querySelector('.notice-panel') && !document.querySelector('.notice-skeleton') && !document.querySelector('.notice-tabs button:disabled')","notification action settles");
}
async function login(page,account,next,{alreadyAtLogin=false}={}){
 if(!alreadyAtLogin)await navigate(page,"/login?next="+encodeURIComponent(next));
 await until(page,"!!document.querySelector('form.auth-form')","login form");
 await fill(page,"identifier",account.identifier);await fill(page,"password",account.password);
 if(account.seed){
  const remaining=30000-Date.now()%30000;if(remaining<3500)await delay(remaining+100);
  const code=totp(account.seed).generate();secrets.push(code);await fill(page,"otp",code);
 }
 await click(page,"form.auth-form button[type=submit]","登入");
 await until(page,"location.pathname+location.search==="+JSON.stringify(next),"authenticated return destination");
 await until(page,"!document.querySelector('form.auth-form') && !!document.querySelector('main')","authenticated main");
 const me=await json(page,"/api/identity/me");
 assert.equal(me.status,200,"Real authenticated member session");
 assert.ok(!Object.hasOwn(me.data,"token")&&!Object.hasOwn(me.data,"password"));
 const client=await evaluate(page,"({cookie:document.cookie,local:Object.keys(localStorage),session:Object.keys(sessionStorage)})");
 assert.ok(!client.cookie.includes("pinu_session")&&!client.local.some(x=>/token|secret/i.test(x))&&!client.session.some(x=>/token|secret/i.test(x)),"No script-accessible session secret");
 return me.data;
}
async function setTheme(page,theme){
 await evaluate(page,"(()=>{const el=document.querySelector('select[aria-label=\"外觀設定\"]');if(!el)throw Error('theme control missing');"+
  "Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(el,"+JSON.stringify(theme)+");el.dispatchEvent(new Event('change',{bubbles:true}));return true;})()");
 await until(page,"document.documentElement.dataset.theme==="+JSON.stringify(theme),"theme applied");
}
async function preferenceReady(page){
 await until(page,"!![...document.querySelectorAll('label')].find(e=>e.textContent.includes('服務與支援通知的鈴鐺提醒動效'))","support preference loaded");
}
async function supportPreferenceValue(page){
 return evaluate(page,"[...document.querySelectorAll('label')].find(e=>e.textContent.includes('服務與支援通知的鈴鐺提醒動效'))?.querySelector('input')?.checked");
}
async function saveSupportPreference(page,value){
 if(await supportPreferenceValue(page)!==value){
  const clicked=await evaluate(page,"(()=>{const el=[...document.querySelectorAll('label')].find(e=>e.textContent.includes('服務與支援通知的鈴鐺提醒動效'))?.querySelector('input');if(!el||el.disabled)return false;el.click();return true;})()");
  assert.ok(clicked,"Support preference is operable");
  await click(page,"button[type=submit]","儲存變更");
  await until(page,"[...document.querySelectorAll('[role=status]')].some(e=>e.textContent.includes('已儲存通知偏好'))","server preference receipt");
 }
 const result=await json(page,"/api/notifications/preferences");
 assert.equal(result.status,200);assert.equal(result.data.preferences.supportAttention,value);
 return result.data;
}
try{
 fixture=JSON.parse(await readFile(fixturePath,"utf8"));
 for(const account of [fixture.member,fixture.staff]){
  assert.ok(account&&typeof account.identifier==="string"&&typeof account.password==="string","Disposable account fixture shape");
  secrets.push(account.identifier,account.password,account.seed);
 }
 assert.ok(typeof fixture.staff.seed==="string"&&/^[0-9a-f-]{36}$/.test(fixture.caseId),"Disposable staff seed and case id");
 profile=await mkdtemp(join(tmpdir(),"pinu-r24-browser-"));
 chrome=spawn(chromePath,["--headless","--no-sandbox","--disable-dev-shm-usage","--remote-debugging-port="+debugPort,"--user-data-dir="+profile,"about:blank"],{stdio:"ignore"});
 chrome.once("error",error=>{launchError=error;});
 let endpoint;
 for(let attempt=0;attempt<80;attempt++){
  try{const response=await fetch("http://127.0.0.1:"+debugPort+"/json/version");endpoint=(await response.json()).webSocketDebuggerUrl;if(endpoint)break;}catch{}
  await delay(125);
 }
 if(launchError)throw Error("Headless browser could not be started");
 assert.ok(endpoint,"Headless browser started");
 ws=new WebSocket(endpoint);await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=()=>reject(Error("Browser websocket unavailable"));});
 ws.onmessage=message=>{
  const value=JSON.parse(message.data);
  if(value.id&&pending.has(value.id)){
   const task=pending.get(value.id);pending.delete(value.id);clearTimeout(task.timer);
   value.error?task.reject(Error("CDP "+clean(value.error.message))):task.resolve(value.result);return;
  }
  const page=sessions.get(value.sessionId);if(!page)return;
  if(value.method==="Runtime.exceptionThrown")errors.push({context:page.name,message:clean(value.params.exceptionDetails.text)});
  if(value.method==="Page.javascriptDialogOpening"){
   dialogs.push({type:value.params.type,context:page.name});
   void send("Page.handleJavaScriptDialog",{accept:true},page.sessionId).catch(()=>{});
  }
  if(value.method==="Network.responseReceived"){
   try{const url=new URL(value.params.response.url);if(url.origin===origin&&url.pathname.startsWith("/api/"))page.responses.push({path:url.pathname,status:value.params.response.status});}catch{}
  }
  for(const listener of page.listeners)listener(value.method,value.params);
 };

 const member=await pageFor("member"),initial="/notifications?filter=support";
 await navigate(member,initial);
 await until(member,"location.pathname==='/login' && !!document.querySelector('form.auth-form')","anonymous redirect");
 check("anonymous support filter redirect retains exact return path",await evaluate(member,"new URL(location.href).searchParams.get('next')==="+JSON.stringify(initial)));
 check("anonymous inbox exposes no private notification",(await json(member,"/api/notifications?filter=support&limit=20")).status===401&&await evaluate(member,"document.querySelectorAll('.notice-row').length===0"));
 await login(member,fixture.member,initial,{alreadyAtLogin:true});await readyInbox(member);
 check("real password login returns to support filter",await evaluate(member,"document.querySelector('.notice-tabs button[aria-pressed=true]')?.textContent==='服務與支援'"));
 const first=await inbox(member);
 check("real fixture provides more than one page of owner support events",first.total>20&&first.items.length===20&&!!first.nextCursor);
 check("owner support payload contains only generic event metadata",first.items.every(item=>item.target.kind==="support-case"&&item.target.id===fixture.caseId&&Object.keys(item).sort().join(",")==="category,event,hidden,id,occurredAt,read,target"));
 const privateCase=await json(member,"/api/support?view=mine&state=all&category=all&limit=20&id="+encodeURIComponent(fixture.caseId));
 assert.equal(privateCase.status,200);
 const summaryText=await evaluate(member,"document.querySelector('.notice-list').textContent");
 const subject=privateCase.data.data.case.subject;
 check("notification summaries omit private case subject and message bodies",!summaryText.includes(subject)&&privateCase.data.data.events.filter(item=>typeof item.message==="string"&&item.message.length>=12).every(item=>!summaryText.includes(item.message)));

 await click(member,"nav[aria-label='通知分頁'] button","下一頁");
 await until(member,"new URL(location.href).searchParams.has('cursor')","pagination updates URL");await readyInbox(member);
 const savedQuery=await evaluate(member,"location.pathname+location.search");
 const cursor=new URL(origin+savedQuery).searchParams.get("cursor");
 const second=await inbox(member,"support",cursor);assert.ok(second.items.length>0);
 await click(member,".notice-row a");
 await until(member,"location.pathname==="+JSON.stringify("/support/cases/"+fixture.caseId),"owner case deep link");
 await until(member,"!!document.querySelector('.support-review') && !!document.querySelector('.support-event')","real owner case and timeline");
 check("owner notification opens actual authorized case",true);
 await evaluate(member,"history.back();true");
 await until(member,"location.pathname+location.search==="+JSON.stringify(savedQuery),"browser back retains filter and cursor");await readyInbox(member);
 check("browser back restores support classification and second-page cursor",await evaluate(member,"document.querySelector('.notice-tabs button[aria-pressed=true]')?.textContent==='服務與支援'"));

 let current=await inbox(member,"support",cursor);const target=current.items[0];
 if(target.read){await click(member,".notice-row .notice-text-action","標未讀");await until(member,"document.querySelector('.notice-row')?.dataset.unread==='true'","mark unread");await settledPanel(member);}
 await click(member,".notice-row .notice-text-action","已讀");
 await until(member,"document.querySelector('.notice-row')?.dataset.unread==='false'","mark read");
 check("row read action persists in actual API",(await inbox(member,"support",cursor)).items[0].read===true);
 await settledPanel(member);
 await click(member,".notice-row .notice-hide");
 await until(member,"[...document.querySelectorAll('.notice-message')].some(e=>e.textContent.includes('已確認'))","hide receipt");
 let hidden;
 for(let attempt=0;attempt<40;attempt++){hidden=await inbox(member,"hidden");if(hidden.items.some(item=>item.id===target.id))break;await delay(100);}
 check("hide moves the same support event into private hidden inbox",hidden.items.some(item=>item.id===target.id&&item.hidden));
 await settledPanel(member);
 await click(member,".notice-tabs button","已隱藏");await readyInbox(member);
 const hiddenIndex=hidden.items.findIndex(item=>item.id===target.id);assert.ok(hiddenIndex>=0);
 await click(member,".notice-row .notice-row-actions button","復原",hiddenIndex);
 let restored;
 for(let attempt=0;attempt<40;attempt++){restored=await inbox(member,"hidden");if(!restored.items.some(item=>item.id===target.id))break;await delay(100);}
 check("restore removes the hidden flag through the real API",!restored.items.some(item=>item.id===target.id));
 await settledPanel(member);
 await click(member,".notice-tabs button","服務與支援");await readyInbox(member);
 await click(member,".notice-toolbar button","全部標已讀");
 await until(member,"[...document.querySelectorAll('.notice-toolbar p')].some(e=>e.textContent==='0 則未讀')","read-all response");
 check("readAll with support watermark persists across the existing inbox",(await inbox(member,"all")).unread===0);

 await navigate(member,"/preferences/notifications");await preferenceReady(member);
 const beforePreferences=await json(member,"/api/notifications/preferences");
 const originalAttention=beforePreferences.data.preferences.supportAttention,targetAttention=!originalAttention;
 const saved=await saveSupportPreference(member,targetAttention);
 check("support attention preference saves with a server revision",saved.preferences.supportAttention===targetAttention&&saved.version===beforePreferences.data.version+1);
 const another=await pageFor("second-member-session");
 await navigate(another,savedQuery);
 await until(another,"location.pathname==='/login' && !!document.querySelector('form.auth-form')","anonymous cursor redirect");
 check("anonymous second-page redirect retains the full cursor",await evaluate(another,"new URL(location.href).searchParams.get('next')==="+JSON.stringify(savedQuery)));
 await login(another,fixture.member,savedQuery,{alreadyAtLogin:true});await readyInbox(another);
 check("real login returns to the retained support page cursor",await evaluate(another,"location.pathname+location.search==="+JSON.stringify(savedQuery)));
 await navigate(another,"/preferences/notifications");await preferenceReady(another);
 check("independent browser session reads persisted support preference",await supportPreferenceValue(another)===targetAttention);
 await saveSupportPreference(another,originalAttention);
 await navigate(member,"/preferences/notifications");await preferenceReady(member);
 check("original browser reads another session's updated preference",await supportPreferenceValue(member)===originalAttention);
 check("preference changes do not remove the support inbox",(await inbox(member)).total===first.total);

 const staff=await pageFor("staff");
 const staffIdentity=await login(staff,fixture.staff,initial);await readyInbox(staff);
 check("real staff authentication uses a strong session",staffIdentity.level==="totp");
 const queue=await inbox(staff);
 check("assigned staff sees only authorized queue metadata",queue.items.length>0&&queue.items.every(item=>item.target.kind==="support-queue"&&item.target.id===fixture.caseId&&!Object.hasOwn(item,"message")&&!Object.hasOwn(item,"actor")));
 await click(staff,".notice-row a");
 await until(staff,"location.pathname==="+JSON.stringify("/cms/support/"+fixture.caseId),"staff case deep link");
 await until(staff,"!!document.querySelector('.support-review') && !!document.querySelector('.support-event')","real staff case and timeline");
 check("staff notification opens actual assigned case",true);
 await evaluate(staff,"history.back();true");
 await until(staff,"location.pathname+location.search==="+JSON.stringify(initial),"staff browser back retains support filter");await readyInbox(staff);
 check("staff browser back retains support classification",await evaluate(staff,"document.querySelector('.notice-tabs button[aria-pressed=true]')?.textContent==='服務與支援'"));

 for(const theme of ["light","dark"]){
  await send("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false},member.sessionId);
  await navigate(member,initial);await readyInbox(member);await setTheme(member,theme);
  for(const width of [320,390,768,1440]){
   await send("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:false},member.sessionId);
   await send("Emulation.setEmulatedMedia",{features:[{name:"prefers-color-scheme",value:theme},{name:"prefers-reduced-motion",value:"reduce"}]},member.sessionId);
   for(const path of [initial,"/preferences/notifications","/support/cases/"+fixture.caseId]){
    await navigate(member,path);
    if(path===initial)await readyInbox(member);
    else if(path==="/preferences/notifications")await preferenceReady(member);
    else await until(member,"!!document.querySelector('.support-review')","case layout data");
    const layout=await evaluate(member,"({theme:document.documentElement.dataset.theme,viewport:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,main:document.querySelector('main').scrollWidth,mainClient:document.querySelector('main').clientWidth,reduced:matchMedia('(prefers-reduced-motion: reduce)').matches,rowTransitions:[...document.querySelectorAll('.notice-row')].map(e=>getComputedStyle(e).transitionDuration)})");
    check(width+"px "+theme+" reduced-motion "+(path===initial?"notifications":path==="/preferences/notifications"?"preferences":"case")+" has no horizontal overflow",layout.theme===theme&&layout.scroll<=layout.viewport+1&&layout.main<=layout.mainClient+1&&layout.reduced&&layout.rowTransitions.every(value=>value.split(",").every(part=>parseFloat(part)===0)),{width,theme});
   }
  }
 }
 check("no uncaught browser runtime errors",errors.length===0);
 check("actual BFF traffic covers login, inbox, preferences and case data",["/api/identity/login","/api/notifications","/api/notifications/preferences","/api/support"].every(path=>[...sessions.values()].some(page=>page.responses.some(response=>response.path===path&&response.status===200))));
}catch(error){
 checks.push({name:"browser run",passed:false,message:clean(error?.stack??error)});
 console.error("FAIL "+clean(error?.message??error));process.exitCode=1;
}finally{
 if(ws?.readyState===WebSocket.OPEN){
  for(const contextId of contexts)try{await send("Target.disposeBrowserContext",{browserContextId:contextId});}catch{}
  ws.close();
 }
 if(chrome){chrome.kill();await Promise.race([new Promise(resolve=>chrome.once("exit",resolve)),delay(1500)]);}
 for(const task of pending.values()){clearTimeout(task.timer);task.reject(Error("Browser runner closed"));}pending.clear();
 if(profile)await rm(profile,{recursive:true,force:true});
 const evidence={scope:"Actual candidate Web/BFF/API/PostgreSQL with isolated fixture accounts; no mocked routes, production publication, external delivery or full-site acceptance.",sourceCommit:process.env.R24_SOURCE_COMMIT??null,recordedAt:new Date().toISOString(),checks,errors,dialogCount:dialogs.length,totals:{checks:checks.length,passed:checks.filter(row=>row.passed).length,failed:checks.filter(row=>!row.passed).length}};
 await mkdir(join(output,".."),{recursive:true});await writeFile(output,redact(JSON.stringify(evidence,null,2))+"\n",{mode:0o600});
 console.log(JSON.stringify({passed:evidence.totals.passed,failed:evidence.totals.failed,output}));
}
