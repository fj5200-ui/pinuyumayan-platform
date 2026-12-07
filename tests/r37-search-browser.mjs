import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

// Disposable browser container shares only the isolated Web container's network.
const origin="http://127.0.0.1:3281";
const chromePath=process.env.R37_CHROME_BIN??"/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell";
const phase=process.argv[2];
assert.ok(["before","after"].includes(phase),"explicit fixture phase required");
const profile=await mkdtemp(join(tmpdir(),"pinu-search-r37-"));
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
 const api="http://r37-api:4281/api/v1";
 async function json(origin,path,status=200){
  const r=await fetch(origin+path,{cache:"no-store"});assert.equal(r.status,status,path);assert.equal(r.headers.get("cache-control"),"no-store",path);
  return await r.json();
 }
 const all=await json(api,"/search/public"),bff=await json(origin,"/api/search");
 check("API and BFF have identical current totals and facets",all.total===bff.total&&JSON.stringify(all.facets)===JSON.stringify(bff.facets));
 const pub=await page("");
 check("browser renders the same count as live API",pub.results.length===all.total);
 const guide=all.items.find(x=>x.routeKey==="r37-knowledge-guide"),faq=all.items.find(x=>x.routeKey==="r37-knowledge-faq");
 assert.ok(faq);
 if(phase==="before"){
  check("six source kinds and eight eligible results",all.total===8&&all.facets.length===6&&all.facets.every(x=>x.count>0));
  for(const [kind,count] of [["culture",1],["places",1],["language",2],["events",1],["news",1],["knowledge",2]]){
   const r=await page("","all",kind);check("browser filter "+kind,r.results.length===count);
  }
  const privateResults=await page("禁止索引");check("draft scheduled private and pending sources excluded",privateResults.results.length===0);
  assert.ok(guide);
  const outgoing=await json(api,"/search/related/knowledge/"+faq.id),incoming=await json(api,"/search/related/knowledge/"+guide.id);
  check("global published knowledge links in both directions",outgoing.items.length===1&&outgoing.items[0].item.id===guide.id&&incoming.items.length===1&&incoming.items[0].item.id===faq.id);
  const dedicated=await json(api,"/knowledge/r37-knowledge-guide/related");
  check("reverse editorial relationship across different categories and functions",dedicated.items.length===1&&dedicated.items[0].id===faq.id);
  await send("Page.navigate",{url:origin+"/support/help/r37-knowledge-guide"});
  await waitFor(()=>evaluate("document.readyState==='complete' && location.pathname==='/support/help/r37-knowledge-guide' && !!document.querySelector('main.knowledge-page')"),"knowledge detail");
  check("real knowledge page displays reverse relationship",await evaluate("[...document.querySelectorAll('.knowledge-related a')].some(a=>a.getAttribute('href')==='/support/help/r37-knowledge-faq')"));
 }else{
  check("revocation removes five entries across source types",all.total===3&&!guide&&all.facets.find(x=>x.kind==="culture").count===0&&all.facets.find(x=>x.kind==="places").count===0&&all.facets.find(x=>x.kind==="events").count===0);
  const related=await json(api,"/search/related/knowledge/"+faq.id);
  check("withdrawn related target absent from global endpoint",related.items.length===0);
  const knowledge=await page("","all","knowledge");
  check("browser retains only still published knowledge",knowledge.results.length===1&&knowledge.results[0].href.endsWith("/r37-knowledge-faq"));
  const dedicated=await json(api,"/knowledge/r37-knowledge-faq/related");
  check("withdrawn related target absent from knowledge endpoint",dedicated.items.length===0);
  await json(api,"/knowledge/r37-knowledge-guide/related",404);
  check("withdrawn source endpoint returns 404",true);
 }
}finally{if(ws)ws.close();chrome.kill("SIGTERM");await new Promise(r=>{if(chrome.exitCode!==null||chrome.signalCode!==null)r();else{chrome.once("exit",r);setTimeout(r,2000).unref();}});await rm(profile,{recursive:true,force:true});}
