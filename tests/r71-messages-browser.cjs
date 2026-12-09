const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict"),ts=require("typescript");
const {chromium}=require("playwright");
const root=path.resolve(__dirname,".."),modules={};
const add=(id,code)=>modules[id]=code;
for(const [name,file] of [["react","react.production.js"],["react/jsx-runtime","react-jsx-runtime.production.js"]])add(name,fs.readFileSync(path.join(path.dirname(require.resolve("react/package.json")),"cjs",file),"utf8"));
for(const [name,file] of [["react-dom","react-dom.production.js"],["react-dom/client","react-dom-client.production.js"]])add(name,fs.readFileSync(path.join(path.dirname(require.resolve("react-dom/package.json")),"cjs",file),"utf8"));
add("scheduler",fs.readFileSync(path.join(path.dirname(require.resolve("scheduler/package.json")),"cjs/scheduler.production.js"),"utf8"));
function compile(id,file=path.join(root,id)){add(id,ts.transpileModule(fs.readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText);}
for(const f of fs.readdirSync(path.join(root,"packages/platform-contract")).filter(f=>f.endsWith(".ts")))compile("packages/platform-contract/"+f);
compile("apps/web/components/messages-workspace.tsx",process.env.PINU_MESSAGES_SOURCE||path.join(root,"apps/web/components/messages-workspace.tsx"));
compile("apps/web/components/communication-client.ts");
add("next/link",'module.exports=function Link({href,children,...props}){return require("react").createElement("a",{...props,href},children)}');
add("next/navigation",'exports.useRouter=()=>({replace:(url)=>history.replaceState(null,"",url)});');
const bundle='(()=>{const process={env:{NODE_ENV:"production"}};const modules={'+Object.entries(modules).map(([id,src])=>JSON.stringify(id)+':function(require,module,exports){\n'+src+'\n}').join(",")+'};const cache={};function resolve(name,from){if(!name.startsWith("."))return name;const parts=(from.slice(0,from.lastIndexOf("/")+1)+name).split("/"),out=[];for(const p of parts){if(p==="..")out.pop();else if(p&&p!==".")out.push(p)}const id=out.join("/");return modules[id]?id:modules[id+".ts"]?id+".ts":id+".tsx"}function load(name,from=""){const id=resolve(name,from);if(cache[id])return cache[id].exports;if(!modules[id])throw Error("Missing test module "+id);const m={exports:{}};cache[id]=m;modules[id](n=>load(n,id),m,m.exports);return m.exports}const React=load("react"),h=React.createElement,{createRoot}=load("react-dom/client"),{MessagesWorkspace}=load("apps/web/components/messages-workspace.tsx");function Harness(){const [key,setKey]=React.useState(0);return h("main",{className:"content"},h("button",{id:"remount",onClick:()=>setKey(k=>k+1)},"重新開啟訊息頁"),h(MessagesWorkspace,{key,initialId:null}))}createRoot(document.getElementById("root")).render(h(Harness))})()';
const css=fs.readFileSync(process.env.PINU_MESSAGES_CSS||path.join(root,"apps/web/app/communication.css"),"utf8")+
'body{margin:0;padding:16px;font:16px sans-serif;--line:#ddd;--bg:white;--card:white;--ink:#222;--secondary:#f0f1f4;--muted:#555;--link:#3656bc;--pds-section-gap:16px;--pds-card-gap:12px}.content{container-type:inline-size}.member-actions{display:flex;gap:8px;flex-wrap:wrap}button,input,textarea{font:inherit}button{min-height:44px}*{box-sizing:border-box}';
const ids=["11111111-1111-4111-8111-111111111111","22222222-2222-4222-8222-222222222222"],handles=["alpha-peer","beta-peer"],stamp="2026-12-09T01:00:00.000Z",checks=[];
function fixture(){return {context:"a".repeat(64),expired:false,failSend:false,posts:[],counts:new Map()};}
const conv=i=>({id:ids[i],peer:handles[i],state:"active",direction:"outgoing",updatedAt:i?stamp:"2026-12-09T01:01:00.000Z",unread:0,canSend:true,blockedBySelf:false});
function envelope(s,view,data){return {schemaVersion:"1.0.0",generation:"rebuild-20261206-1820",scope:"self",context:s.context,view,data};}
function message(seq,i){return {seq:String(seq),clientId:"33333333-3333-4333-8333-"+String(seq).padStart(12,"0"),own:seq%2===0,text:"隔離測試 "+handles[i]+" 訊息 "+seq+"。".repeat(12),sentAt:stamp,status:seq%2===0?"saved":null};}
async function route(s,r){
 const u=new URL(r.request().url());if(u.pathname!=="/api/communication")return r.fulfill({contentType:"text/html",body:"<meta name='viewport' content='width=device-width,initial-scale=1'><div id='root'></div>"});
 if(s.expired)return r.fulfill({status:401,contentType:"application/json",body:JSON.stringify({code:"AUTH_REQUIRED"})});
 if(r.request().method()==="POST"){
  const b=r.request().postDataJSON();s.posts.push(b);
  if(b.context!==s.context)return r.fulfill({status:409,contentType:"application/json",body:JSON.stringify({code:"SESSION_CHANGED"})});
  if(b.action==="send"&&s.failSend){s.failSend=false;return r.fulfill({status:503,contentType:"application/json",body:JSON.stringify({code:"UNAVAILABLE"})});}
  const data={schemaVersion:"1.0.0",generation:"rebuild-20261206-1820",scope:"self",context:s.context,action:b.action,changed:true,conversationId:b.action==="start"?ids[handles.indexOf(b.handle)]??ids[0]:b.id??null,messageSeq:b.action==="send"?"41":null};
  return r.fulfill({contentType:"application/json",body:JSON.stringify(data)});
 }
 const q=Object.fromEntries(u.searchParams),i=ids.indexOf(q.id);let data;
 if(q.view==="inbox")data={items:[conv(0),conv(1)].filter(c=>(!q.q||c.peer.includes(q.q))&&(q.filter!=="unread"||c.unread>0)&&q.filter!=="requests"),nextCursor:null};
 else if(q.view==="thread"&&i>=0){const start=q.before?1:21;data={conversation:conv(i),items:Array.from({length:20},(_,n)=>message(start+n,i)),nextBefore:q.before?null:"21"};}
 else if(q.view==="settings")data={version:0,ownHandle:"fixture-member",preferences:{discoverable:true,mode:"invite",shareRead:false}};
 else return r.fulfill({status:404,contentType:"application/json",body:"{}"});
 return r.fulfill({contentType:"application/json",body:JSON.stringify(envelope(s,q.view,data))});
}
async function choose(p,i){await p.getByRole("button",{name:new RegExp("@"+handles[i])}).click();await p.getByRole("textbox",{name:"訊息內容",exact:true}).waitFor();}
const draft=p=>p.getByRole("textbox",{name:"訊息內容",exact:true});
const cases=[
 ["leave-page warning tracks inactive drafts and clears after the last draft is erased",async(p,s)=>{
  p.on("dialog",d=>d.accept());const warns=()=>p.evaluate(()=>{const e=new Event("beforeunload",{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented;});
  await choose(p,0);await draft(p).fill("尚未送出的草稿");await choose(p,1);assert.equal(await warns(),true);await choose(p,0);await draft(p).fill("");assert.equal(await warns(),false);
 }],
 ["opening the same conversation by handle preserves its current draft",async(p,s)=>{
  p.on("dialog",d=>d.accept());await choose(p,0);await draft(p).fill("重開同一對話也保留");
  await p.getByRole("textbox",{name:"完整會員識別名稱",exact:true}).fill(handles[0]);await p.getByRole("button",{name:"開啟",exact:true}).click();
  await p.waitForFunction(()=>!document.querySelector(".message-start button").disabled);
  assert.equal(await draft(p).inputValue(),"重開同一對話也保留");assert.equal(s.posts.filter(x=>x.action==="send").length,0);
 }],
 ["separate conversation drafts survive switching without confirmation",async(p,s)=>{
  let dialogs=0;p.on("dialog",async d=>{dialogs++;await d.accept()});
  await choose(p,0);await draft(p).fill("第一個對話未送草稿");await choose(p,1);assert.equal(await draft(p).inputValue(),"");await draft(p).fill("第二個對話未送草稿");await choose(p,0);assert.equal(await draft(p).inputValue(),"第一個對話未送草稿");await choose(p,1);assert.equal(await draft(p).inputValue(),"第二個對話未送草稿");assert.equal(dialogs,0);assert.equal(s.posts.filter(x=>x.action==="send").length,0);
 }],
 ["uncertain send keeps its client id and content across conversations",async(p,s)=>{
  p.on("dialog",d=>d.accept());s.failSend=true;await choose(p,0);await draft(p).fill("請保留同一份重試");await p.getByRole("button",{name:"傳送",exact:true}).click();await p.getByRole("button",{name:"重試同一訊息",exact:true}).waitFor();
  const first=s.posts.find(x=>x.action==="send");assert.ok(first);await choose(p,1);await draft(p).fill("另一個草稿");await choose(p,0);assert.equal(await draft(p).inputValue(),first.text);assert.equal(await draft(p).getAttribute("readonly"),"");
  await p.getByRole("button",{name:"重試同一訊息",exact:true}).click();await p.getByText("已確認伺服器保存訊息。",{exact:true}).waitFor();const sends=s.posts.filter(x=>x.action==="send");assert.equal(sends.length,2);assert.equal(sends[1].clientId,first.clientId);assert.equal(sends[1].id,first.id);assert.equal(await draft(p).inputValue(),"");await choose(p,1);assert.equal(await draft(p).inputValue(),"另一個草稿");
 }],
 ["loading earlier messages preserves the current reading position",async(p,s)=>{
  await choose(p,0);
  const before=await p.locator(".message-history").evaluate(el=>{el.scrollTop=140;const node=el.querySelectorAll("article")[4];return {text:node.textContent,offset:node.getBoundingClientRect().top-el.getBoundingClientRect().top,height:el.scrollHeight};});
  await p.getByRole("button",{name:"載入較早訊息",exact:true}).click();await p.waitForFunction(()=>document.querySelectorAll(".message-history article").length===40);
  const after=await p.locator(".message-history").evaluate((el,text)=>{const node=[...el.querySelectorAll("article")].find(x=>x.textContent===text);return {offset:node.getBoundingClientRect().top-el.getBoundingClientRect().top,height:el.scrollHeight}},before.text);
  assert.ok(after.height>before.height);assert.ok(Math.abs(after.offset-before.offset)<3,"reader moved "+Math.round(after.offset-before.offset)+"px");
 }],
 ["session change clears all drafts, retries and leave-page warning",async(p,s)=>{
  p.on("dialog",d=>d.accept());await choose(p,0);await draft(p).fill("舊帳號第一份私人草稿");await choose(p,1);await draft(p).fill("舊帳號第二份私人草稿");s.context="b".repeat(64);
  await p.locator(".message-sidebar").getByRole("button",{name:"重新取得",exact:true}).click();await p.getByRole("heading",{name:"登入狀態已變更",exact:true}).waitFor();
  assert.equal(await p.getByRole("textbox",{name:"訊息內容",exact:true}).count(),0);
  assert.ok(!(await p.locator("body").textContent()).includes("舊帳號"));
  assert.equal(await p.evaluate(()=>{const e=new Event("beforeunload",{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented;}),false);
  assert.equal(await p.evaluate(()=>Object.values(localStorage).concat(Object.values(sessionStorage)).some(x=>x.includes("私人草稿"))),false);
  await p.locator("#remount").click();await choose(p,0);assert.equal(await draft(p).inputValue(),"");await choose(p,1);assert.equal(await draft(p).inputValue(),"");
 }],
 ["mobile return to inbox keeps the unfinished draft",async(p,s)=>{
  p.on("dialog",d=>d.accept());await choose(p,0);await draft(p).fill("手機未送草稿");await p.getByRole("button",{name:"返回對話",exact:true}).click();await p.locator(".message-sidebar").waitFor({state:"visible"});await choose(p,0);assert.equal(await draft(p).inputValue(),"手機未送草稿");
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 }]
];
(async()=>{const browser=await chromium.launch({headless:true,args:["--no-sandbox"]});try{for(const [name,run] of cases){const state=fixture(),context=await browser.newContext(name.startsWith("mobile")?{viewport:{width:390,height:844},isMobile:true,hasTouch:true}:{viewport:{width:1440,height:900}}),p=await context.newPage(),errors=[];p.setDefaultTimeout(7000);p.on("pageerror",e=>errors.push(e.message));await p.route("https://messages-fixture.invalid/**",r=>route(state,r));try{await p.goto("https://messages-fixture.invalid/");await p.addStyleTag({content:css});await p.addScriptTag({content:bundle});await p.getByRole("button",{name:/@alpha-peer/}).waitFor();await run(p,state);assert.deepEqual(errors,[]);checks.push({name,status:"PASS"});}catch(e){checks.push({name,status:"FAIL",message:String(e.message).slice(0,600),errors});}finally{await context.close();}}}finally{await browser.close();const result={scope:"Actual production React component and communication hook in Chromium with isolated HTTP contract fixtures; not deployment or live API acceptance",checks};console.log(JSON.stringify(result,null,2));if(process.env.PINU_MESSAGES_OUTPUT)fs.writeFileSync(process.env.PINU_MESSAGES_OUTPUT,JSON.stringify(result,null,2)+"\n");if(checks.some(x=>x.status!=="PASS"))process.exitCode=1;}})().catch(e=>{console.error(e);process.exit(1)});
