const {chromium}=require('/deps/playwright');
const axe=require('/deps/axe-core');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {createHmac}=require('node:crypto');
const fixtures=JSON.parse(fs.readFileSync('/fixture/accounts.json','utf8'));
const f=Object.fromEntries(fixtures.map(x=>[x.keyName,x]));
const secrets=fixtures.flatMap(x=>[x.password,x.totpSecret].filter(Boolean));
function clean(s){for(const secret of secrets)s=s.split(secret).join('[REDACTED]');return s.slice(0,1000);}
function otp(secret){const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let bits=0,v=0,bytes=[];for(const c of secret.replace(/=+$/,'')){const n=alphabet.indexOf(c.toUpperCase());if(n<0)throw Error('invalid test seed');v=(v<<5)|n;bits+=5;if(bits>=8){bytes.push((v>>>(bits-8))&255);bits-=8;}}const step=BigInt(Math.floor(Date.now()/30000)),buf=Buffer.alloc(8);buf.writeBigUInt64BE(step);const h=createHmac('sha1',Buffer.from(bytes)).update(buf).digest(),o=h[h.length-1]&15;return String((h.readUInt32BE(o)&0x7fffffff)%1000000).padStart(6,'0');}
(async()=>{
 const browser=await chromium.launch({headless:true,args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const results=[],errors=[],contexts=[],base='http://127.0.0.1:3281';
 const pass=(name,extra={})=>results.push({test:name,result:'PASS',...extra});
 const fresh=async()=>{const c=await browser.newContext({viewport:{width:1440,height:900},locale:'zh-TW',colorScheme:'light'});contexts.push(c);const p=await c.newPage();p.on('pageerror',e=>errors.push(clean(e.message)));return {c,p};};
 const post=(c,path,data,origin=base)=>c.request.post(base+'/api/identity/'+path,{data,headers:{Origin:origin,'Content-Type':'application/json'}});
 const me=c=>c.request.get(base+'/api/identity/me');
 const list=async c=>{const r=await c.request.get(base+'/api/identity/sessions');assert.equal(r.status(),200);return r.json();};
 async function login(ctx,account,next='/member',code){
  const {c,p}=ctx;
  await p.goto(base+'/login?next='+encodeURIComponent(next),{waitUntil:'networkidle'});
  await p.getByLabel('登入帳號',{exact:true}).fill(account.identifier);
  await p.getByLabel('密碼',{exact:true}).fill(account.password);
  if(code)await p.getByLabel('動態驗證碼（已設定者）').fill(code);
  const response=p.waitForResponse(r=>r.url()===base+'/api/identity/login'&&r.request().method()==='POST');
  await p.getByRole('button',{name:'登入',exact:true}).click();
  const rr=await response;assert.equal(rr.status(),200,'login response failed');
  await p.waitForURL(base+next);await p.waitForLoadState('networkidle');
  const member=await me(c);assert.equal(member.status(),200);
  const identity=await member.json();assert.equal(identity.id,account.id);
  assert.ok(!Object.hasOwn(identity,'token')&&!Object.hasOwn(identity,'password'));
  const cookie=(await c.cookies()).find(x=>x.name==='__Host-pinu_session');
  assert.ok(cookie&&cookie.httpOnly&&cookie.secure&&cookie.sameSite==='Lax'&&cookie.path==='/','session cookie attributes');
  const local=await p.evaluate(()=>({cookie:document.cookie,local:Object.keys(localStorage),session:Object.keys(sessionStorage)}));
  assert.ok(!local.cookie.includes('__Host-pinu_session')&&!local.local.some(x=>/token|session|secret/i.test(x))&&!local.session.some(x=>/token|session|secret/i.test(x)),'client-side token exposure');
  return identity;
 }
 try{
  const anon=await fresh();
  await anon.p.goto(base+'/cms/system',{waitUntil:'networkidle'});assert.ok(anon.p.url().includes('/login?next=/cms/system'));
  assert.equal((await me(anon.c)).status(),401);
  assert.equal((await post(anon.c,'login',{identifier:f.reader.identifier,password:f.reader.password},'https://untrusted.invalid')).status(),403);
  pass('anonymous unified login redirect and CSRF origin rejection');
  const wrong1=await post(anon.c,'login',{identifier:f.reader.identifier,password:'wrong-password-validation'});
  const wrong2=await post(anon.c,'login',{identifier:'absent@validation.invalid',password:'wrong-password-validation'});
  assert.equal(wrong1.status(),401);assert.equal(wrong2.status(),401);
  assert.equal((await wrong1.json()).code,(await wrong2.json()).code);
  pass('generic authentication failure without account enumeration');
  const reader=await fresh();const ri=await login(reader,f.reader);assert.equal(ri.level,'password');
  await reader.p.getByRole('heading',{name:ri.displayName,exact:true}).waitFor();
  assert.equal(await reader.p.getByRole('link',{name:'內容協作後台',exact:true}).count(),0);
  assert.equal(await reader.p.getByRole('link',{name:'系統管理後台',exact:true}).count(),0);
  for(const path of ['/cms/collaboration','/cms/system']){await reader.p.goto(base+path,{waitUntil:'networkidle'});await reader.p.getByRole('heading',{name:'權限不足',exact:true}).waitFor();}
  pass('member password session, secure cookie and both CMS denied');
  const weak=await post(anon.c,'login',{identifier:f.editor.identifier,password:f.editor.password});assert.equal(weak.status(),401);
  const editor=await fresh(),code=otp(f.editor.totpSecret);
  const ei=await login(editor,f.editor,'/cms/collaboration',code);assert.equal(ei.level,'totp');
  await editor.p.getByRole('heading',{name:'協作工作台',exact:true}).waitFor();
  assert.equal(await editor.p.getByRole('link',{name:'營運總覽',exact:true}).count(),0);
  const es=(await list(editor.c)).find(s=>s.current);
  assert.ok(es&&es.level==='totp');
  await editor.p.goto(base+'/cms/system',{waitUntil:'networkidle'});await editor.p.getByRole('heading',{name:'權限不足',exact:true}).waitFor();
  const replay=await post(anon.c,'login',{identifier:f.editor.identifier,password:f.editor.password,otp:code});assert.equal(replay.status(),401);
  pass('privileged TOTP required, verified and replay denied; scoped collaboration access');
  const operator=await fresh();const oi=await login(operator,f.operator,'/cms/system',otp(f.operator.totpSecret));assert.equal(oi.level,'totp');
  await operator.p.getByRole('heading',{name:'營運總覽',exact:true}).waitFor();
  assert.equal(await operator.p.getByRole('link',{name:'協作工作台',exact:true}).count(),0);
  await operator.p.goto(base+'/cms/collaboration',{waitUntil:'networkidle'});await operator.p.getByRole('heading',{name:'權限不足',exact:true}).waitFor();
  pass('system operator cannot enter collaboration');
  const dual=await fresh();await login(dual,f.dual,'/cms/collaboration',otp(f.dual.totpSecret));
  await dual.p.getByRole('heading',{name:'協作工作台',exact:true}).waitFor();
  await dual.p.getByRole('link',{name:'營運總覽',exact:true}).click();await dual.p.getByRole('heading',{name:'營運總覽',exact:true}).waitFor();
  assert.ok((await me(dual.c)).ok());await dual.p.getByRole('link',{name:'協作工作台',exact:true}).click();await dual.p.getByRole('heading',{name:'協作工作台',exact:true}).waitFor();
  pass('dual-role switches both CMS workspaces without another login');
  const other=await fresh();await login(other,f.reader);const otherSession=(await list(other.c)).find(s=>s.current);assert.ok(otherSession);
  const current=(await list(reader.c)).find(s=>s.current);assert.ok(current&&current.id!==otherSession.id);
  assert.equal((await post(reader.c,'revoke',{sessionId:es.id})).status(),404);
  assert.equal((await post(reader.c,'revoke',{sessionId:current.id})).status(),409);
  await reader.p.goto(base+'/member/devices',{waitUntil:'networkidle'});
  const before=await list(reader.c), target=before.findIndex(s=>s.id===otherSession.id);
  assert.ok(target>=0);
  await reader.p.waitForFunction(n=>document.querySelectorAll('.session-row').length===n,before.length);
  const row=reader.p.locator('.session-row').nth(target);
  reader.p.once('dialog',d=>d.accept());await row.getByRole('button',{name:'撤銷',exact:true}).click();
  await reader.p.waitForFunction(n=>document.querySelectorAll('.session-row').length===n,before.length-1);
  assert.equal((await me(other.c)).status(),401);assert.equal((await me(reader.c)).status(),200);
  pass('real remote session revocation and cross-account denial');
  await reader.p.getByRole('button',{name:'登出',exact:true}).click();await reader.p.waitForURL(base+'/login');
  assert.equal((await me(reader.c)).status(),401);assert.ok(!(await reader.c.cookies()).some(x=>x.name==='__Host-pinu_session'));
  pass('logout clears browser session; authenticated member endpoint requires a fresh login');
  for(const width of [320,390,768,1440]){
   await dual.p.setViewportSize({width,height:900});
   for(const theme of ['light','dark']){
    await dual.p.getByRole('combobox',{name:'外觀設定',exact:true}).selectOption(theme);
    await dual.p.waitForFunction(t=>document.documentElement.dataset.theme===t,theme);
    for(const path of ['/cms/collaboration','/cms/system','/member']){
     await dual.p.goto(base+path,{waitUntil:'networkidle'});
     const dim=await dual.p.evaluate(()=>({vw:document.documentElement.clientWidth,sw:document.documentElement.scrollWidth,header:document.querySelector('.site-header').scrollWidth,client:document.querySelector('.site-header').clientWidth}));
     assert.ok(dim.sw<=dim.vw+1&&dim.header<=dim.client+1,JSON.stringify({width,theme,path,...dim}));
    }
    pass('responsive member and both workspaces',{width,theme,pages:3});
   }
  }
  for(const theme of ['light','dark']){
   await anon.p.setViewportSize({width:390,height:844});await anon.p.goto(base+'/login',{waitUntil:'networkidle'});
   await anon.p.getByRole('combobox',{name:'外觀設定',exact:true}).selectOption(theme);
   await anon.p.waitForFunction(t=>document.documentElement.dataset.theme===t,theme);
   await anon.p.evaluate(source=>{if(!window.axe)eval(source)},axe.source);
   const a=await anon.p.evaluate(()=>window.axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}}));
   results.push({test:'login automated WCAG',theme,result:a.violations.length?'FAIL':'PASS',violations:a.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.map(n=>n.target)}))});
  }
  await dual.p.goto(base+'/cms/collaboration',{waitUntil:'networkidle'});await dual.p.evaluate(source=>{if(!window.axe)eval(source)},axe.source);const a=await dual.p.evaluate(()=>window.axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}}));results.push({test:'CMS automated WCAG',result:a.violations.length?'FAIL':'PASS',violations:a.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.map(n=>n.target)}))});
  assert.deepEqual(errors,[]);pass('browser runtime errors',{errors:0});
 }catch(e){results.push({test:'browser run',result:'FAIL',message:clean(String(e.stack??e.message))});}
 finally{for(const c of contexts)await c.close();await browser.close();fs.writeFileSync('/evidence/browser-results.json',JSON.stringify(results,null,2)+'\n');console.log(JSON.stringify(results));if(results.some(x=>x.result==='FAIL'))process.exitCode=1;}
})().catch(e=>{console.error(clean(String(e.message)));process.exit(1)});