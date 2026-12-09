const {chromium}=require(process.env.PINU_PLAYWRIGHT_MODULE);
const assert=require('node:assert/strict');
(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.PINU_CHROMIUM_EXECUTABLE,args:['--no-sandbox']});const results=[];try{
for(const width of [1440,700,390,320])for(const scheme of ['light','dark']){
const p=await b.newPage({viewport:{width,height:900},colorScheme:scheme});try{
const r=await p.goto(process.env.PINU_HOME_TEST_ORIGIN,{waitUntil:'networkidle',timeout:25000});assert.equal(r.status(),200);
const result=await p.evaluate(()=>{document.documentElement.dataset.theme='system';return {overflow:document.documentElement.scrollWidth-innerWidth,culture:!!document.querySelector('#home-culture'),villages:!!document.querySelector('#home-villages'),categories:document.querySelectorAll('.portal-category-links a').length,villageMap:!!document.querySelector('.portal-discovery a[href="/map"]'),activeIcon:[...document.querySelectorAll('.portal-icon-pair img')].filter(x=>getComputedStyle(x).display!=='none').map(x=>x.className),records:document.querySelectorAll('.portal-discovery-card').length,empty:[...document.querySelectorAll('.portal-discovery [role=status]')].map(x=>x.textContent)};});
assert.ok(result.overflow<=0);assert.ok(result.culture&&result.villages&&result.categories>0&&result.villageMap);assert.equal(result.activeIcon.length,8);assert.ok(result.activeIcon.every(x=>x==='portal-icon-'+scheme));
await p.screenshot({path:process.env.PINU_HOME_EVIDENCE+'/'+width+'-system-'+scheme+'.png',fullPage:true});results.push({width,scheme,...result});
}finally{await p.close();}}
}finally{await b.close();}console.log(JSON.stringify({passed:results.length,results},null,2));})().catch(e=>{console.error(e);process.exitCode=1;});
