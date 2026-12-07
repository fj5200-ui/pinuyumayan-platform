import {spawn} from "node:child_process";
import {createServer} from "node:http";
import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const id="a".repeat(64), empty="b".repeat(64), missing="c".repeat(64), checks=[],errors=[];
const path="/culture/article/"+id;
const item={id,kind:"culture",title:"隔離閱讀驗證",indigenousTitle:null,category:"history",summary:"僅供工程測試，不是文化資料。",body:Array.from({length:25},(_,i)=>"隔離驗證段落 "+(i+1)+"。".repeat(150)),tribes:[],area:null,visibility:"content",point:null,publishedAt:"2026-12-07T03:00:00Z",rights:{code:"CC-BY-4.0",rawLabel:"CC-BY-4.0",version:"4.0",officialUri:"https://creativecommons.org/licenses/by/4.0/deed.zh-hant",labelState:"verified",sourceTitle:"Test source",sourceUri:"https://example.com/source",provider:"Test",creator:"Test author",rightsHolder:null,attribution:"Test attribution",sourceVersion:"test-v1",adaptation:"none",modificationNote:null,rightsState:"approved",cultureState:"approved",sourceChecked:true,conditionsChecked:true,markerVerified:true}};
const fixture=createServer((req,res)=>{
 const u=new URL(req.url,"http://127.0.0.1:19101");res.setHeader("content-type","application/json");res.setHeader("cache-control","no-store");
 if(u.pathname==="/api/v1/heritage/culture/"+id)res.end(JSON.stringify(item));
 else if(u.pathname==="/api/v1/heritage/culture/"+empty)res.end(JSON.stringify({...item,id:empty,body:[]}));
 else{res.statusCode=u.pathname==="/api/v1/heritage/culture/"+missing?404:503;res.end(JSON.stringify({code:"FIXTURE_ONLY"}));}
});
let web,chrome,ws;const pending=new Map();let seq=0;
const check=(name,value)=>{checks.push({name,passed:!!value});assert.ok(value,name);console.log("PASS "+name);};
try{
 await new Promise((r,j)=>{fixture.once("error",j);fixture.listen(19101,"127.0.0.1",r);});
 web=spawn(process.execPath,["/work/node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p","19102"],{cwd:"/work/apps/web",env:{...process.env,STATUS_API_ORIGIN:"http://127.0.0.1:19101",NEXT_TELEMETRY_DISABLED:"1"},stdio:["ignore","inherit","inherit"]});
 let ready=false;for(let n=0;n<100;n++){try{if((await fetch("http://127.0.0.1:19102"+path)).ok){ready=true;break;}}catch{}await delay(250);}assert.ok(ready,"candidate web ready");
 chrome=spawn("/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell",["--headless","--no-sandbox","--disable-dev-shm-usage","--remote-debugging-port=19103","--user-data-dir=/tmp/r21-chrome","about:blank"],{stdio:"ignore"});
 let targets;for(let n=0;n<60;n++){try{targets=await(await fetch("http://127.0.0.1:19103/json/list")).json();if(targets?.length)break;}catch{}await delay(150);}assert.ok(targets?.length);
 ws=new WebSocket(targets.find(x=>x.type==="page").webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(m.error):p.resolve(m.result);}else if(m.method==="Runtime.exceptionThrown")errors.push(m.params.exceptionDetails.text);};
 const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});
 const ev=async expression=>{const r=await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true,userGesture:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;};
 const until=async expr=>{for(let n=0;n<100;n++){try{if(await ev(expr))return true;}catch{}await delay(100);}return false;};
 const nav=async p=>{await send("Page.navigate",{url:"http://127.0.0.1:19102"+p});assert.ok(await until('document.readyState==="complete" && !!document.querySelector("main")'));await delay(700);};
 await send("Page.enable");await send("Runtime.enable");
 await send("Page.addScriptToEvaluateOnNewDocument",{source:"Object.defineProperty(navigator,'share',{value:undefined});Object.defineProperty(navigator,'clipboard',{value:undefined});"});
 for(const [w,theme] of [[320,"light"],[390,"dark"],[768,"light"],[1440,"dark"]]){
  await send("Emulation.setDeviceMetricsOverride",{width:w,height:900,deviceScaleFactor:1,mobile:false});
  await send("Emulation.setEmulatedMedia",{features:[{name:"prefers-color-scheme",value:theme}]});
  await nav(path);
  check(w+"px "+theme+" no document overflow",await ev("document.documentElement.scrollWidth<=innerWidth+1"));
  check(w+"px controls and rights",await ev('!!document.querySelector(".heritage-reading-tools progress") && !!document.querySelector(".rights-notice a[rel~=license]")'));
 }
 await nav(path+"?private=do-not-share");
 check("actual body and initial position",await ev('document.querySelectorAll("#heritage-reading-body p").length===25 && document.querySelector("progress").value<100'));
 const initial=await ev('getComputedStyle(document.querySelector("#heritage-reading-body")).fontSize');
 await ev('Array.from(document.querySelectorAll(".heritage-reading-tools button")).find(x=>x.textContent==="放大字級").click();true');
 check("font size increases",await until('parseFloat(getComputedStyle(document.querySelector("#heritage-reading-body")).fontSize)>'+parseFloat(initial)));
 await ev('Array.from(document.querySelectorAll(".heritage-reading-tools button")).find(x=>x.textContent==="還原字級").click();true');
 check("font resets",await until('getComputedStyle(document.querySelector("#heritage-reading-body")).fontSize==='+JSON.stringify(initial)));
 await ev('window.scrollTo(0,document.documentElement.scrollHeight);true');
 check("body end reaches 100 percent",await until('document.querySelector("progress").value===100'));
 await ev('window.scrollTo(0,0);true');
 check("scroll back updates real position",await until('document.querySelector("progress").value<100'));
 await ev('Array.from(document.querySelectorAll(".heritage-reading-tools button")).find(x=>x.textContent==="分享文章").click();true');
 check("share fallback only canonical article path",await until('document.querySelector(".heritage-share-url input")?.value==='+JSON.stringify("http://127.0.0.1:19102"+path)));
 await nav("/culture/article/"+empty);
 check("empty article does not invent reading progress",await ev('!!document.querySelector(".heritage-reading-tools")&&!document.querySelector(".heritage-reading-tools progress")'));
 assert.equal((await fetch("http://127.0.0.1:19102/culture/article/"+missing)).status,404);
 await send("Page.navigate",{url:"http://127.0.0.1:19102/culture/article/"+missing});
 assert.ok(await until("document.readyState===\"complete\" && location.pathname.endsWith("+JSON.stringify(missing)+")"));
 check("missing article cannot show share or progress",await ev('!document.querySelector(".heritage-reading-tools")'));
 check("no uncaught browser exceptions",errors.length===0);
}catch(e){console.error(e);process.exitCode=1;}
finally{ws?.close();chrome?.kill();web?.kill();fixture.close();await writeFile("/out/browser-results.json",JSON.stringify({scope:"actual candidate Web browser; loopback synthetic rights-cleared fixture; no publication, login or real culture data",checks,errors},null,2));}
