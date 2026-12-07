const {chromium}=require('/deps/playwright');
const axe=require('/deps/axe-core');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const b=await chromium.launch({headless:true,args:['--no-sandbox']});
 const results=[];
 try{
 const c=await b.newContext({viewport:{width:1440,height:900},locale:'zh-TW',colorScheme:'light'}),p=await c.newPage(),errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 const url='http://127.0.0.1:3281';
 await p.goto(url+'/support/status',{waitUntil:'networkidle'});
 await p.getByText('配置版本 1 · 測試環境',{exact:true}).waitFor();
 assert.equal(await p.locator('.service-row').count(),10);
 assert.equal(await p.locator('.desktop-nav a[aria-current=page]').innerText(),'服務狀態');
 results.push({test:'published config and R01 regression',result:'PASS'});
 await p.locator('.desktop-nav').getByRole('link',{name:'外觀與閱讀'}).click();
 await p.getByRole('heading',{name:'外觀與閱讀',exact:true}).waitFor();
 assert.equal(await p.locator('.desktop-nav a[aria-current=page]').innerText(),'外觀與閱讀');
 assert.equal(await p.locator('header.site-header').count(),1);
 results.push({test:'shared layout and active route',result:'PASS'});
 await p.getByRole('combobox',{name:'外觀設定',exact:true}).selectOption('dark');
 await p.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
 await p.getByLabel('閱讀字級',{exact:true}).fill('130');
 await p.getByLabel('閱讀行距').selectOption('1.8');
 await p.getByLabel('介面密度').selectOption('comfortable');
 await p.getByLabel('降低非必要動態效果').check();
 await p.getByLabel('強化連結辨識').check();
 await p.waitForFunction(()=>document.documentElement.dataset.motion==='reduce'&&document.documentElement.dataset.density==='comfortable'&&document.documentElement.dataset.enhancedLinks==='true'&&document.documentElement.style.getPropertyValue('--pds-text-scale')==='1.3');
 assert.ok((await c.cookies()).some(v=>v.name==='pinu_preferences'));
 await p.reload({waitUntil:'networkidle'});
 assert.equal(await p.getByRole('combobox',{name:'外觀設定',exact:true}).inputValue(),'dark');
 assert.equal(await p.getByLabel('閱讀字級',{exact:true}).inputValue(),'130');
 assert.ok(await p.getByLabel('降低非必要動態效果').isChecked());
 assert.equal(await p.getByLabel('閱讀行距').inputValue(),'1.8');
 assert.equal(await p.getByLabel('介面密度').inputValue(),'comfortable');
 assert.ok(await p.getByLabel('強化連結辨識').isChecked());
 results.push({test:'guest preference persistence and SSR initialization',result:'PASS',settings:6});
 await p.locator('.desktop-nav').getByRole('link',{name:'服務狀態'}).click();
 await p.getByRole('heading',{name:'服務狀態',exact:true}).waitFor();
 await p.waitForFunction(()=>document.documentElement.style.getPropertyValue('--pds-text-scale')==='1.3');
 assert.equal(await p.evaluate(()=>getComputedStyle(document.documentElement).fontSize),'20.8px');
 results.push({test:'same preferences across routes',result:'PASS'});
 for(const width of [320,390,768,1440]){
  for(const theme of ['light','dark']){
   await p.setViewportSize({width,height:900});
   await p.getByRole('combobox',{name:'外觀設定',exact:true}).selectOption(theme);
   for(const path of ['/support/status','/preferences/appearance']){
    await p.goto(url+path,{waitUntil:'networkidle'});
    const d=await p.evaluate(()=>({vw:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,header:document.querySelector('.site-header').scrollWidth,headerClient:document.querySelector('.site-header').clientWidth}));
    assert.ok(d.scroll<=d.vw+1&&d.header<=d.headerClient+1,JSON.stringify({width,theme,path,d}));
    await p.screenshot({path:'/evidence/'+(path.endsWith('status')?'status':'appearance')+'-'+width+'-'+theme+'.png',fullPage:true,animations:'disabled'});
    results.push({test:'responsive at 130% text scale',width,theme,path,result:'PASS'});
   }
  }
 }
 await p.setViewportSize({width:390,height:844});
 await p.goto(url+'/preferences/appearance',{waitUntil:'networkidle'});
 const menu=p.getByRole('button',{name:'開啟選單'});await menu.click();
 const dialog=p.getByRole('dialog',{name:'網站導覽'});
 assert.ok(await dialog.isVisible());
 assert.equal(await dialog.locator('a[aria-current=page]').innerText(),'外觀與閱讀');
 await p.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
 assert.equal(await p.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'開啟選單');
 await menu.click();await dialog.getByRole('link',{name:'服務狀態'}).click();
 await p.getByRole('heading',{name:'服務狀態',exact:true}).waitFor();await dialog.waitFor({state:'hidden'});
 results.push({test:'mobile menu keyboard Escape, focus restoration and routing',result:'PASS'});
 await p.goto(url+'/preferences/appearance',{waitUntil:'networkidle'});
 await p.getByRole('button',{name:'恢復平台預設'}).click();
 assert.equal(await p.getByLabel('閱讀字級',{exact:true}).inputValue(),'100');
 assert.equal(await p.getByRole('combobox',{name:'外觀設定',exact:true}).inputValue(),'system');
 assert.equal(await p.getByLabel('閱讀行距').inputValue(),'1.65');
 assert.equal(await p.getByLabel('介面密度').inputValue(),'standard');
 assert.equal(await p.getByLabel('降低非必要動態效果').isChecked(),false);
 assert.equal(await p.getByLabel('強化連結辨識').isChecked(),false);
 results.push({test:'restore published platform defaults',result:'PASS'});
 await p.emulateMedia({reducedMotion:'reduce'});
 await p.waitForFunction(()=>getComputedStyle(document.querySelector('.pds-layout')).getPropertyValue('--pds-motion-drawer').trim()==='0ms');
 results.push({test:'OS reduced-motion always respected',result:'PASS'});
 for(const path of ['/preferences/appearance','/support/status'])for(const theme of ['light','dark']){
  await p.goto(url+path,{waitUntil:'networkidle'});await p.getByRole('combobox',{name:'外觀設定',exact:true}).selectOption(theme);
  await p.waitForFunction(t=>document.documentElement.dataset.theme===t,theme);
  await p.evaluate(source=>{if(!window.axe)eval(source)},axe.source);
  const a=await p.evaluate(()=>window.axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}}));
  results.push({test:'axe automated WCAG',path,theme,result:a.violations.length?'FAIL':'PASS',violations:a.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.map(n=>n.target)}))});
 }
 assert.deepEqual(errors,[]);
 results.push({test:'browser runtime errors',result:'PASS',errors:errors.length});
 }catch(e){results.push({test:'browser run',result:'FAIL',message:String(e.stack??e.message).slice(0,1200)});}
 finally{await b.close();fs.writeFileSync('/evidence/browser-results.json',JSON.stringify(results,null,2)+'\n');console.log(JSON.stringify(results));if(results.some(x=>x.result==='FAIL'))process.exitCode=1;}
})().catch(e=>{console.error(String(e));process.exit(1)});