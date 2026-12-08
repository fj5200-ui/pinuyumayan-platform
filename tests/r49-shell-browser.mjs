import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

// R49 shell resilience against the disposable Web container, in three phases:
// main (back control, not-found, skeleton, media lifecycle, offline banner),
// outage (a real API outage renders the graceful degraded status honestly),
// recover (after the API returns, the page recovers with a fresh snapshot).
const phase=process.argv[2]?"main";
assert.ok(["main","outage","recover"].includes(phase),"explicit phase required");
const origin="http://127.0.0.1:3281";
const chromePath=process.env.R49_CHROME_BIN??"/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell";
const profile=await mkdtemp(join(tmpdir(),"pinu-shell-r49-"));
const chrome=spawn(chromePath,["--no-sandbox","--disable-dev-shm-usage","--disable-background-networking","--disable-gpu","--autoplay-policy=no-user-gesture-required","--remote-debugging-port=19359","--user-data-dir="+profile,"about:blank"],{stdio:"ignore"});
let ws,seq=0;const pending=new Map();const results=[];
const pause=ms=>new Promise(r=>setTimeout(r,ms));
function send(method,params={}){return new Promise((resolve,reject)=>{const id=++seq;const timeout=setTimeout(()=>{pending.delete(id);reject(Error("CDP timeout: "+method));},20000);pending.set(id,{resolve,reject,timeout});ws.send(JSON.stringify({id,method,params}));});}
async function evaluate(expression){const r=await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error("Browser evaluation failed: "+(r.exceptionDetails.exception?.description??""));return r.result.value;}
async function waitFor(fn,label){for(let i=0;i<120;i++){try{if(await fn())return;}catch{}await pause(150);}throw Error("Timed out: "+label);}
function check(name,value,detail){assert.ok(value,name);results.push({name,result:"PASS",...(detail?{detail}:{})});console.log("PASS "+name);}
function wavDataUri(){
 const rate=44100,samples=Math.floor(rate/4),body=Buffer.alloc(samples,128);
 const h=Buffer.alloc(44);h.write("RIFF",0);h.writeUInt32LE(36+body.length,4);h.write("WAVE",8);
 h.write("fmt ",12);h.writeUInt32LE(16,16);h.writeUInt16LE(1,20);h.writeUInt16LE(1,22);
 h.writeUInt32LE(rate,24);h.writeUInt32LE(rate,28);h.writeUInt16LE(1,32);h.writeUInt16LE(8,34);
 h.write("data",36);h.writeUInt32LE(body.length,40);
 return "data:audio/wav;base64,"+Buffer.concat([h,body]).toString("base64");
}
try{
 let target;
 await waitFor(async()=>{const r=await fetch("http://127.0.0.1:19359/json/list");target=(await r.json()).find(t=>t.type==="page");return !!target?.webSocketDebuggerUrl;},"Chromium");
 ws=new WebSocket(target.webSocketDebuggerUrl);
 await new Promise((resolve,reject)=>{ws.addEventListener("open",resolve,{once:true});ws.addEventListener("error",reject,{once:true});});
 ws.addEventListener("message",e=>{const msg=JSON.parse(e.data);const p=pending.get(msg.id);if(p){clearTimeout(p.timeout);pending.delete(msg.id);if(msg.error)p.reject(Error(msg.error.message));else p.resolve(msg.result);}});
 await send("Page.enable");await send("Runtime.enable");await send("Network.enable");
 const nav=async path=>{await send("Page.navigate",{url:origin+path});};
 const waitDoc=async probe=>waitFor(()=>evaluate("document.readyState==='complete'&&!!("+probe+")"),"page "+probe);
 const clickNav=href=>evaluate(`[...document.querySelectorAll('.desktop-nav a')].find(a=>a.getAttribute('href')===${JSON.stringify(href)}).click()`);
 if(phase==="outage"){
  await nav("/support/status");
  await waitDoc("document.body.innerText.includes('目前狀態未知')&&!document.body.innerText.includes('無法顯示此頁面')&&!!document.querySelector('.site-header')");
  check("real API outage renders graceful degraded status without crash",true);
  check("degraded state advises refresh and stays honest",await evaluate("document.body.innerText.includes('暫時無法取得有效監測資料，請重新整理。')&&document.body.innerText.includes('未建立監測或證據逾時的服務，不顯示為正常。')"));
 }else if(phase==="recover"){
  await nav("/support/status");
  await waitDoc("document.body.innerText.includes('最近監測快照')&&!document.body.innerText.includes('無法顯示此頁面')");
  check("status page recovers with a fresh snapshot after the API returns",true);
 }else{
  await nav("/");
  await waitDoc("document.querySelector('.site-header')");
  check("home hides global back control",await evaluate("!document.querySelector('.back-control')"));
  await clickNav("/support/status");
  await waitDoc("location.pathname==='/support/status'&&!!document.querySelector('.back-control')");
  check("inner page shows back control after history entry",true);
  await evaluate("document.querySelector('.back-control').click()");
  await waitDoc("location.pathname==='/'&&!document.querySelector('.back-control')");
  check("back control returns to home and hides",true);
  await nav("/definitely-missing-r49");
  await waitDoc("document.querySelector('.state-panel')&&document.body.innerText.includes('查無此頁面')");
  check("404 renders honest not-found panel",true);
  const nfLinks=await evaluate("[...document.querySelectorAll('.state-actions a')].map(a=>a.getAttribute('href'))");
  check("not-found offers home and support destinations",nfLinks.includes("/")&&nfLinks.includes("/support"),{links:nfLinks});
  await nav("/");
  await waitDoc("document.querySelector('.site-header')");
  await send("Network.emulateNetworkConditions",{offline:false,latency:400,downloadThroughput:25600,uploadThroughput:25600});
  await nav("/support/status");
  let sawSkeleton=false;
  for(let i=0;i<40;i++){if(await evaluate("!!document.querySelector('.route-loading[aria-busy=\"true\"]')")){sawSkeleton=true;break;}await pause(100);}
  check("slow network exposes route loading skeleton",sawSkeleton);
  await send("Network.emulateNetworkConditions",{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
  await waitDoc("document.querySelector('.site-header')&&document.readyState==='complete'");
  await evaluate(`(()=>{const a=document.createElement("audio");a.dataset.r49="1";a.loop=true;a.src=${JSON.stringify(wavDataUri())};document.documentElement.appendChild(a);return a.play().then(()=>a.paused===false).catch(()=>false);})()`);
  await waitFor(async()=>await evaluate("(()=>{const a=document.querySelector('audio[data-r49]');return !!a&&!a.paused;})()"),"probe audio playing");
  await clickNav("/preferences/appearance");
  await waitFor(async()=>await evaluate("location.pathname==='/preferences/appearance'"),"appearance route");
  await waitFor(async()=>await evaluate("(()=>{const a=document.querySelector('audio[data-r49]');return !!a&&a.paused;})()"),"audio paused by lifecycle");
  check("client-side navigation pauses playing media",true);
  const nativeOffline=await evaluate("navigator.onLine");
  await send("Network.emulateNetworkConditions",{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  await pause(300);
  const emulatedOnline=await evaluate("navigator.onLine");
  await evaluate("window.dispatchEvent(new Event('offline'))");
  await waitFor(async()=>await evaluate("!!document.querySelector('.offline-note')&&document.querySelector('.offline-note').textContent.includes('目前離線')"),"offline banner");
  check("offline state renders persistent banner",true,{emulatedNavigatorOffline:nativeOffline&&!emulatedOnline});
  await send("Network.emulateNetworkConditions",{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
  await evaluate("window.dispatchEvent(new Event('online'))");
  await waitFor(async()=>await evaluate("document.querySelector('.offline-note')?.textContent.includes('連線已恢復')"),"recovered note");
  await waitFor(async()=>await evaluate("!document.querySelector('.offline-note')"),"recovered note auto-hides");
  check("recovered connection note appears then auto-hides",true);
  await evaluate("document.querySelector('audio[data-r49]')?.remove()");
 }
 await writeFile(`/out/r49-shell-browser-results-${phase}.json`,JSON.stringify({phase,scope:"disposable web container; real outage and network emulation; no production data",results},null,2)+"\n");
}catch(e){
 results.push({name:"browser run",result:"FAIL",message:String(e.stack??e.message).slice(0,1200)});
 await writeFile(`/out/r49-shell-browser-results-${phase}.json`,JSON.stringify({phase,results},null,2)+"\n").catch(()=>{});
 console.error(String(e));process.exitCode=1;
}finally{if(ws)ws.close();chrome.kill("SIGTERM");await new Promise(r=>{if(chrome.exitCode!==null||chrome.signalCode!==null)r();else{chrome.once("exit",r);setTimeout(r,2000).unref();}});await rm(profile,{recursive:true,force:true});}
