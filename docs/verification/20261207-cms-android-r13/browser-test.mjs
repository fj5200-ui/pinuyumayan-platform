import {spawn} from "node:child_process";
import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const checks=[],errors=[];let writes=0,web,chrome,ws;const pending=new Map();let seq=0;
const check=(name,value)=>{assert.ok(value,name);checks.push({name,result:"PASS"});console.log("PASS",name);};
try{
 web=spawn(process.execPath,["/work/node_modules/next/dist/bin/next","dev","--webpack","-H","127.0.0.1","-p","19132"],{cwd:"/work/apps/web",env:{...process.env,NEXT_TELEMETRY_DISABLED:"1",STATUS_API_ORIGIN:"http://127.0.0.1:9/"},stdio:["ignore","inherit","inherit"]});
 let ready=false;for(let n=0;n<100;n++){try{if((await fetch("http://127.0.0.1:19132/r13-fixture")).ok){ready=true;break;}}catch{}await wait(250);}assert.ok(ready,"component fixture ready");
 chrome=spawn("/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell",["--headless","--no-sandbox","--disable-dev-shm-usage","--remote-debugging-port=19133","--user-data-dir=/tmp/r13-chrome","about:blank"],{stdio:"ignore"});
 let targets;for(let n=0;n<60;n++){try{targets=await(await fetch("http://127.0.0.1:19133/json/list")).json();if(targets?.length)break;}catch{}await wait(150);}assert.ok(targets?.length);
 ws=new WebSocket(targets.find(x=>x.type==="page").webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(m.error):p.resolve(m.result);}else if(m.method==="Page.javascriptDialogOpening"&&m.params.type==="beforeunload"){ws.send(JSON.stringify({id:++seq,method:"Page.handleJavaScriptDialog",params:{accept:true}}));}else if(m.method==="Runtime.exceptionThrown")errors.push(m.params.exceptionDetails.text);else if(m.method==="Network.requestWillBeSent"&&m.params.request.method==="POST"&&m.params.request.url.includes("/api/cms/"))writes++;};
 const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});
 const ev=async expression=>{const r=await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true,userGesture:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;};
 const until=async expr=>{for(let n=0;n<80;n++){try{if(await ev(expr))return true;}catch{}await wait(100);}return false;};
 const click=async label=>{assert.ok(await ev("(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==="+JSON.stringify(label)+");if(!b||b.disabled)return false;b.click();return true})()"),"button "+label);await wait(180);};
 const fill=async (key,value)=>{assert.ok(await ev("(()=>{const e=document.querySelector('[data-editor-field=\""+key+"\"]');if(!e)return false;const proto=e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:e.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(e,"+JSON.stringify(value)+");e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}));return true})()"),"field "+key);await wait(100);};
 const focused=async key=>await until("document.activeElement?.getAttribute('data-editor-field')==="+JSON.stringify(key)+"&&document.querySelectorAll('[aria-invalid=true]').length===1");
 const nav=async path=>{await send("Page.navigate",{url:"http://127.0.0.1:19132/r13-fixture"+path});assert.ok(await until('document.readyState==="complete" && !!document.querySelector(".content-admin-editor")'));await wait(800);};
 await send("Page.enable");await send("Runtime.enable");await send("Network.enable");
 await send("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:false});
 await nav("");await click("建立內容");
 check("news five steps",await ev("document.querySelectorAll('.editor-steps button').length===5"));
 await click("下一步");check("first missing title focus",await focused("title"));
 await fill("title","隔離欄位測試");await click("下一步");check("missing summary focus",await focused("summary"));
 await fill("summary","測試摘要");await fill("slug","r13-fixture-only");await click("下一步");await click("下一步");check("body missing focus",await focused("block-0"));
 await fill("block-0","僅 UI 測試正文");await click("下一步");
 check("empty optional step supports skip",await ev("[...document.querySelectorAll('.editor-step-actions button')].some(b=>b.textContent.trim()==='略過')"));
 await fill("tags","fixture-tag");
 check("filled optional step uses next",await ev("[...document.querySelectorAll('.editor-step-actions button')].some(b=>b.textContent.trim()==='下一步')&&![...document.querySelectorAll('.editor-step-actions button')].some(b=>b.textContent.trim()==='略過')"));
 await click("下一步");await click("下一步");check("source step focuses missing publisher",await focused("publisher"));
 await fill("publisher","測試單位");await fill("sourceName","隔離測試來源");await fill("license","僅測試");await click("下一步");
 check("final review actual body and action",await until("document.querySelector('.editor-review .editorial-body')?.textContent.includes('僅 UI 測試正文')&&[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='建立草稿')"));
 await ev("document.querySelector('.editor-steps button').click();true");await wait(150);await fill("title","");await ev("document.querySelector('.editor-steps button:last-child').click();true");check("earlier edit blocks final jump",await focused("title"));
 for(const [width,theme] of [[320,"light"],[390,"dark"],[768,"light"],[1440,"dark"]]){
  await send("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:false});await send("Emulation.setEmulatedMedia",{features:[{name:"prefers-color-scheme",value:theme}]});await wait(180);
  check(width+"px "+theme+" no page overflow",await ev("document.documentElement.scrollWidth<=innerWidth+1"));
 }
 await nav("?kind=events");await click("建立內容");await fill("title","隔離活動測試");await fill("summary","活動摘要");await fill("slug","r13-event-fixture");await fill("dateState","confirmed");await click("下一步");check("confirmed event needs actual start",await focused("startsAt"));
 await fill("dateState","pending");await click("下一步");check("pending date not invented",await until("!!document.querySelector('[data-editor-field=block-0]')&&!document.querySelector('[data-editor-field=startsAt]')"));
 check("no authenticated writes and runtime exceptions",writes===0&&errors.length===0);
}catch(e){console.error(e);checks.push({name:"component harness",result:"FAIL",message:String(e.message).slice(0,500)});process.exitCode=1;}
finally{ws?.close();chrome?.kill();web?.kill();await writeFile("/out/browser-results.json",JSON.stringify({scope:"actual editor component, network-isolated fixture props only, no authentication or write operation",checks,writes,errors},null,2));console.log(JSON.stringify({checks,writes,errors}));}