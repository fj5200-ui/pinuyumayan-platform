const {chromium}=require('/deps/playwright');
const axe=require('/deps/axe-core');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 const results=[];
 try{
  const context=await browser.newContext({viewport:{width:1440,height:900},colorScheme:'light',locale:'zh-TW'});
  const page=await context.newPage();
  const errors=[]; page.on('pageerror',e=>errors.push(e.message));
  const base='http://127.0.0.1:3281';
  const response=await page.goto(base+'/support/status',{waitUntil:'networkidle'});
  assert.equal(response.status(),200);
  await page.locator('.service-row').first().waitFor();
  assert.equal(await page.locator('.service-row').count(),10);
  assert.equal(await page.locator('.service-state.operational').count(),1);
  assert.equal(await page.locator('.service-state.unknown').count(),9);
  results.push({test:'SSR and live service state',result:'PASS',observed:10,operational:1,unknown:9});
  for(const width of [320,390,768,1440]){
   for(const theme of ['light','dark']){
    await page.setViewportSize({width,height:900});
    await page.getByLabel('外觀設定').selectOption(theme);
    await page.waitForFunction(v=>document.documentElement.dataset.theme===v,theme);
    const dimensions=await page.evaluate(()=>({viewport:document.documentElement.clientWidth,body:document.documentElement.scrollWidth,rows:[...document.querySelectorAll('.service-row')].every(e=>e.getBoundingClientRect().right<=innerWidth+1)}));
    assert.ok(dimensions.body<=dimensions.viewport+1&&dimensions.rows,JSON.stringify({width,theme,dimensions}));
    await page.screenshot({path:'/evidence/status-'+width+'-'+theme+'.png',fullPage:true,animations:'disabled'});
    results.push({test:'responsive layout',width,theme,result:'PASS',...dimensions});
   }
  }
  await page.reload({waitUntil:'networkidle'});
  assert.equal(await page.getByLabel('外觀設定').inputValue(),'dark');
  await page.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
  results.push({test:'theme persistence',result:'PASS'});
  const responsePromise=page.waitForResponse(r=>r.url().endsWith('/api/v1/service-status')&&r.request().method()==='GET');
  await page.getByRole('button',{name:'重新整理'}).click();
  const res=await responsePromise;
  assert.equal(res.status(),200);
  const snapshot=await res.json();
  assert.equal(snapshot.generation,'rebuild-20261206-1820');
  assert.equal(snapshot.services.length,10);
  assert.ok(res.headers()['x-request-id']);
  await page.getByRole('button',{name:'重新整理'}).waitFor();
  results.push({test:'refresh real BFF',result:'PASS',requestIdPresent:true});
  for(const theme of ['light','dark']){
   await page.getByLabel('外觀設定').selectOption(theme);
   await page.waitForFunction(v=>document.documentElement.dataset.theme===v,theme);
   await page.evaluate(source=>{if(!window.axe)eval(source)},axe.source);
   const a=await page.evaluate(()=>window.axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}}));
   results.push({test:'axe automated WCAG scan',theme,result:a.violations.length?'FAIL':'PASS',violations:a.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.map(n=>n.target)}))});
  }
  // Simulate a network failure only in this isolated browser, not on the servers.
  await page.route('**/api/v1/service-status',route=>route.fulfill({status:503,contentType:'application/json',body:'{"code":"STATUS_UNAVAILABLE","requestId":"test-only"}'}));
  await page.getByRole('button',{name:'重新整理'}).click();
  await page.getByText('目前狀態未知',{exact:true}).waitFor();
  assert.equal(await page.locator('.service-state.unknown').count(),10);
  assert.equal(await page.locator('.service-state.operational').count(),0);
  results.push({test:'upstream failure handling (browser isolation)',result:'PASS'});
  await page.unroute('**/api/v1/service-status');
  await page.getByRole('button',{name:'重新整理'}).click();
  await page.waitForFunction(()=>document.querySelectorAll('.service-state.operational').length===1);
  results.push({test:'recovery to actual upstream',result:'PASS'});
  assert.deepEqual(errors,[]);
  results.push({test:'browser runtime errors',result:'PASS',errors:errors.length});
 }catch(e){results.push({test:'browser run',result:'FAIL',message:String(e.message).slice(0,400)});}
 finally{await browser.close();fs.writeFileSync('/evidence/browser-results.json',JSON.stringify(results,null,2)+'\n');console.log(JSON.stringify(results));if(results.some(x=>x.result==='FAIL'))process.exitCode=1;}
})().catch(e=>{console.error(String(e));process.exit(1)});