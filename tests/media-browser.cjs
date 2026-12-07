const {chromium}=require('/deps/playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const catalog=JSON.parse(fs.readFileSync('/evidence/media-validation-catalog.json','utf8'));
(async()=>{
 const browser=await chromium.launch({headless:true,args:['--no-sandbox','--mute-audio']});
 const results=[],errors=[],base='http://127.0.0.1:3281';
 const pass=(test,extra={})=>results.push({test,result:'PASS',...extra});
 try{
  const c=await browser.newContext({viewport:{width:1440,height:900},locale:'zh-TW'}),p=await c.newPage();
  p.on('pageerror',e=>errors.push(e.message.slice(0,250)));
  await p.goto(base+'/media',{waitUntil:'networkidle'});
  assert.equal(await p.locator('.media-row').count(),4);assert.equal(await p.locator('.wave-bars>span').count(),192);assert.equal(await p.locator('audio').count(),1);
  pass('actual PCM catalog, four rows and one shared audio element');
  await p.evaluate(()=>{
   const a=document.querySelector('audio');window.__mediaEvents=[];
   for(const type of ['loadedmetadata','playing','ended','pause','error'])a.addEventListener(type,()=>window.__mediaEvents.push({type,src:a.getAttribute('src'),duration:a.duration,rate:a.playbackRate}));
  });
  const dialect={Jianhe:'建和',Nanwang:'南王',Xiqun:'西群',Zhiben:'知本'};
  await p.getByRole('combobox',{name:'播放速度',exact:true}).selectOption('0.75');
  for(const item of catalog.items){
   const src='/api/validation/media/'+item.id;
   await p.getByRole('button',{name:'播放'+dialect[item.dialect]+'語音',exact:true}).click();
   await p.waitForFunction(s=>window.__mediaEvents.some(e=>e.type==='ended'&&e.src===s),src,{timeout:12000});
   const e=await p.evaluate(s=>window.__mediaEvents.filter(e=>e.src===s),src);
   assert.ok(e.some(x=>x.type==='playing'&&x.rate===0.75),JSON.stringify(e));
   const meta=e.find(x=>x.type==='loadedmetadata');assert.ok(meta&&Math.abs(meta.duration*1000-item.durationMs)<30,JSON.stringify(meta));
   assert.equal(e.filter(x=>x.type==='error').length,0);
   pass('real browser decode and complete playback',{dialect:item.dialect,expectedDurationMs:item.durationMs,observedDurationMs:Math.round(meta.duration*1000),rate:.75});
  }
  for(const width of [320,390,768,1440])for(const theme of ['light','dark']){
   await p.setViewportSize({width,height:900});
   await p.getByRole('combobox',{name:'外觀設定',exact:true}).selectOption(theme);
   await p.waitForFunction(t=>document.documentElement.dataset.theme===t,theme);
   const d=await p.evaluate(()=>({viewport:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
   assert.ok(d.scroll<=d.viewport+1,JSON.stringify(d));pass('media layout',{width,theme});
  }
  await p.getByRole('combobox',{name:'播放速度',exact:true}).selectOption('1.5');
  assert.equal(await p.locator('audio').evaluate(a=>a.playbackRate),1.5);
  pass('speed control reaches HTMLAudioElement');
  await p.goto(base+'/',{waitUntil:'networkidle'});await p.locator('a[data-route="web-media"]').click();
  await p.waitForURL(base+'/media');await p.getByRole('heading',{name:'影音典藏',exact:true}).waitFor();
  pass('real homepage entry routes to media');
  assert.deepEqual(errors,[]);pass('browser runtime errors',{errors:0});
 }catch(e){results.push({test:'browser run',result:'FAIL',message:String(e.message).slice(0,600)});}
 finally{await browser.close();fs.writeFileSync('/evidence/browser-results.json',JSON.stringify(results,null,2)+'\n');console.log(JSON.stringify(results));if(results.some(x=>x.result==='FAIL'))process.exitCode=1;}
})().catch(e=>{console.error(String(e.message));process.exit(1)});