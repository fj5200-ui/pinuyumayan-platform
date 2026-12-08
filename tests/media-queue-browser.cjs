// eng-03-03 真實頁面瀏覽器 E2E：佇列控制、波紋播放、下一首切換、模式切換、游標同步。
// 需求環境：MQB_BASE 指向已啟動之 web 伺服器（需 MEDIA_VALIDATION_GENERATION 與
// STATUS_API_ORIGIN 指向提供 /api/v1/media/validation 的 status API）。
// 執行：PLAYWRIGHT_BROWSERS_PATH=/ms-playwright node tests/media-queue-browser.cjs
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const base=process.env.MQB_BASE||'http://127.0.0.1:3399';
const results=[],errors=[];
const pass=(test,extra={})=>{results.push({test,result:'PASS',...extra});console.log('PASS',test);};
const fail=(test,err)=>{results.push({test,result:'FAIL',error:String(err).slice(0,300)});console.log('FAIL',test,err);};
(async()=>{
 let browser;
 try{
  browser=await chromium.launch({headless:true,args:['--no-sandbox','--mute-audio','--autoplay-policy=no-user-gesture-required']});
  const ctx=await browser.newContext({viewport:{width:1440,height:900},locale:'zh-TW'});
  const p=await ctx.newPage();
  p.on('pageerror',e=>errors.push(e.message.slice(0,250)));

  await p.goto(base+'/media',{waitUntil:'networkidle',timeout:30000});
  const rows=p.locator('.media-row');
  const n=await rows.count();
  if(n>0)pass('media page renders catalog rows',{rows:n});
  else fail('media page renders catalog rows','no .media-row found');

  const queueGroup=p.locator('[role="group"][aria-label="播放佇列控制"]');
  if(await queueGroup.count()===1)pass('queue control group present');
  else fail('queue control group present','missing');

  const position=queueGroup.locator('.media-queue-position');
  const pos0=(await position.textContent()||'').trim();
  // 佇列載入目錄後游標初始化於第一項（enqueue 設計行為），顯示 第 1 / N 首。
  if(/^第 1 \/ \d+ 首$/.test(pos0)||/^佇列 \d+ 首$/.test(pos0))pass('initial queue position text',{text:pos0});
  else fail('initial queue position text','got: '+pos0);

  // 點擊第一列波紋 → 播放狀態
  const firstWave=rows.nth(0).locator('.waveform');
  await firstWave.click();
  await p.waitForFunction(()=>document.querySelectorAll('.wave-text')[0]?.textContent==='點擊暫停',null,{timeout:15000})
   .then(()=>pass('first row waveform starts playback'))
   .catch(e=>fail('first row waveform starts playback',e.message));

  // 游標同步：第一列點擊後佇列位置顯示 第 1 / N 首
  const pos1=(await position.textContent()||'').trim();
  if(pos1.startsWith('第 1 /'))pass('row click syncs queue cursor',{text:pos1});
  else fail('row click syncs queue cursor','got: '+pos1);

  // 下一首 → 第二列播放、第一列停止
  await queueGroup.getByRole('button',{name:'下一首'}).click();
  await p.waitForFunction(()=>document.querySelectorAll('.wave-text')[1]?.textContent==='點擊暫停',null,{timeout:15000})
   .then(()=>pass('next button advances to second row'))
   .catch(e=>fail('next button advances to second row',e.message));
  const row1Text=await p.locator('.wave-text').nth(0).textContent();
  if(row1Text==='點擊波紋播放')pass('first row returns to idle label');
  else fail('first row returns to idle label','got: '+row1Text);

  const pos2=(await position.textContent()||'').trim();
  if(pos2.startsWith('第 2 /'))pass('position updates after next',{text:pos2});
  else fail('position updates after next','got: '+pos2);

  // 模式切換
  const modeSelect=queueGroup.locator('select[aria-label="播放佇列模式"]');
  await modeSelect.selectOption({label:'單曲循環'});
  const v=await modeSelect.inputValue();
  if(v==='loop-one')pass('queue mode switch to loop-one');
  else fail('queue mode switch to loop-one','value: '+v);
  await modeSelect.selectOption({label:'全部循環'});
  if((await modeSelect.inputValue())==='loop-all')pass('queue mode switch to loop-all');
  else fail('queue mode switch to loop-all','unexpected');

  // 暫停第二列
  await rows.nth(1).locator('.waveform').click();
  await p.waitForFunction(()=>document.querySelectorAll('.wave-text')[1]?.textContent==='點擊波紋播放',null,{timeout:15000})
   .then(()=>pass('second row pauses on second click'))
   .catch(e=>fail('second row pauses on second click',e.message));

  // 真實樣本為 0.2–0.4 秒短音檔（catalog durationMs 235–312）：切回循序後自第二列起播，
  // 每段 ended 自動前進，應走完佇列停在末項（循序模式不循環）。
  await modeSelect.selectOption({label:'循序播放'});
  await rows.nth(1).locator('.waveform').click();
  await p.waitForFunction(()=>{const el=document.querySelector('.media-queue-position');return el&&el.textContent.trim()==='第 4 / 4 首';},null,{timeout:8000})
   .then(()=>pass('auto-advance walks to last item and stops (sequential)'))
   .catch(e=>fail('auto-advance walks to last item and stops (sequential)',e.message));

  // 單曲循環：播放第一列後 1.5 秒，位置必須仍在第 1 首（短樣本反覆重播）且第二列未啟動。
  await modeSelect.selectOption({label:'單曲循環'});
  await rows.nth(0).locator('.waveform').click();
  await p.waitForFunction(()=>document.querySelectorAll('.wave-text')[0]?.textContent==='點擊暫停',null,{timeout:15000})
   .then(()=>pass('loop-one: first row plays'))
   .catch(e=>fail('loop-one: first row plays',e.message));
  await p.waitForTimeout(1500);
  const loopPos=(await position.textContent()||'').trim();
  const row2Active=await p.evaluate(()=>document.querySelectorAll('.wave-text')[1]?.textContent==='點擊暫停');
  if(loopPos==='第 1 / 4 首'&&!row2Active)pass('loop-one: repeats first row without advancing',{position:loopPos});
  else fail('loop-one: repeats first row without advancing','position='+loopPos+' row2Active='+row2Active);

  // 上一首（在單曲循環下避免自動前進競態）：播放第二列後按上一首，應跳回第一列。
  await rows.nth(1).locator('.waveform').click();
  await p.waitForTimeout(400);
  await queueGroup.getByRole('button',{name:'上一首'}).click();
  await p.waitForFunction(()=>{const el=document.querySelector('.media-queue-position');return el&&el.textContent.trim()==='第 1 / 4 首';},null,{timeout:8000})
   .then(()=>pass('previous jumps back to first row'))
   .catch(e=>fail('previous jumps back to first row',e.message));
  await modeSelect.selectOption({label:'循序播放'});

 }catch(e){
  fail('suite',e.message);
 }finally{
  if(browser)await browser.close().catch(()=>{});
 }
 const out={generatedAt:new Date().toISOString(),base,results,pageErrors:errors,
  summary:{pass:results.filter(r=>r.result==='PASS').length,fail:results.filter(r=>r.result==='FAIL').length}};
 const outPath=process.env.MQB_OUT||'/tmp/media-queue-browser.json';
 fs.writeFileSync(outPath,JSON.stringify(out,null,2));
 console.log('WROTE',outPath,JSON.stringify(out.summary));
 process.exit(out.summary.fail>0?1:0);
})();
