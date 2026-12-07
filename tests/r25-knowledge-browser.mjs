import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdtemp,readFile,writeFile,mkdir,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,dirname} from "node:path";
import {totp} from "../apps/api/src/identity-crypto.ts";

// Real disposable Chromium -> candidate Web -> BFF -> API -> PostgreSQL regression.
// Knowledge help and FAQ use the same published-content lifecycle.
// No mocked route, cookie injection, screenshot or credential output.
const origin=process.env.R25_WEB_ORIGIN??"http://127.0.0.1:3281";
const fixturePath=process.env.R25_BROWSER_ACCOUNTS??"/fixture-secrets/browser-accounts.json";
const output=process.env.R25_BROWSER_OUTPUT??"/out/r25-knowledge-browser-results.json";
const chromePath=process.env.R25_CHROME_BIN??"/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell";
const port=Number(process.env.R25_CDP_PORT??"19355");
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
async function login(page,account,next="/cms/knowledge",strong=true){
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
async function workflow(page,id){
 const result=await request(page,"/api/cms/content/knowledge"+(id?"?id="+encodeURIComponent(id):""));
 assert.equal(result.status,200,"Real knowledge CMS snapshot");
 assert.match(result.cache??"",/no-store/,"Private knowledge CMS cannot be publicly cached");
 assert.ok(typeof result.data.context==="string"&&result.data.context.length>=32,"Session-bound knowledge CMS snapshot");
 return result.data;
}
async function mutation(page,snapshot,action,extra={}){
 const detail=snapshot.detail;
 const body={id:detail?.id??crypto.randomUUID(),kind:"knowledge",action,expectedVersion:detail?.version??0,note:"隔離驗證：真實瀏覽器工作流程",context:snapshot.context,...extra};
 return request(page,"/api/cms/content/knowledge",body);
}
async function chooseStep(page,number){
 await click(page,".editor-steps button",null,number-1);
 await until(page,"document.querySelector('.editor-steps button[aria-current=step]')?.textContent.includes("+JSON.stringify(number+".")+")","content editor step "+number);
}
async function confirmReview(page){
 const expression="(()=>{const el=document.querySelector('[data-editor-field=\"confirmed-review\"]');if(!el||el.disabled)return false;if(!el.checked)el.click();return true;})()";
 assert.ok(await evaluate(page,expression),"Review confirmation is available");
}
async function actionUi(page,name,{rights=false,expectStatus=200}={}){
 await chooseStep(page,5);
 await fillField(page,"note","隔離驗證：真實瀏覽器操作 "+name);
 if(rights){await fillField(page,"rights","隔離驗證來源；僅供此可拋棄資料庫測試");await fillField(page,"culture","隔離驗證一般操作說明；不包含文化內容");}
 await confirmReview(page);
 const previous=new Set(page.posts.keys()),loaded=page.loaded;
 await click(page,".workflow-actions button",name);
 await waitFor(()=>[...page.posts].some(([id,value])=>!previous.has(id)&&value.done),"knowledge workflow response");
 const receipt=[...page.posts].find(([id,value])=>!previous.has(id)&&value.done)[1];
 assert.equal(receipt.status,expectStatus,"Knowledge workflow HTTP status");
 if(expectStatus===200){
  await waitFor(()=>page.loaded>loaded,"knowledge editor reload after persisted receipt");
  await until(page,"!!document.querySelector('.content-admin-editor')","persisted knowledge editor");
 }
 return receipt;
}
async function publicList(page,query={}){
 const result=await request(page,"/api/knowledge?"+new URLSearchParams({limit:"50",...query}));
 assert.equal(result.status,200,"Real public knowledge BFF");return result.data;
}
function noPrivateFields(value){
 if(value===null||typeof value!=="object")return true;
 const forbidden=new Set(["rightsEvidence","cultureEvidence","note","ownerId","reviewerId","sessionId","identity","context","password","seed"]);
 return Object.entries(value).every(([key,item])=>!forbidden.has(key)&&noPrivateFields(item));
}
async function noPublishedRecord(page,item){
 const data=await publicList(page,{q:item.payload.title});
 const detail=await request(page,"/support/help/"+encodeURIComponent(item.slug));
 return !data.items.some(row=>row.id===item.id)&&detail.status===404&&!detail.text.includes(item.payload.title);
}
async function loginReturnedFromArticle(page,account,slug){
 // Follow the article's real login link, then submit the actual password form.
 const expected="/support/help/"+slug;
 await until(page,"location.pathname==='/login' && !!document.querySelector('form.auth-form')","article login entry");
 check("anonymous helpfulness login preserves the article return destination",await evaluate(page,"new URL(location.href).searchParams.get('next')==="+JSON.stringify(expected)));
 await fillSelector(page,'input[name="identifier"]',account.identifier);
 await fillSelector(page,'input[name="password"]',account.password);
 await click(page,"form.auth-form button[type=submit]","登入");
 await until(page,"location.pathname==="+JSON.stringify(expected)+" && !document.querySelector('form.auth-form')","member returns to the same article");
 const me=await request(page,"/api/identity/me");assert.equal(me.status,200);return me.data;
}
async function launch(){
 profile=await mkdtemp(join(tmpdir(),"pinu-r25-knowledge-browser-"));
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
   try{const target=new URL(req.url);if(target.origin===origin&&req.method==="POST"&&["/api/cms/content/knowledge","/api/knowledge/feedback","/api/identity/login"].includes(target.pathname))page.posts.set(event.params.requestId,{path:target.pathname,done:false});}catch{}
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
 const source=process.env.R25_SOURCE_COMMIT;
 assert.ok(typeof source==="string"&&/^[0-9a-f]{40}$/.test(source),"Exact R25 candidate source commit is required");
 fixture=JSON.parse(await readFile(fixturePath,"utf8"));
 for(const key of ["editor","reviewer","publisher","otherEditor","member","otherMember"]){
  const account=fixture[key];
  assert.ok(account&&typeof account.identifier==="string"&&typeof account.password==="string","Required disposable account fixture");
  if(!key.toLowerCase().includes("member"))assert.equal(typeof account.seed,"string","CMS strong-authentication fixture required");
  secrets.push(account.identifier,account.password,account.seed);
 }
 const {publishedHelp:help,publishedFaq:faq,draft,withdrawn}=fixture.knowledge??{};
 for(const item of [help,faq,draft,withdrawn])assert.ok(item&&typeof item.id==="string"&&typeof item.slug==="string"&&item.payload?.knowledge,"Required knowledge fixture article");
 // Draft values are inspected in memory only, never written into evidence or console.
 for(const item of [draft,withdrawn])secrets.push(item.payload.title,item.payload.summary,...item.payload.blocks.map(block=>block.text));
 await launch();
 const anonymous=await newPage(await freshContext(),"public-knowledge");
 await navigate(anonymous,"/support/help");
 await until(anonymous,"!!document.querySelector('.knowledge-search') && document.querySelector('.knowledge-results')?.getAttribute('aria-busy')==='false'","SSR knowledge search");
 const expectedCategories=["平台使用","會員與帳號","文化探索","部落地圖","影音典藏","族語學習","活動與消息","社群服務","通知與訊息","安全與隱私","Android App","無障礙使用"];
 const categories=await evaluate(anonymous,"[...document.querySelectorAll('select[name=category] option')].filter(e=>e.value!=='all').map(e=>e.textContent)");
 check("knowledge exposes the twelve formally specified categories",JSON.stringify(categories)===JSON.stringify(expectedCategories));
 const all=await publicList(anonymous);
 check("help and FAQ use the same public knowledge model",all.kind==="knowledge"&&all.items.some(item=>item.id===help.id)&&all.items.some(item=>item.id===faq.id)&&all.items.every(item=>item.payload.knowledge));
 check("public knowledge projection contains no CMS or session fields",noPrivateFields(all));
 check("unpublished draft is absent from search and direct article route",await noPublishedRecord(anonymous,draft));
 check("withdrawn article is absent from search and direct article route",await noPublishedRecord(anonymous,withdrawn));
 const deniedCms=await request(anonymous,"/api/cms/content/knowledge?id="+draft.id);
 check("anonymous CMS read discloses no private draft",deniedCms.status===401&&!deniedCms.text.includes(draft.payload.title));
 const deniedHistory=await request(anonymous,"/api/cms/content/knowledge/history?id="+draft.id+"&limit=10");
 check("anonymous revision history is unavailable",deniedHistory.status===401&&!deniedHistory.text.includes(draft.payload.title));
 for(const [name,term] of [["Chinese title",help.payload.title],["indigenous title",help.payload.indigenousTitle],["keyword",help.payload.knowledge.keywords?.[0]],["synonym",help.payload.knowledge.synonyms?.[0]]]){
  assert.ok(typeof term==="string"&&term.length>0,"Fixture includes a real "+name+" search term");
  const data=await publicList(anonymous,{q:term});
  check("knowledge search resolves the published "+name,data.items.some(item=>item.id===help.id)&&noPrivateFields(data));
 }
 const functionLabel=await evaluate(anonymous,"[...document.querySelectorAll('select[name=function] option')].find(option=>option.value==="+JSON.stringify(help.payload.knowledge.functions[0])+")?.textContent");
 assert.ok(functionLabel,"Published function has a human-readable filter option");
 check("knowledge search resolves the published function name",(await publicList(anonymous,{q:functionLabel})).items.some(item=>item.id===help.id));
 const filtered=await publicList(anonymous,{category:help.payload.category,function:help.payload.knowledge.functions[0],problemType:help.payload.knowledge.problemTypes[0]});
 check("category, function and problem-type filters compose",filtered.items.some(item=>item.id===help.id)&&filtered.items.every(item=>item.payload.category===help.payload.category&&item.payload.knowledge.functions.includes(help.payload.knowledge.functions[0])&&item.payload.knowledge.problemTypes.includes(help.payload.knowledge.problemTypes[0])));
 for(const item of [draft,withdrawn]){
  const suggestion=await request(anonymous,"/api/knowledge/suggestions?"+new URLSearchParams({q:item.payload.title,limit:"8"}));
  check("suggestions exclude "+(item===draft?"draft":"withdrawn")+" content",suggestion.status===200&&noPrivateFields(suggestion.data)&&!JSON.stringify(suggestion.data.items).includes(item.payload.title));
 }
 await fillSelector(anonymous,"#knowledge-query",help.payload.title);
 await until(anonymous,"document.querySelector('.knowledge-results')?.getAttribute('aria-busy')==='false' && !!document.querySelector('.knowledge-results a[href="+JSON.stringify('/support/help/'+help.slug)+"]')","debounced real search response");
 check("live search updates URL and highlights matching words",await evaluate(anonymous,"new URL(location.href).searchParams.get('q')==="+JSON.stringify(help.payload.title)+" && document.querySelectorAll('.knowledge-results mark').length>0"));
 const relatedSuggestion=await request(anonymous,"/api/knowledge/suggestions?"+new URLSearchParams({q:help.payload.knowledge.synonyms[0],limit:"8"}));
 check("published synonym supplies a keyword suggestion",relatedSuggestion.status===200&&relatedSuggestion.data.items.length>0&&noPrivateFields(relatedSuggestion.data));
 await fillSelector(anonymous,"#knowledge-query","zzr25-no-knowledge-match-71b2c9");
 await until(anonymous,"document.querySelector('.knowledge-results')?.getAttribute('aria-busy')==='false' && document.querySelector('.knowledge-results')?.textContent.includes('目前沒有符合條件的說明')","real empty knowledge results");
 check("empty knowledge search offers a usable contact entry",await evaluate(anonymous,"!!document.querySelector('.knowledge-results a[href=\"/support/contact\"]')"));

 await navigate(anonymous,"/support/faq");
 await until(anonymous,"!!document.querySelector('.knowledge-faq')","FAQ list");
 check("FAQ view only renders the shared model's FAQ records",(await publicList(anonymous,{format:"faq"})).items.every(item=>item.payload.knowledge.format==="faq"));
 await click(anonymous,".knowledge-faq summary");
 check("FAQ accordion expands actual article content",await evaluate(anonymous,"!!document.querySelector('.knowledge-faq[open] .knowledge-faq-answer .editorial-body')"));
 await navigate(anonymous,"/support/help/"+help.slug);
 check("article shows update date and applicable version",await evaluate(anonymous,"!!document.querySelector('.editorial-meta time[datetime]') && document.querySelector('main').textContent.includes("+JSON.stringify(help.payload.knowledge.appliesToVersion)+")"));
 const headings=help.payload.blocks.flatMap((block,index)=>block.type==="heading"?[{id:help.payload.knowledge.sectionIds[index],text:block.text}]:[]);
 assert.ok(headings.length>0,"Fixture contains heading anchors");
 const anchors=await evaluate(anonymous,"[...document.querySelectorAll('.article-contents a')].map(a=>({href:a.getAttribute('href'),target:!!document.getElementById(decodeURIComponent(a.hash.slice(1)))}))");
 check("automatic TOC and permanent links address stable persisted section IDs",anchors.length===headings.length&&anchors.every((anchor,index)=>anchor.target&&decodeURIComponent(anchor.href.slice(1))===headings[index].id));
 await click(anonymous,".article-contents a");
 check("section link can be opened directly",await evaluate(anonymous,"decodeURIComponent(location.hash.slice(1))==="+JSON.stringify(headings[0].id)));
 check("related content links only published knowledge",await evaluate(anonymous,"[...document.querySelectorAll('.knowledge-related a')].some(a=>a.getAttribute('href')==="+JSON.stringify('/support/help/'+faq.slug)+") && ![...document.querySelectorAll('.knowledge-related a')].some(a=>["+JSON.stringify('/support/help/'+draft.slug)+","+JSON.stringify('/support/help/'+withdrawn.slug)+"].includes(a.getAttribute('href')))"));

 for(const kind of ["knowledge","all"]){
  const path="/search?"+new URLSearchParams({kind,q:help.payload.title});
  await navigate(anonymous,path);
  check("global "+kind+" search reaches the same published knowledge article",await evaluate(anonymous,"!!document.querySelector('.search-result-list a[href="+JSON.stringify('/support/help/'+help.slug)+"]')"));
  for(const item of [draft,withdrawn]){
   const response=await request(anonymous,"/search?"+new URLSearchParams({kind,q:item.payload.title}));
   check("global "+kind+" search excludes "+(item===draft?"draft":"withdrawn")+" article",response.status===200&&!response.text.includes('href="/support/help/'+item.slug+'"'));
  }
 }
 await navigate(anonymous,"/search?"+new URLSearchParams({kind:"knowledge",q:help.payload.title}));
 await click(anonymous,'.search-result-list a[href="/support/help/'+help.slug+'"]');
 await until(anonymous,"location.pathname==="+JSON.stringify('/support/help/'+help.slug)+" && !!document.querySelector('.knowledge-feedback')","global search knowledge destination");
 check("global search result navigates into the existing support detail page",await evaluate(anonymous,"document.querySelector('h1')?.textContent==="+JSON.stringify(help.payload.title)));
 const anonFeedback=await request(anonymous,"/api/knowledge/feedback?"+new URLSearchParams({id:help.id,revision:String(all.items.find(item=>item.id===help.id).revision)}));
 check("anonymous visitor cannot write or read a member feedback record",anonFeedback.status===401);
 await click(anonymous,'.knowledge-feedback a[href^="/login?next="]');
 await loginReturnedFromArticle(anonymous,fixture.member,help.slug);
 await until(anonymous,"!!document.querySelector('.knowledge-feedback-actions') && document.querySelector('.knowledge-feedback')?.getAttribute('aria-busy')==='false'","authenticated article feedback");
 const helpRevision=all.items.find(item=>item.id===help.id).revision;
 const firstFeedback=await request(anonymous,"/api/knowledge/feedback?"+new URLSearchParams({id:help.id,revision:String(helpRevision)}));
 assert.equal(firstFeedback.status,200);assert.match(firstFeedback.cache??"",/no-store/);
 check("new member's article feedback is a real empty scoped snapshot",firstFeedback.data.helpful===null&&firstFeedback.data.version===0&&firstFeedback.data.scope==="self"&&typeof firstFeedback.data.context==="string");
 await click(anonymous,".knowledge-feedback-actions button","有幫助");
 await until(anonymous,"document.querySelector('.knowledge-feedback')?.textContent.includes('已記錄你對這個版本的回饋')","persisted helpfulness receipt");
 const feedbackBody={context:firstFeedback.data.context,id:help.id,revision:helpRevision,expectedVersion:firstFeedback.data.version,helpful:true};
 const savedFeedback=await request(anonymous,"/api/knowledge/feedback?"+new URLSearchParams({id:help.id,revision:String(helpRevision)}));
 check("helpfulness UI persists through Web, API and database",savedFeedback.status===200&&savedFeedback.data.helpful===true&&savedFeedback.data.version===firstFeedback.data.version+1);
 const feedbackRetry=await request(anonymous,"/api/knowledge/feedback",feedbackBody);
 check("identical helpfulness retry is idempotent",feedbackRetry.status===200&&feedbackRetry.data.changed===false&&feedbackRetry.data.version===savedFeedback.data.version);
 const feedbackConflict=await request(anonymous,"/api/knowledge/feedback",{...feedbackBody,helpful:false});
 check("stale conflicting helpfulness update is rejected",feedbackConflict.status===409);
 const memberOther=await newPage(await freshContext(),"other-member-feedback");
 await login(memberOther,fixture.otherMember,"/support/help/"+help.slug);
 const otherFeedback=await request(memberOther,"/api/knowledge/feedback?"+new URLSearchParams({id:help.id,revision:String(helpRevision)}));
 check("helpfulness state remains private to each authenticated member",otherFeedback.status===200&&otherFeedback.data.helpful===null&&otherFeedback.data.version===0);
 await click(anonymous,".knowledge-feedback-actions button","撤回回饋");
 await until(anonymous,"document.querySelector('.knowledge-feedback')?.textContent.includes('已撤回這個版本的回饋')","helpfulness withdrawal receipt");
 check("helpfulness can be withdrawn with database readback",(await request(anonymous,"/api/knowledge/feedback?"+new URLSearchParams({id:help.id,revision:String(helpRevision)}))).data.helpful===null);

 const weak=await newPage(await freshContext(),"password-only-access");
 await navigate(weak,"/login?next="+encodeURIComponent("/cms/knowledge"));
 await fillSelector(weak,'input[name="identifier"]',fixture.editor.identifier);
 await fillSelector(weak,'input[name="password"]',fixture.editor.password);
 await click(weak,"form.auth-form button[type=submit]","登入");
 await until(weak,"!!document.querySelector('.auth-message')?.textContent && !document.querySelector('form.auth-form button[type=submit]').disabled","strong account rejects a missing TOTP");
 check("CMS account cannot establish a password-only session without its TOTP",(await request(weak,"/api/identity/me")).status===401&&await evaluate(weak,"location.pathname==='/login'"));
 const weakIdentity=await login(weak,fixture.member,"/cms/knowledge",false);
 check("ordinary password member cannot enter the CMS workspace",weakIdentity.level==="password"&&(await request(weak,"/api/cms/content/knowledge")).status===403&&await evaluate(weak,"!document.querySelector('.content-admin-editor')"));
 const sharedEditor=await freshContext();
 const editor=await newPage(sharedEditor,"editor"),reviewer=await newPage(await freshContext(),"reviewer"),publisher=await newPage(await freshContext(),"publisher");
 const identities=await Promise.all([login(editor,fixture.editor),login(reviewer,fixture.reviewer),login(publisher,fixture.publisher)]);
 check("three distinct reviewers authenticate with real password and TOTP forms",new Set(identities.map(identity=>identity.id)).size===3&&identities.every(identity=>identity.level!=="password"&&["content-editor","content-reviewer","content-publisher"].every(role=>identity.grants.some(grant=>grant.scope==="knowledge"&&grant.role===role))));
 const initialDraft=await workflow(editor,draft.id);
 check("authorized editor retrieves a private draft with a session context",initialDraft.detail?.state==="draft"&&initialDraft.detail.ownerId===identities[0].id);
 await navigate(editor,"/cms/knowledge?id="+draft.id);
 await chooseStep(editor,5);
 const draftHeadingIds=initialDraft.detail.payload.blocks.flatMap((block,index)=>block.type==="heading"?[initialDraft.detail.payload.knowledge.sectionIds[index]]:[]);
 const previewIds=await evaluate(editor,"[...document.querySelectorAll('.editor-review .editorial-body h2[id]')].map(heading=>heading.id)");
 check("CMS preview uses the same editorial body and persisted anchors",draftHeadingIds.length>0&&JSON.stringify(previewIds)===JSON.stringify(draftHeadingIds));
 await chooseStep(editor,1);
 const publicTitle="隔離驗證：瀏覽器知識發布與修訂";
 await fillField(editor,"title",publicTitle);
 await actionUi(editor,"儲存新版本");
 let current=await workflow(editor,draft.id);
 check("editor save persists a new private revision",current.detail.payload.title===publicTitle&&current.detail.version>initialDraft.detail.version&&current.detail.revision>initialDraft.detail.revision);
 const staleSave=await mutation(editor,initialDraft,"save",{payload:initialDraft.detail.payload});
 check("stale content save is rejected without losing the new revision",staleSave.status===409&&(await workflow(editor,draft.id)).detail.payload.title===publicTitle);
 await actionUi(editor,"提交審核");
 current=await workflow(editor,draft.id);
 check("submit moves the same content record into review",current.detail.state==="submitted");
 const selfReview=await mutation(editor,current,"approve",{rightsEvidence:"隔離驗證權利",cultureEvidence:"隔離驗證文化"});
 check("content owner cannot approve their own article even with reviewer role",selfReview.status===403);
 await navigate(reviewer,"/cms/knowledge?id="+draft.id);
 await actionUi(reviewer,"核准",{rights:true});
 const reviewed=await workflow(reviewer,draft.id);
 check("independent reviewer approves the same immutable draft revision",reviewed.detail.state==="approved"&&reviewed.detail.reviewerId===identities[1].id&&reviewed.detail.revision===current.detail.revision);
 const selfPublish=await mutation(reviewer,reviewed,"publish");
 check("reviewer cannot publish their own approval even with publisher role",selfPublish.status===403);
 await navigate(publisher,"/cms/knowledge?id="+draft.id);
 await actionUi(publisher,"立即發布");
 const published=(await publicList(anonymous,{q:publicTitle})).items.find(item=>item.id===draft.id);
 check("third person publishes the reviewed revision to the public model",published?.payload.title===publicTitle&&published.revision===reviewed.detail.revision&&noPrivateFields(published));
 const publicDetail=await request(anonymous,"/support/help/"+draft.slug);
 check("published HTML omits private approval evidence and actor IDs",publicDetail.status===200&&!publicDetail.text.includes("隔離驗證來源；僅供此可拋棄資料庫測試")&&!publicDetail.text.includes("隔離驗證一般操作說明；不包含文化內容")&&identities.every(identity=>!publicDetail.text.includes(identity.id)));
 const knowledgeNotices=await request(editor,"/api/notifications?filter=system&limit=20");
 check("existing notification contract accepts knowledge publication events",knowledgeNotices.status===200&&knowledgeNotices.data.items.some(item=>item.target.kind==="knowledge"&&item.target.id===draft.id&&item.event==="publish")&&!knowledgeNotices.text.includes("隔離驗證來源；僅供此可拋棄資料庫測試"));
 const bookmarkSave=await request(anonymous,"/api/member/bookmarks",{action:"set",target:{kind:"knowledge",id:draft.id},saved:true});
 const bookmarkList=await request(anonymous,"/api/member/bookmarks?kind=knowledge&limit=20");
 check("existing bookmarks contract accepts the published knowledge target",bookmarkSave.status===200&&bookmarkList.status===200&&bookmarkList.data.items.some(item=>item.id===draft.id&&item.item?.title===publicTitle));
 const firstPublishedRevision=published.revision;
 const firstPublishedFeedback=await request(anonymous,"/api/knowledge/feedback?"+new URLSearchParams({id:draft.id,revision:String(firstPublishedRevision)}));
 assert.equal(firstPublishedFeedback.status,200);
 const oldFeedbackBody={context:firstPublishedFeedback.data.context,id:draft.id,revision:firstPublishedRevision,expectedVersion:firstPublishedFeedback.data.version,helpful:true};
 assert.equal((await request(anonymous,"/api/knowledge/feedback",oldFeedbackBody)).status,200);
 await navigate(editor,"/cms/knowledge?id="+draft.id);
 await actionUi(editor,"建立修訂版本");
 await chooseStep(editor,1);
 const revisedTitle="隔離驗證：瀏覽器知識修訂第二版";
 await fillField(editor,"title",revisedTitle);
 await chooseStep(editor,2);
 const moved=await evaluate(editor,"(()=>{const blocks=[...document.querySelectorAll('.editor-block')];const row=blocks.find(row=>row.querySelector('select')?.value==='heading' && [...row.querySelectorAll('button')].some(button=>button.textContent.trim()==='向下移動'&&!button.disabled));if(!row)return false;[...row.querySelectorAll('button')].find(button=>button.textContent.trim()==='向下移動').click();return true;})()");
 assert.ok(moved,"Fixture includes a movable heading for persistent-anchor verification");
 await actionUi(editor,"儲存新版本");
 const revised=await workflow(editor,draft.id);
 const oldHeadings=published.payload.blocks.flatMap((block,index)=>block.type==="heading"?[{text:block.text,id:published.payload.knowledge.sectionIds[index]}]:[]);
 check("reordering a heading preserves its persisted section ID",oldHeadings.length>0&&oldHeadings.every(old=>revised.detail.payload.blocks.some((block,index)=>block.type==="heading"&&block.text===old.text&&revised.detail.payload.knowledge.sectionIds[index]===old.id)));
 const oldPublic=(await publicList(anonymous,{q:publicTitle})).items.find(item=>item.id===draft.id);
 const hiddenRevision=await publicList(anonymous,{q:revisedTitle});
 check("editing a new draft keeps the previous reviewed publication live",oldPublic?.revision===firstPublishedRevision&&oldPublic.payload.title===publicTitle&&!hiddenRevision.items.some(item=>item.id===draft.id));
 const revisionSuggestions=await request(anonymous,"/api/knowledge/suggestions?"+new URLSearchParams({q:revisedTitle,limit:"8"}));
 check("unpublished revision text does not enter keyword suggestions",revisionSuggestions.status===200&&!JSON.stringify(revisionSuggestions.data.items).includes(revisedTitle));
 const historyFirst=await request(editor,"/api/cms/content/knowledge/history?"+new URLSearchParams({id:draft.id,limit:"1"}));
 assert.equal(historyFirst.status,200);assert.match(historyFirst.cache??"",/no-store/);
 check("private revision history reports immutable payloads and a pagination cursor",historyFirst.data.id===draft.id&&historyFirst.data.items.length===1&&historyFirst.data.items[0].revision===revised.detail.revision&&historyFirst.data.items[0].payload.title===revisedTitle&&Number.isInteger(historyFirst.data.nextBefore));
 const historyOlder=await request(editor,"/api/cms/content/knowledge/history?"+new URLSearchParams({id:draft.id,limit:"10",before:String(historyFirst.data.nextBefore)}));
 check("history pagination preserves the earlier published revision and its feedback",historyOlder.status===200&&historyOlder.data.items.every(item=>item.revision<historyFirst.data.items[0].revision)&&historyOlder.data.items.some(item=>item.revision===firstPublishedRevision&&item.payload.title===publicTitle&&item.feedback.helpful===1));
 await chooseStep(editor,5);await click(editor,".knowledge-history button","查看歷史版本");
 await until(editor,"document.querySelectorAll('.knowledge-history-list button').length>0","real revision-history UI");
 assert.ok(await evaluate(editor,"(()=>{const button=[...document.querySelectorAll('.knowledge-history-list button')].find(button=>button.textContent.startsWith("+JSON.stringify("內容版本 "+firstPublishedRevision+" ·")+"));if(!button)return false;button.click();return true;})()"),"Earlier published revision is selectable");
 check("CMS history compares the selected snapshot against the current draft",await evaluate(editor,"document.querySelectorAll('.knowledge-history-compare>section').length===2 && document.querySelector('.knowledge-history-compare>section:first-child')?.textContent.includes("+JSON.stringify(publicTitle)+") && document.querySelector('.knowledge-history-compare>section:last-child')?.textContent.includes("+JSON.stringify(revisedTitle)+") && document.querySelector('.knowledge-history')?.textContent.includes('不同的欄位：標題')"));
 await actionUi(editor,"提交審核");
 await navigate(reviewer,"/cms/knowledge?id="+draft.id);await actionUi(reviewer,"核准",{rights:true});
 await navigate(publisher,"/cms/knowledge?id="+draft.id);await actionUi(publisher,"立即發布");
 const publishedSecond=(await publicList(anonymous,{q:revisedTitle})).items.find(item=>item.id===draft.id);
 check("a second review and third-person publish replace the public revision",publishedSecond?.revision===revised.detail.revision&&publishedSecond.payload.title===revisedTitle&&!(await publicList(anonymous,{q:publicTitle})).items.some(item=>item.id===draft.id));
 const revisedBookmark=await request(anonymous,"/api/member/bookmarks?kind=knowledge&limit=20");
 check("saved knowledge references follow the newly reviewed publication",revisedBookmark.status===200&&revisedBookmark.data.items.some(item=>item.id===draft.id&&item.item?.title===revisedTitle));
 await navigate(anonymous,"/support/help/"+draft.slug+"#"+encodeURIComponent(oldHeadings[0].id));
 check("an existing section permalink still resolves after the new revision",await evaluate(anonymous,"!!document.getElementById("+JSON.stringify(oldHeadings[0].id)+") && location.hash==="+JSON.stringify('#'+oldHeadings[0].id)));
 const oldRevisionFeedback=await request(anonymous,"/api/knowledge/feedback",oldFeedbackBody);
 check("feedback retry cannot target a superseded publication",oldRevisionFeedback.status===409);
 const newRevisionFeedback=await request(anonymous,"/api/knowledge/feedback?"+new URLSearchParams({id:draft.id,revision:String(publishedSecond.revision)}));
 check("new publication starts an independent member feedback revision",newRevisionFeedback.status===200&&newRevisionFeedback.data.version===0&&newRevisionFeedback.data.helpful===null);
 await navigate(publisher,"/cms/knowledge?id="+draft.id);await actionUi(publisher,"取消發布");
 check("withdrawal immediately removes the article route and knowledge results",await noPublishedRecord(anonymous,{...draft,payload:publishedSecond.payload}));
 const withdrawnSuggestions=await request(anonymous,"/api/knowledge/suggestions?"+new URLSearchParams({q:revisedTitle,limit:"8"}));
 check("withdrawal immediately removes keyword suggestions",withdrawnSuggestions.status===200&&!JSON.stringify(withdrawnSuggestions.data.items).includes(revisedTitle));
 const withdrawnBookmark=await request(anonymous,"/api/member/bookmarks?kind=knowledge&limit=20");
 check("withdrawn bookmarks retain only an unavailable reference without a title snapshot",withdrawnBookmark.status===200&&withdrawnBookmark.data.items.some(item=>item.id===draft.id&&item.item===null)&&!withdrawnBookmark.text.includes(revisedTitle));
 for(const kind of ["knowledge","all"]){
  const result=await request(anonymous,"/search?"+new URLSearchParams({kind,q:revisedTitle}));
  check("withdrawal immediately removes the global "+kind+" search link",result.status===200&&!result.text.includes('href="/support/help/'+draft.slug+'"'));
 }
 const withdrawnFeedback=await request(anonymous,"/api/knowledge/feedback",{context:newRevisionFeedback.data.context,id:draft.id,revision:publishedSecond.revision,expectedVersion:0,helpful:true});
 check("withdrawn knowledge cannot accept new helpfulness feedback",withdrawnFeedback.status===409);

 // A prior editor page must not submit a private draft as the next account.
 await navigate(editor,"/cms/knowledge?id="+draft.id);await actionUi(editor,"建立修訂版本");
 const beforeSwitch=await workflow(editor,draft.id);
 await chooseStep(editor,1);await fillField(editor,"title","隔離驗證：不應儲存的前一位編輯者草稿");
 const switchPage=await newPage(sharedEditor,"editor-account-switch");
 await navigate(switchPage,"/member");await click(switchPage,"button","登出");
 await until(switchPage,"location.pathname==='/login' && !!document.querySelector('form.auth-form')","real editor logout");
 check("actual logout revokes the editor's shared browser session",(await request(switchPage,"/api/identity/me")).status===401);
 const otherIdentity=await login(switchPage,fixture.otherEditor,"/cms/knowledge");
 const otherBefore=await workflow(switchPage);
 check("actual login replaces the old editor's cookies with another strong account",otherIdentity.id!==identities[0].id&&otherIdentity.level!=="password"&&(await request(editor,"/api/identity/me")).data.id===otherIdentity.id);
 const createId=crypto.randomUUID(),createSlug="r25-stale-create-"+createId.slice(0,8);
 const createAttempt=await mutation(switchPage,{context:beforeSwitch.context,detail:null},"create",{id:createId,slug:createSlug,payload:beforeSwitch.detail.payload});
 check("stale create context cannot create a document owned by the next editor",createAttempt.status===409&&createAttempt.data.code==="SESSION_CHANGED"&&(await workflow(switchPage)).total===otherBefore.total);
 const staleResponse=await actionUi(editor,"儲存新版本",{expectStatus:409});
 check("old CMS form receives an explicit session-change rejection",staleResponse.code==="SESSION_CHANGED");
 await until(editor,"!document.querySelector('[data-editor-field=\"title\"]') && document.querySelector('main')?.textContent.includes('登入身分已變更')","stale CMS draft controls cleared");
 check("CMS removes private draft controls after an account switch",await evaluate(editor,"!document.querySelector('[data-editor-field=\"title\"]') && !document.querySelector('.workflow-actions')"));
 const ownerAudit=await newPage(await freshContext(),"independent-owner-session");
 const ownerAuditIdentity=await login(ownerAudit,fixture.editor);
 const unchangedAfterSwitch=await workflow(ownerAudit,draft.id);
 check("account switch preserves both the original document and new account's list",ownerAuditIdentity.id===identities[0].id&&unchangedAfterSwitch.detail.version===beforeSwitch.detail.version&&unchangedAfterSwitch.detail.payload.title===beforeSwitch.detail.payload.title&&(await workflow(switchPage)).total===otherBefore.total);
 await click(editor,"a","重新開啟工作區");
 await until(editor,"!!document.querySelector('.content-admin') && location.pathname==='/cms/knowledge'","current account CMS recovery");
 check("reopening CMS loads the new account with no previous user's draft",(await workflow(editor)).identity.id===otherIdentity.id&&!await evaluate(editor,"document.querySelector('main').textContent.includes('不應儲存的前一位編輯者草稿')"));
 await click(editor,"button","建立內容");
 const createdSlug="r25-browser-created-"+crypto.randomUUID().slice(0,8),createdTitle="隔離驗證：CMS 建立的知識草稿";
 await fillField(editor,"title",createdTitle);await fillField(editor,"summary","隔離驗證：從五步共用編輯器建立的操作說明。");await fillField(editor,"slug",createdSlug);await fillField(editor,"category","platform");
 await chooseStep(editor,2);await fillSelector(editor,".editor-block select","heading");await fillField(editor,"block-0","隔離驗證開始");
 await click(editor,"button","新增段落");await fillField(editor,"block-1","此段內容僅驗證可拋棄資料庫中的真實建立流程。");
 await chooseStep(editor,3);await fillField(editor,"knowledge-appliesToVersion","V2.9");await fillField(editor,"knowledge-keywords","瀏覽器建立驗證");await fillField(editor,"knowledge-synonyms","建立測試");
 for(const [field,label] of [["knowledge-functions","服務與支援"],["knowledge-problemTypes","操作方法"]]){
  assert.ok(await evaluate(editor,"(()=>{const label=[...document.querySelectorAll('[data-editor-field="+JSON.stringify(field)+"] label')].find(label=>label.textContent.trim()==="+JSON.stringify(label)+");const input=label?.querySelector('input');if(!input||input.disabled)return false;if(!input.checked)input.click();return true;})()"),"Knowledge metadata checkbox is operable");
 }
 await chooseStep(editor,4);await fillField(editor,"publisher","隔離驗證工作區");await fillField(editor,"sourceName","隔離驗證自建操作文字");await fillField(editor,"license","僅供可拋棄測試資料庫驗證");
 const createdReceipt=await actionUi(editor,"建立草稿");
 // The editor navigates only after validating the create receipt. Read the ID
 // from that destination because Chrome may discard the old page's body.
 const createdId=await evaluate(editor,"new URL(location.href).searchParams.get('id')");
 assert.match(createdId,/^[0-9a-f-]{36}$/i,"The create form opens the persisted draft");
 if(createdReceipt.id!==null&&createdReceipt.id!==undefined)assert.equal(createdReceipt.id,createdId);
 const created=await workflow(editor,createdId);
 check("five-step shared editor creates one real knowledge draft",created.detail.ownerId===otherIdentity.id&&created.detail.state==="draft"&&created.detail.slug===createdSlug&&created.detail.payload.title===createdTitle&&created.detail.payload.knowledge.functions.includes("support")&&created.detail.payload.knowledge.problemTypes.includes("how-to")&&created.detail.payload.knowledge.sectionIds.length===2&&new Set(created.detail.payload.knowledge.sectionIds).size===2);
 check("a newly created CMS draft remains absent from the public product",await noPublishedRecord(anonymous,{id:created.detail.id,slug:createdSlug,payload:created.detail.payload}));
 await actionUi(editor,"封存");
 check("an unpublished knowledge draft can be archived through the common workflow",(await workflow(editor,created.detail.id)).detail.state==="archived");

 // Real published content and authorized CMS are evaluated at all specified sizes.
 const responsive=await newPage(await freshContext(),"responsive-public");
 const widths=[320,390,768,1440];
 for(const width of widths)for(const theme of ["light","dark"]){
  await send("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:false},responsive.sessionId);
  await send("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]},responsive.sessionId);
  for(const [name,path] of [["help","/support/help"],["FAQ","/support/faq"],["article","/support/help/"+help.slug],["global knowledge search","/search?kind=knowledge&q="+encodeURIComponent(help.payload.title)]]){
   await navigate(responsive,path);await setTheme(responsive,theme);
   const result=await evaluate(responsive,"({viewport:innerWidth,document:document.documentElement.scrollWidth,main:document.querySelector('main').scrollWidth,reduced:matchMedia('(prefers-reduced-motion: reduce)').matches,theme:document.documentElement.dataset.theme})");
   check(name+" fits "+width+"px "+theme+" with reduced motion",result.viewport===width&&result.document<=width+1&&result.main<=width+1&&result.reduced&&result.theme===theme);
  }
  await send("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:false},publisher.sessionId);
  await send("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]},publisher.sessionId);
  await navigate(publisher,"/cms/knowledge?id="+help.id);await setTheme(publisher,theme);await chooseStep(publisher,5);
  const cms=await evaluate(publisher,"({viewport:innerWidth,document:document.documentElement.scrollWidth,main:document.querySelector('main').scrollWidth,reduced:matchMedia('(prefers-reduced-motion: reduce)').matches,theme:document.documentElement.dataset.theme})");
  check("CMS preview fits "+width+"px "+theme+" with reduced motion",cms.document<=width+1&&cms.main<=width+1&&cms.reduced&&cms.theme===theme);
 }
 check("no uncaught browser runtime errors",errors.length===0);
}
try{await main();}
catch(error){record("knowledge browser regression run",false,{message:clean(error?.stack??error)});}
finally{
 if(ws?.readyState===WebSocket.OPEN){for(const context of contexts)try{await send("Target.disposeBrowserContext",{browserContextId:context});}catch{}ws.close();}
 if(chrome){chrome.kill();await Promise.race([new Promise(resolve=>chrome.once("exit",resolve)),pause(1500)]);}
 for(const task of pending.values()){clearTimeout(task.timer);task.reject(Error("Browser runner closed"));}pending.clear();
 if(profile)await rm(profile,{recursive:true,force:true});
 const totals={checks:checks.length,passed:checks.filter(row=>row.passed).length,failed:checks.filter(row=>!row.passed).length};
 const evidence={scope:"Real disposable Chromium/Web/BFF/API/PostgreSQL; V2.9 knowledge guide and FAQ, global search, three-person publication, immutable revisions, withdrawal, member feedback, strong authentication and account-switch isolation. Not production or full-site acceptance.",sourceCommit:process.env.R25_SOURCE_COMMIT??null,recordedAt:new Date().toISOString(),checks,errors,totals};
 await mkdir(dirname(output),{recursive:true});await writeFile(output,redact(JSON.stringify(evidence,null,2))+"\n",{mode:0o600});
 console.log(JSON.stringify({...totals,output}));if(totals.failed)process.exitCode=1;
}
