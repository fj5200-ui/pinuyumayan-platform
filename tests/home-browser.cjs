const {chromium}=require('/deps/playwright');
const axe=require('/deps/axe-core');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const b=await chromium.launch({headless:true,args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const results=[],url='http://127.0.0.1:3281';
 try{
 const c=await b.newContext({viewport:{width:1440,height:800},locale:'zh-TW',colorScheme:'light'}),p=await c.newPage(),errors=[];
 await p.addInitScript(()=>{
  window.__galleryGL={created:0,draws:0,textures:0,deletedTextures:0,deletedPrograms:0,depth:false};
  const original=HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext=function(type,...args){const gl=original.call(this,type,...args);if(type==='webgl2'&&gl&&!gl.__testWrapped){gl.__testWrapped=true;const s=window.__galleryGL;s.created++;s.depth=!!gl.getContextAttributes()?.depth;for(const [name,key] of [['drawArrays','draws'],['createTexture','textures'],['deleteTexture','deletedTextures'],['deleteProgram','deletedPrograms']]){const orig=gl[name].bind(gl);gl[name]=(...a)=>{s[key]++;return orig(...a);};}}return gl;};
 });
 p.on('pageerror',e=>errors.push(e.message));
 const r=await p.goto(url+'/',{waitUntil:'networkidle'});assert.equal(r.status(),200);
 await p.getByText('私有設計驗證 · 原始插畫公開權利與文化核定待確認',{exact:true}).waitFor();
 assert.equal(await p.locator('.portal-tile').count(),8);
 assert.equal(await p.locator('.portal-tile a,.portal-tile button').count(),0);
 assert.equal(await p.locator('.gallery-dots button').count(),4);
 results.push({test:'published homepage SSR, eight entries and honest private preview scope',result:'PASS'});
 await p.waitForFunction(()=>document.querySelector('.home-hero')?.dataset.galleryMode==='3d'&&document.querySelector('.gallery-canvas')?.dataset.rendered==='true',null,{timeout:15000});
 const gl=await p.evaluate(()=>{const c=document.querySelector('.gallery-canvas'),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let count=0;for(let i=3;i<d.length;i+=4)if(d[i]>0)count++;return {...window.__galleryGL,width:c.width,height:c.height,visiblePixels:count};});
 assert.ok(gl.created>=1&&gl.depth&&gl.textures>=4&&gl.draws>0&&gl.visiblePixels>1000,JSON.stringify(gl));
 results.push({test:'actual WebGL2 depth rendering of original photos',result:'PASS',...gl,renderer:'Chromium software WebGL; not physical-device FPS'});
 await p.screenshot({path:'/evidence/home-1440-light.png',fullPage:true,animations:'disabled'});
 await p.getByRole('button',{name:'下一張',exact:true}).click();await p.waitForFunction(()=>document.querySelector('.gallery-count')?.textContent==='2 / 4');await p.waitForTimeout(1050);
 await p.locator('.gallery-stage').focus();await p.keyboard.press('ArrowRight');await p.waitForFunction(()=>document.querySelector('.gallery-count')?.textContent==='3 / 4');await p.waitForTimeout(1050);
 await p.getByRole('button',{name:'查看第 1 張圖片',exact:true}).click();await p.waitForFunction(()=>document.querySelector('.gallery-count')?.textContent==='1 / 4');
 results.push({test:'carousel arrows, indicators and keyboard navigation',result:'PASS'});
 await p.getByRole('button',{name:'圖片瀏覽選項',exact:true}).click();const d=p.getByRole('dialog',{name:'圖片瀏覽',exact:true});await d.waitFor();
 assert.equal(await d.locator('.gallery-thumbs button').count(),4);await p.keyboard.press('Escape');await d.waitFor({state:'hidden'});assert.equal(await p.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'圖片瀏覽選項');
 results.push({test:'single options dialog and Escape focus restoration',result:'PASS'});
 await p.getByRole('button',{name:'圖片瀏覽選項',exact:true}).click();await d.getByRole('button',{name:'平面瀏覽',exact:true}).click();await p.waitForFunction(()=>document.querySelector('.home-hero')?.dataset.galleryMode==='2d');
 const release=await p.evaluate(()=>({...window.__galleryGL}));assert.ok(release.deletedTextures>=4&&release.deletedPrograms>=1,JSON.stringify(release));
 assert.ok(await p.locator('.gallery-fallback').isVisible());results.push({test:'2D fallback releases GPU resources',result:'PASS',deletedTextures:release.deletedTextures,deletedPrograms:release.deletedPrograms});
 await p.getByRole('button',{name:'圖片瀏覽選項',exact:true}).click();await d.getByRole('button',{name:'立體瀏覽',exact:true}).click();await p.waitForFunction(()=>document.querySelector('.home-hero')?.dataset.galleryMode==='3d',null,{timeout:15000});
 await p.getByRole('button',{name:'圖片瀏覽選項',exact:true}).click();await d.getByRole('button',{name:'放大原圖',exact:true}).click();const v=p.getByRole('dialog',{name:'原圖燈箱'});await v.waitFor();await v.locator('img.gallery-full-image').evaluate(im=>im.decode());const image=await v.locator('img.gallery-full-image').evaluate(im=>({width:im.naturalWidth,height:im.naturalHeight,fit:getComputedStyle(im).objectFit}));assert.ok(image.width>0&&image.height>0&&image.fit==='contain');await v.getByRole('button',{name:'燈箱下一張'}).click();await p.keyboard.press('Escape');await v.waitFor({state:'hidden'});
 results.push({test:'3D reentry and original aspect-ratio lightbox',result:'PASS',...image});
 for(const width of [320,390,768,1440])for(const theme of ['light','dark']){
  await p.setViewportSize({width,height:800});
  await p.getByRole('combobox',{name:'外觀設定',exact:true}).selectOption(theme);
  await p.waitForFunction(t=>document.documentElement.dataset.theme===t,theme);
  await p.waitForFunction(()=>Number(document.querySelector('.site-header')?.dataset.navContrast)>=4.5);
  const dim=await p.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,footer:document.querySelector('.gallery-footer').scrollWidth,client:document.querySelector('.gallery-footer').clientWidth,contrast:Number(document.querySelector('.site-header').dataset.navContrast)}));
  assert.ok(dim.scroll<=dim.width+1&&dim.footer<=dim.client+1&&dim.contrast>=4.5,JSON.stringify({width,theme,...dim}));
  await p.screenshot({path:'/evidence/home-'+width+'-'+theme+'.png',fullPage:true,animations:'disabled'});
  results.push({test:'responsive and navigation contrast',width,theme,result:'PASS',...dim});
 }
 await p.setViewportSize({width:390,height:680});await p.evaluate(()=>scrollTo(0,0));
 const stage=p.locator('.gallery-stage'),box=await stage.boundingBox();const before=await p.locator('.gallery-count').innerText();
 await p.mouse.move(box.x+box.width*.7,box.y+box.height*.55);await p.mouse.down();await p.mouse.move(box.x+box.width*.25,box.y+box.height*.55,{steps:8});await p.mouse.up();await p.waitForTimeout(1100);assert.notEqual(await p.locator('.gallery-count').innerText(),before);
 results.push({test:'mobile-width horizontal pointer swipe',result:'PASS'});
 await p.getByRole('button',{name:'圖片瀏覽選項'}).click();await d.waitFor();const db=await d.boundingBox();assert.ok(db.width<=391);await p.keyboard.press('Escape');await d.waitFor({state:'hidden'});
 results.push({test:'mobile bottom sheet',result:'PASS'});
 await p.evaluate(()=>scrollTo(0,document.body.scrollHeight));await p.waitForTimeout(500);
 const at1=await p.evaluate(()=>window.__galleryGL.draws);await p.waitForTimeout(650);const at2=await p.evaluate(()=>window.__galleryGL.draws);
 assert.equal(at1,at2);assert.ok(await p.evaluate(()=>Number(document.querySelector('.site-header').dataset.navContrast)>=4.5));
 results.push({test:'offscreen renderer stops frame work',result:'PASS',drawsWhileIdle:at2-at1});
 await p.evaluate(()=>scrollTo(0,0));await p.waitForTimeout(300);await p.emulateMedia({reducedMotion:'reduce'});
 const prev=await p.locator('.gallery-count').innerText();await p.getByRole('button',{name:'下一張',exact:true}).click();await p.waitForFunction(v=>document.querySelector('.gallery-count').textContent!==v,prev);
 await p.waitForTimeout(200);const reduced1=await p.evaluate(()=>window.__galleryGL.draws);await p.waitForTimeout(500);const reduced2=await p.evaluate(()=>window.__galleryGL.draws);assert.equal(reduced1,reduced2);
 results.push({test:'system reduced-motion settles without continuous frames',result:'PASS'});
 for(const theme of ['light','dark']){
  await p.getByRole('combobox',{name:'外觀設定',exact:true}).selectOption(theme);
  await p.waitForFunction(t=>document.documentElement.dataset.theme===t,theme);
  await p.evaluate(source=>{if(!window.axe)eval(source)},axe.source);
  const a=await p.evaluate(()=>window.axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}}));
  results.push({test:'homepage automated WCAG scan',theme,result:a.violations.length?'FAIL':'PASS',violations:a.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.map(n=>n.target)}))});
 }
 await p.locator('.portal-service-links').getByRole('link',{name:'服務狀態'}).click();await p.getByRole('heading',{name:'服務狀態',exact:true}).waitFor();await p.waitForFunction(()=>!document.querySelector('.site-header').dataset.homeTone);
 const leave=await p.evaluate(()=>({...window.__galleryGL}));assert.ok(leave.deletedTextures>=8);
 await p.locator('.desktop-nav a[href="/preferences/appearance"],footer a[href="/preferences/appearance"]').filter({visible:true}).first().click();await p.getByRole('heading',{name:'外觀與閱讀',exact:true}).waitFor();
 results.push({test:'route exit frees gallery resources and old routes still work',result:'PASS',deletedTextures:leave.deletedTextures});
 assert.deepEqual(errors,[]);results.push({test:'browser runtime errors',result:'PASS',errors:errors.length});
 const nc=await b.newContext({viewport:{width:390,height:844},locale:'zh-TW'});const np=await nc.newPage();await np.addInitScript(()=>{const f=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(t,...a){if(t==='webgl2')return null;return f.call(this,t,...a);};});await np.goto(url+'/',{waitUntil:'networkidle'});await np.waitForFunction(()=>document.querySelector('.home-hero')?.dataset.galleryMode==='2d',null,{timeout:15000});assert.ok(await np.locator('.gallery-fallback').isVisible());await np.getByRole('button',{name:'下一張',exact:true}).click();await np.waitForFunction(()=>document.querySelector('.gallery-count').textContent==='2 / 4');results.push({test:'simulated GPU-unavailable fallback remains operable',result:'PASS'});await nc.close();
 }catch(e){results.push({test:'browser run',result:'FAIL',message:String(e.stack??e.message).slice(0,1500)});}
 finally{await b.close();fs.writeFileSync('/evidence/browser-results.json',JSON.stringify(results,null,2)+'\n');console.log(JSON.stringify(results));if(results.some(x=>x.result==='FAIL'))process.exitCode=1;}
})().catch(e=>{console.error(String(e));process.exit(1)});