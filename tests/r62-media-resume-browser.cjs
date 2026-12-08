// R62: actual browser playback against a loopback-only generated PCM fixture.
// Synthetic fixture is for resume/transport UI regression only; never published or counted as real cultural data.
const {chromium}=require("playwright");
const {spawn}=require("node:child_process");
const http=require("node:http");
const path=require("node:path");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const crypto=require("node:crypto");
const root=path.resolve(__dirname,"..");
const stage=process.env.PINU_TEST_OUTPUT;
if(!stage)throw Error("PINU_TEST_OUTPUT is required");
const start=async server=>{await new Promise((r,j)=>{server.once("error",j);server.listen(0,"127.0.0.1",r)});return server.address().port};
function wav(hz){
 const rate=8000,n=rate*8,b=Buffer.alloc(44+n*2);
 b.write("RIFF",0);b.writeUInt32LE(b.length-8,4);b.write("WAVEfmt ",8);b.writeUInt32LE(16,16);
 b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);
 b.write("data",36);b.writeUInt32LE(n*2,40);
 for(let i=0;i<n;i++)b.writeInt16LE(Math.round(Math.sin(2*Math.PI*hz*i/rate)*100),44+i*2);
 return b;
}
const assets=[["a".repeat(64),"Jianhe",wav(220)],["b".repeat(64),"Nanwang",wav(330)]];
const catalog={schemaVersion:"1.0.0",generation:"rebuild-20261206-1820",scope:"validation",verifiedAt:new Date().toISOString(),source:{releaseId:"fb-r62-synthetic-test-only",commit:"0".repeat(40),licenseBlob:"0".repeat(40),licenseSha256:"0".repeat(64)},items:assets.map(([id,dialect,buf])=>({id,dialect,mime:"audio/wav",bytes:buf.length,sha256:crypto.createHash("sha256").update(buf).digest("hex"),durationMs:8000,waveform:Array(48).fill(.25),rightsState:"source-review-required"}))};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const results=[];
function pass(name){results.push(name);console.log("PASS",name)}
let srv,web,browser,log;
async function run(){
 srv=http.createServer((q,r)=>{if(q.url==="/api/v1/media/validation"){r.writeHead(200,{"content-type":"application/json"});r.end(JSON.stringify(catalog))}else{r.writeHead(404);r.end()}});
 const port=await start(srv);
 const reserve=http.createServer();const webPort=await start(reserve);await new Promise(r=>reserve.close(r));
 const origin="http://127.0.0.1:"+webPort;
 log=fs.openSync(path.join(stage,"fixture-web.log"),"w");
 web=spawn(process.execPath,[path.join(root,"node_modules/next/dist/bin/next"),"start","-H","127.0.0.1","-p",String(webPort)],{cwd:path.join(root,"apps/web"),env:{...process.env,NEXT_TELEMETRY_DISABLED:"1",STATUS_API_ORIGIN:"http://127.0.0.1:"+port,MEDIA_VALIDATION_GENERATION:"rebuild-20261206-1820"},stdio:["ignore",log,log]});
 let ready=false;for(let i=0;i<80;i++){if(web.exitCode!==null)throw Error("fixture web exited");try{if((await fetch(origin+"/media",{signal:AbortSignal.timeout(2000)})).status===200){ready=true;break}}catch{}await pause(250)}assert.ok(ready,"loopback web ready");
 browser=await chromium.launch({headless:true,args:["--no-sandbox","--mute-audio"]});
 const makePage=async touch=>{
  const c=await browser.newContext({viewport:touch?{width:390,height:844}:{width:1280,height:900},hasTouch:touch,isMobile:touch,locale:"zh-TW"});
  const p=await c.newPage();
  const errors=[];p.on("pageerror",e=>errors.push(e.message));
  await p.addInitScript(()=>{window.r62Seeks=[];document.addEventListener("seeked",e=>{if(e.target instanceof HTMLAudioElement)window.r62Seeks.push({src:e.target.currentSrc,t:e.target.currentTime})},true)});
  await p.route("**/api/validation/media/**",async r=>{
   const id=new URL(r.request().url()).pathname.split("/").pop();const item=assets.find(x=>x[0]===id);if(!item)return r.fulfill({status:404,body:""});
   const buf=item[2],range=r.request().headers().range;
   if(range){const m=/^bytes=(\d+)-(\d*)$/.exec(range);if(!m)return r.fulfill({status:416,headers:{"content-range":"bytes */"+buf.length},body:""});
    const a=Number(m[1]),b=m[2]?Math.min(Number(m[2]),buf.length-1):buf.length-1;
    if(a>b||a>=buf.length)return r.fulfill({status:416,headers:{"content-range":"bytes */"+buf.length},body:""});
    return r.fulfill({status:206,contentType:"audio/wav",headers:{"accept-ranges":"bytes","content-range":'bytes '+a+'-'+b+'/'+buf.length,"content-length":String(b-a+1)},body:buf.subarray(a,b+1)});
   }
   return r.fulfill({status:200,contentType:"audio/wav",headers:{"accept-ranges":"bytes","content-length":String(buf.length)},body:buf});
  });
  await p.goto(origin+"/media",{waitUntil:"networkidle"});await p.locator(".media-row").nth(1).waitFor();
  assert.equal(await p.locator(".media-row").count(),2);
  return {p,c,errors};
 };
 const {p,c,errors}=await makePage(false);
 const rows=p.locator(".media-row");const wave=i=>rows.nth(i).locator(".waveform");
 const waitPlaying=async (id,min=0)=>p.waitForFunction(({id,min})=>{const a=document.querySelector("audio");return a&&!a.paused&&a.currentSrc.endsWith(id)&&a.currentTime>=min},{id,min},{timeout:12000});
 const snapshot=()=>p.evaluate(()=>document.querySelector("audio").currentTime);
 const seekAfter=async(id,offset)=>{
  const s=await p.evaluate(()=>window.r62Seeks.length);
  await wave(id===assets[0][0]?0:1).click();
  await p.waitForFunction(({id,s,offset})=>window.r62Seeks.slice(s).some(e=>e.src.endsWith(id)&&Math.abs(e.t-offset)<.85),{id,s,offset},{timeout:10000});
 };
 await wave(0).click();await waitPlaying(assets[0][0],1.25);const savedA=await snapshot();
 await wave(1).click();await waitPlaying(assets[1][0],1.35);const savedB=await snapshot();pass("distinct sources play and advance");
 await seekAfter(assets[0][0],savedA);await waitPlaying(assets[0][0]);pass("direct row switch restores first source seconds");
 await seekAfter(assets[1][0],savedB);await waitPlaying(assets[1][0]);pass("direct row switch restores second source independently");
 await wave(1).click();await p.waitForFunction(()=>document.querySelector("audio").paused);const stopped=await snapshot();
 await wave(1).click();await waitPlaying(assets[1][0]);assert.ok(Math.abs(await snapshot()-stopped)<1);pass("pause and resume retains position");
 await p.getByRole("button",{name:"上一首"}).click();await waitPlaying(assets[0][0]);pass("previous changes source");
 assert.equal(errors.length,0);await c.close();
 const mobile=await makePage(true);await mobile.p.locator(".media-row").nth(0).locator(".waveform").tap();
 await mobile.p.waitForFunction(()=>{const a=document.querySelector("audio");return a&&!a.paused&&a.currentTime>.3});
 await mobile.p.locator(".media-row").nth(0).locator(".waveform").tap();await mobile.p.waitForFunction(()=>document.querySelector("audio").paused);
 assert.equal(mobile.errors.length,0);pass("touch viewport waveform tap plays and pauses");await mobile.c.close();
 fs.writeFileSync(path.join(stage,"resume-browser.json"),JSON.stringify({fixture:"synthetic generated PCM, loopback only",passed:results,pass:results.length,fail:0},null,2));
}
run().catch(e=>{console.error("FAIL",e.message);process.exitCode=1}).finally(async()=>{if(browser)await browser.close();if(web&&web.exitCode===null){web.kill("SIGTERM");await new Promise(r=>{web.once("exit",r);setTimeout(r,2000).unref()})}if(srv)await new Promise(r=>srv.close(r));if(log!==undefined)fs.closeSync(log)});
