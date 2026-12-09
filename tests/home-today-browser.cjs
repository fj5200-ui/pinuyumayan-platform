const {chromium}=require(process.env.PINU_PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const origin=process.env.PINU_HOME_TEST_ORIGIN||'http://127.0.0.1:4390';
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.PINU_CHROMIUM_EXECUTABLE||undefined,args:['--no-sandbox']});
 const results=[];
 try{
  for(const width of [1440,1024,700,390,320]){
   const page=await browser.newPage({viewport:{width,height:900}});
   const errors=[];page.on('pageerror',e=>errors.push(e.message));
   const response=await page.goto(origin,{waitUntil:'networkidle',timeout:18000});assert.equal(response.status(),200);
   assert.equal(await page.locator('.portal-tile').count(),8);
   assert.equal(await page.locator('.portal-quick > a').count(),7);
   assert.equal(await page.locator('.portal-tile[aria-disabled=true]').count(),1);
   const dayCount=await page.locator('.portal-cal-grid > a').count();assert.ok(dayCount>=28&&dayCount<=31);
   const today=page.locator('.portal-cal-grid a[aria-current=date]');assert.equal(await today.count(),1);
   assert.ok((await today.getAttribute('href')).startsWith('/events/calendar?'));
   const tab=page.getByRole('tab',{name:'近期活動'});
   assert.equal(await tab.getAttribute('aria-selected'),'true');
   await page.getByRole('tab',{name:'文化消息'}).click();
   assert.equal(await page.getByRole('tab',{name:'文化消息'}).getAttribute('aria-selected'),'true');
   await page.getByRole('tab',{name:'文化消息'}).press('ArrowRight');
   assert.equal(await page.getByRole('tab',{name:'站務公告'}).getAttribute('aria-selected'),'true');
   assert.equal(await page.getByRole('tabpanel').count(),1);
   for(const theme of ['light','dark']){
    await page.evaluate(t=>{document.documentElement.dataset.theme=t},theme);
    const visual=await page.evaluate(()=>({
     overflow:document.documentElement.scrollWidth-innerWidth,
     cols:getComputedStyle(document.querySelector('.portal-quick')).gridTemplateColumns.split(' ').length,
     icons:[...document.querySelectorAll('.portal-icon-pair img')].filter(x=>getComputedStyle(x).display!=='none').every(x=>x.complete&&x.naturalWidth>0),
     theme:document.documentElement.dataset.theme
    }));
    assert.ok(visual.overflow<=0,JSON.stringify({width,theme,...visual}));
    assert.equal(visual.cols,width>700?8:4,JSON.stringify({width,theme,...visual}));
    assert.ok(visual.icons,JSON.stringify({width,theme,...visual}));
    if(process.env.PINU_HOME_EVIDENCE)await page.screenshot({path:process.env.PINU_HOME_EVIDENCE+'/'+width+'-'+theme+'.png',fullPage:true});
    results.push({width,theme,dayCount,...visual});
   }
   if(width===390){await today.click();await page.waitForURL('**/events/calendar?**');assert.ok(page.url().includes('/events/calendar?'));}
   assert.deepEqual(errors,[]);
   await page.close();
  }
 }finally{await browser.close();}
 console.log(JSON.stringify({passed:results.length,results},null,2));
})().catch(e=>{console.error(e);process.exitCode=1;});
