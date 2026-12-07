import {spawn} from "node:child_process";
import {createServer} from "node:http";
import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const seen=[],checks=[],errors=[];
const fixture=createServer((req,res)=>{
 const u=new URL(req.url,"http://127.0.0.1:19101");res.setHeader("content-type","application/json");res.setHeader("cache-control","no-store");
 if(u.pathname!=="/api/v1/search/public"){res.statusCode=503;res.end(JSON.stringify({code:"FIXTURE_ONLY"}));return;}
 seen.push(Object.fromEntries(u.searchParams));
 if(u.searchParams.get("q")==="fixture-unavailable"){res.statusCode=503;res.end(JSON.stringify({code:"SEARCH_UNAVAILABLE"}));return;}
 res.end(JSON.stringify({schemaVersion:"1.0.0",generation:"rebuild-20261206-1820",scope:"public",total:0,page:Number(u.searchParams.get("page")||1),limit:Number(u.searchParams.get("limit")||20),facets:["culture","places","language","events","news"].map(kind=>({kind,count:0})),items:[]}));
});
let web,chrome,ws;const pending=new Map();let seq=0;
const check=(name,value)=>{checks.push({name,passed:!!value});assert.ok(value,name);console.log("PASS "+name);};
try{
 await new Promise((r,j)=>{fixture.once("error",j);fixture.listen(19101,"127.0.0.1",r);});
 web=spawn(process.execPath,["/work/node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p","19102"],{cwd:"/work/apps/web",env:{...process.env,STATUS_API_ORIGIN:"http://127.0.0.1:19101",NEXT_TELEMETRY_DISABLED:"1"},stdio:["ignore","inherit","inherit"]});
 let ready=false;for(let n=0;n<80;n++){try{if((await fetch("http://127.0.0.1:19102/search")).ok){ready=true;break;}}catch{}await wait(250);}assert.ok(ready,"candidate web ready");
 chrome=spawn("/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell",["--headless","--no-sandbox","--disable-dev-shm-usage","--remote-debugging-port=19103","--user-data-dir=/tmp/r12-chrome","about:blank"],{stdio:"ignore"});
 let targets;for(let n=0;n<60;n++){try{targets=await(await fetch("http://127.0.0.1:19103/json/list")).json();if(targets?.length)break;}catch{}await wait(150);}assert.ok(targets?.length);
 ws=new WebSocket(targets.find(x=>x.type==="page").webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(m.error):p.resolve(m.result);}else if(m.method==="Runtime.exceptionThrown")errors.push(m.params.exceptionDetails.text);};
 const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});
 const ev=async expression=>{const r=await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true,userGesture:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;};
 const until=async expr=>{for(let n=0;n<100;n++){try{if(await ev(expr))return true;}catch{}await wait(100);}return false;};
 const nav=async path=>{await send("Page.navigate",{url:"http://127.0.0.1:19102"+path});assert.ok(await until('document.readyState==="complete" && !!document.querySelector(".search-filters-v29")'));await wait(500);};
 await send("Page.enable");await send("Runtime.enable");
 for(const [w,theme] of [[320,"light"],[390,"dark"],[768,"light"],[1440,"dark"]]){
  await send("Emulation.setDeviceMetricsOverride",{width:w,height:900,deviceScaleFactor:1,mobile:false});
  await send("Emulation.setEmulatedMedia",{features:[{name:"prefers-color-scheme",value:theme}]});
  await nav("/search?q=%E8%8A%B1&kind=language&dialect=Zhiben");
  check(w+"px "+theme+" no document overflow",await ev("document.documentElement.scrollWidth<=innerWidth+1"));
  check(w+"px filter disclosure and 44px control",await ev('document.querySelector(".search-filter-disclosure").open && document.querySelector(".search-filter-disclosure summary").getBoundingClientRect().height>=44'));
 }
 await nav("/search?q=%E8%8A%B1&kind=language&dialect=Zhiben");
 check("actual empty-state response",await ev('document.querySelector("main").innerText.includes("找不到符合條件的內容")'));
 await ev('(()=>{const s=document.querySelector("select[name=kind]");Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(s,"news");s.dispatchEvent(new Event("change",{bubbles:true}));return true})()');
 check("non-language resets and disables dialect",await until('document.querySelector("select[name=dialect]").disabled && document.querySelector("select[name=dialect]").value==="all"'));
 await ev('document.querySelector(".search-query-control button").click();true');
 check("submitted filters retain keyword and valid kind",await until('new URL(location.href).searchParams.get("kind")==="news" && new URL(location.href).searchParams.get("q")==="花"'));
 check("request reached fixture with safe dialect",seen.some(x=>x.kind==="news"&&x.q==="花"&&x.dialect==="all"));
 await nav("/search?q=fixture-unavailable");
 check("service error distinct from no results",await ev('document.querySelector("main").innerText.includes("搜尋服務暫時無法使用")&&!document.querySelector("main").innerText.includes("找不到符合條件的內容")'));
 check("no uncaught browser exceptions",errors.length===0);
}catch(e){console.error(e);process.exitCode=1;}
finally{ws?.close();chrome?.kill();web?.kill();fixture.close();await writeFile("/out/browser-results.json",JSON.stringify({scope:"actual candidate browser with loopback empty/public error fixture; no real deployment or login",checks,errors,requests:seen.length},null,2));}
