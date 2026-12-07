import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

// Disposable browser container shares only the isolated Web container's network.
const origin="http://127.0.0.1:3281";
const chromePath=process.env.R35_CHROME_BIN??"/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell";
const phase=process.argv[2];
assert.ok(["before","after"].includes(phase),"explicit fixture phase required");
const profile=await mkdtemp(join(tmpdir(),"pinu-search-r35-"));
const chrome=spawn(chromePath,["--no-sandbox","--disable-dev-shm-usage","--disable-background-networking","--disable-gpu","--remote-debugging-port=19358","--user-data-dir="+profile,"about:blank"],{stdio:"ignore"});
let ws,seq=0;const pending=new Map();
const pause=ms=>new Promise(r=>setTimeout(r,ms));
function send(method,params={}){return new Promise((resolve,reject)=>{const id=++seq;const timeout=setTimeout(()=>{pending.delete(id);reject(Error("CDP timeout: "+method));},15000);pending.set(id,{resolve,reject,timeout});ws.send(JSON.stringify({id,method,params}));});}
async function evaluate(expression){const r=await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error("Browser evaluation failed");return r.result.value;}
async function waitFor(fn,label){for(let i=0;i<100;i++){try{if(await fn())return;}catch{}await pause(150);}throw Error("Timed out: "+label);}
async function page(q,dialect="all",kind="all"){
 const path="/search?"+new URLSearchParams({q,dialect,kind}).toString();
 await send("Page.navigate",{url:origin+path});
 await waitFor(()=>evaluate("document.readyState==='complete' && !!document.querySelector('main.search-page') && location.search==="+JSON.stringify(path.slice(7))),"search page");
 return await evaluate(`({body:document.querySelector('main').innerText, results:[...document.querySelectorAll('.search-result-row')].map(r=>({title:r.querySelector('h2').textContent,marks:[...r.querySelectorAll('h2 mark')].map(m=>m.textContent),href:r.querySelector('h2 a').getAttribute('href'),label:r.querySelector('.eyebrow').textContent})),dialect:document.querySelector('select[name=dialect]').value})`);
}
function check(name,value){assert.ok(value,name);console.log("PASS "+name);}
try{
 let target;
 await waitFor(async()=>{const r=await fetch("http://127.0.0.1:19358/json/list");target=(await r.json()).find(t=>t.type==="page");return !!target?.webSocketDebuggerUrl;},"Chromium");
 ws=new WebSocket(target.webSocketDebuggerUrl);
 await new Promise((resolve,reject)=>{ws.addEventListener("open",resolve,{once:true});ws.addEventListener("error",reject,{once:true});});
 ws.addEventListener("message",e=>{const msg=JSON.parse(e.data),p=pending.get(msg.id);if(!p)return;clearTimeout(p.timeout);pending.delete(msg.id);if(msg.error)p.reject(Error(msg.error.message));else p.resolve(msg.result);});
 await send("Page.enable");await send("Runtime.enable");
 if(phase==="before"){
  for(const [idx,dialect,label] of [["1","Nanwang","南王"],["2","Zhiben","知本"],["3","Jianhe","建和"],["4","Xiqun","西群"]]){
   const r=await page("é-fixture",dialect,"language"),x=r.results[0];
   check("original spelling and visible grapheme mark "+dialect,r.results.length===1&&x.title==="e\u0301-fixture-"+idx&&x.marks.join("")==="e\u0301-fixture"&&x.href==="/learn/dictionary/"+String(Number(idx)+4).repeat(64)&&x.label.includes(label)&&r.dialect===dialect);
  }
  const multi=await page("隔離語詞 english","all","language");
  check("Chinese and English intersection across four dialects",multi.results.length===4);
  const alias=await page("approved-fixture","Nanwang","language");
  check("reviewed alias opens canonical dictionary result",alias.results.length===1&&alias.results[0].href.endsWith("5".repeat(64)));
  const privateAlias=await page("private-alias");
  check("private alias cannot appear in public browser",privateAlias.results.length===0&&privateAlias.body.includes("找不到符合條件的內容"));
  const pending=await page("隔離禁止");
  check("pending source cannot appear in public browser",pending.results.length===0&&pending.body.includes("找不到符合條件的內容"));
 }else{
  const alias=await page("approved-fixture");
  check("revoked alias no longer appears",alias.results.length===0&&alias.body.includes("找不到符合條件的內容"));
  const withdrawn=await page("隔離語詞","Nanwang","language");
  check("withdrawn source removed immediately",withdrawn.results.length===0&&withdrawn.body.includes("找不到符合條件的內容"));
  const retained=await page("隔離語詞","all","language");
  check("other dialects still accessible after revocation",retained.results.length===3);
 }
}finally{if(ws)ws.close();chrome.kill("SIGTERM");await new Promise(r=>{if(chrome.exitCode!==null||chrome.signalCode!==null)r();else{chrome.once("exit",r);setTimeout(r,2000).unref();}});await rm(profile,{recursive:true,force:true});}
