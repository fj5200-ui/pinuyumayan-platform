const fs=require("node:fs");
const path=require("node:path");
const assert=require("node:assert/strict");
const ts=require("typescript");
const {chromium}=require("playwright");
const root=path.resolve(__dirname,"..");
const source=fs.readFileSync(process.env.PINU_VIDEO_SOURCE||path.join(root,"apps/web/components/media-video-player.tsx"),"utf8");
const react=path.dirname(require.resolve("react/package.json")),dom=path.dirname(require.resolve("react-dom/package.json")),scheduler=path.dirname(require.resolve("scheduler/package.json"));
const css=fs.readFileSync(path.join(root,"apps/web/app/media-shared.css"),"utf8");
const mod={
 "react":fs.readFileSync(path.join(react,"cjs/react.production.js"),"utf8"),
 "react/jsx-runtime":fs.readFileSync(path.join(react,"cjs/react-jsx-runtime.production.js"),"utf8"),
 "react-dom":fs.readFileSync(path.join(dom,"cjs/react-dom.production.js"),"utf8"),
 "react-dom/client":fs.readFileSync(path.join(dom,"cjs/react-dom-client.production.js"),"utf8"),
 "scheduler":fs.readFileSync(path.join(scheduler,"cjs/scheduler.production.js"),"utf8"),
 "../../../packages/platform-contract/media.ts":ts.transpileModule(fs.readFileSync(path.join(root,"packages/platform-contract/media.ts"),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
 "./status.ts":ts.transpileModule(fs.readFileSync(path.join(root,"packages/platform-contract/status.ts"),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
 "video":ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,
};
const bundle='(function(){const process={env:{NODE_ENV:"production"}};const modules={'+Object.entries(mod).map(([name,code])=>JSON.stringify(name)+':function(require,module,exports){\n'+code+'\n}').join(',')+'};const cache={};function require(name){if(cache[name])return cache[name].exports;if(!modules[name])throw Error("Unexpected module "+name);const m={exports:{}};cache[name]=m;modules[name](require,m,m.exports);return m.exports;}'+
`const React=require("react");const {createRoot}=require("react-dom/client");const {VideoPlayer}=require("video");const h=React.createElement;
function Harness(){const [which,setWhich]=React.useState(0);return h("main",null,h("button",{id:"switch",onClick:()=>setWhich(x=>1-x)},"switch"),h(VideoPlayer,{source:{url:which?"/valid.webm":"/retry.webm",mime:"video/webm",sha256:(which?"b":"a").repeat(64)},meta:{title:which?"second":"first",durationHintMs:1600}}));}
createRoot(document.getElementById("root")).render(h(Harness));})()`;
(async()=>{
 const b=await chromium.launch({headless:true,args:["--no-sandbox","--mute-audio"]});
 const gen=await b.newPage();await gen.setContent("<canvas width='64' height='64'></canvas>");
 const bytes=Buffer.from(await gen.evaluate(async()=>{
  const c=document.querySelector("canvas"),x=c.getContext("2d");x.fillStyle="red";x.fillRect(0,0,64,64);
  const stream=c.captureStream(20),r=new MediaRecorder(stream,{mimeType:"video/webm"}),chunks=[];
  r.ondataavailable=e=>chunks.push(e.data);const done=new Promise(resolve=>r.onstop=resolve);
  r.start();const start=performance.now();while(performance.now()-start<1600){x.fillStyle=Math.random()>.5?"red":"blue";x.fillRect(0,0,64,64);await new Promise(q=>setTimeout(q,50));}r.stop();await done;stream.getTracks().forEach(t=>t.stop());return Array.from(new Uint8Array(await new Blob(chunks,{type:"video/webm"}).arrayBuffer()));
 }));await gen.close();
 const results=[];
 const cases=[
  ["retry reloads actual failed source",async(p,state)=>{await p.getByRole("button",{name:"重試載入"}).waitFor();state.fail=false;await p.getByRole("button",{name:"重試載入"}).click();await p.waitForFunction(()=>document.querySelector("video").readyState>=1);assert.equal(await p.locator(".media-video-status").textContent(),"");}],
  ["changing source clears failed status",async(p,state)=>{await p.getByRole("button",{name:"重試載入"}).waitFor();await p.locator("#switch").click();await p.waitForFunction(()=>document.querySelector("video").readyState>=1);assert.equal(await p.locator(".media-video-status").textContent(),"");await p.getByRole("button",{name:"播放",exact:true}).waitFor();}],
  ["real playback end clears resume and playing flag",async(p,state)=>{state.fail=false;await p.locator("#switch").click();await p.waitForFunction(()=>document.querySelector("video").readyState>=1);await p.getByRole("button",{name:"播放",exact:true}).click();await p.waitForFunction(()=>!document.querySelector("video").paused);await p.waitForFunction(()=>document.querySelector("video").ended,{},{timeout:8000});await p.getByRole("button",{name:"播放",exact:true}).waitFor();assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem("pinu-video-position-v1")||"{}")["b".repeat(64)]),0);}]
 ,["touch playback hides controls and touching video reveals them",async(p,state)=>{state.fail=false;await p.locator("#switch").click();await p.waitForFunction(()=>document.querySelector("video").readyState>=1);await p.evaluate(()=>{document.activeElement?.blur();return document.querySelector("video").play()});await p.waitForFunction(()=>document.querySelector(".media-video").dataset.playing==="true");await p.waitForFunction(()=>getComputedStyle(document.querySelector(".media-video-bar")).opacity==="0");await p.locator("video").tap();await p.waitForFunction(()=>getComputedStyle(document.querySelector(".media-video-bar")).opacity==="1");}]
 ];
 try{for(const [name,run] of cases){const ctx=await b.newContext(name.startsWith("touch")?{hasTouch:true,isMobile:true,viewport:{width:390,height:844},reducedMotion:"reduce"}:{});const p=await ctx.newPage();p.setDefaultTimeout(5000);const errors=[],state={fail:true};p.on("pageerror",e=>errors.push(e.message));
 await p.route("https://r70.invalid/**",async route=>{const u=new URL(route.request().url());if(u.pathname==="/")return route.fulfill({contentType:"text/html",body:"<div id='root'></div>"});if(u.pathname==="/retry.webm"&&state.fail)return route.fulfill({status:404,body:"missing"});return route.fulfill({contentType:"video/webm",body:bytes});});
 try{await p.goto("https://r70.invalid/");await p.addStyleTag({content:css});await p.addScriptTag({content:bundle});await p.locator("#switch").waitFor();await run(p,state);assert.deepEqual(errors,[]);results.push({name,status:"PASS"})}catch(e){results.push({name,status:"FAIL",message:String(e.message).slice(0,400),errors})}finally{await ctx.close();}}}
 finally{await b.close();console.log(JSON.stringify({syntheticVideoBytes:bytes.length,results},null,2));if(results.some(x=>x.status!=="PASS"))process.exitCode=1;}
})().catch(e=>{console.error(e);process.exit(1)});
