// Runs only in verify-private-release-database.py's internal, disposable network.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from '/opt/pinu/node_modules/pg/lib/index.js';
import {passwordHash,encryptTotp,newTotpSecret,totp} from '/opt/pinu/apps/api/src/identity-crypto.ts';
import {isIdentity,isCmsOverviewForSpace} from '/opt/pinu/packages/platform-contract/identity.ts';
import {parseCommunicationQuery,isCommunicationEnvelope,isCommunicationReceipt} from '/opt/pinu/packages/platform-contract/communication.ts';
const GENERATION='rebuild-20261206-1820',web='http://web:3281',api='http://api:4281';
const secret=n=>readFileSync('/run/secrets/'+n,'utf8').trim();
const db=new pg.Pool({host:'status-db',database:'pinu_status',user:'pinu_owner',password:secret('owner'),max:1});
const checks=[];
const pass=(label,status)=>{checks.push({label,passed:true,...(status===undefined?{}:{status})});console.log('PASS '+label);};
async function request(base,path,{cookie,token,body,bff=false,headers={}}={}){
 const r=await fetch(base+path,{method:body===undefined?'GET':'POST',redirect:'manual',signal:AbortSignal.timeout(20000),headers:{accept:'application/json',...(cookie?{cookie}:{}),...(token?{authorization:'Bearer '+token}:{}),...(bff?{'x-pinu-bff-key':secret('bff')}:{}),...(body===undefined?{}:{'content-type':'application/json',origin:web,'sec-fetch-site':'same-origin'}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const text=await r.text();let json;try{json=JSON.parse(text);}catch{}
 return {status:r.status,headers:r.headers,text,json};
}
function status(r,wanted,label){assert.equal(r.status,wanted,label);pass(label,r.status);return r;}
const nativeHeaders={'x-pinu-generation':GENERATION};
async function login(f){
 const body={identifier:f.identifier,password:f.password,...(f.totp?{otp:totp(f.totp).generate()}: {})};
 const r=status(await request(web,'/api/identity/login',{body}),200,'packaged Web→API password login '+f.kind);
 assert.ok(isIdentity(r.json.identity));assert.equal(r.json.identity.validationOnly,true);
 assert.equal(Object.hasOwn(r.json,'token'),false,'Web body must not expose session token');
 const setCookie=r.headers.get('set-cookie')??'';
 assert.ok(/__Host-pinu_session=[A-Za-z0-9_-]{43}/.test(setCookie)&&/HttpOnly/i.test(setCookie)&&/Secure/i.test(setCookie)&&/SameSite=Lax/i.test(setCookie)&&/Path=\//.test(setCookie),'cookie security attributes');
 f.cookie=setCookie.split(';',1)[0];f.token=f.cookie.slice(f.cookie.indexOf('=')+1);
 pass('session stays in HttpOnly Secure host cookie '+f.kind);
}
async function fixture(kind,admin=false){
 const suffix=randomBytes(6).toString('hex'),password=randomBytes(24).toString('hex'),t=admin?newTotpSecret():null;
 const f={kind,identifier:'release-'+kind+'-'+suffix+'@validation.invalid',password,totp:t,handle:'release-'+kind+'-'+suffix};
 const row=(await db.query('INSERT INTO identity.accounts(identifier,display_name,password_hash,totp_cipher,validation_only) VALUES($1,$2,$3,$4,true) RETURNING id',[f.identifier,'Private release fixture '+kind,await passwordHash(password),t?encryptTotp(t,Buffer.from(secret('totp'),'hex')):null])).rows[0];f.id=row.id;
 await db.query("INSERT INTO identity.grants(account_id,role,scope) VALUES($1,'member','self')",[f.id]);
 if(admin)await db.query("INSERT INTO identity.grants(account_id,role,scope,expires_at) VALUES($1,'content-editor','home',clock_timestamp()+interval '1 hour'),($1,'system-operator','system',clock_timestamp()+interval '1 hour')",[f.id]);
 await db.query('INSERT INTO platform_member.profiles(account_id,handle,version) VALUES($1,$2,1)',[f.id,f.handle]);
 await login(f);return f;
}
async function communication(f,query){
 const q=parseCommunicationQuery(query);assert.ok(q);
 const r=status(await request(web,'/api/communication?'+new URLSearchParams(query),{cookie:f.cookie}),200,'packaged BFF communication '+query.view+' '+f.kind);
 assert.ok(isCommunicationEnvelope(r.json,q));f.context=r.json.context;return r.json;
}
async function mutate(f,command,label){
 const b={context:f.context,...command};
 const r=status(await request(web,'/api/communication',{cookie:f.cookie,body:b}),200,label);
 assert.ok(isCommunicationReceipt(r.json,b));return r.json;
}
try{
 const health=status(await request(api,'/healthz'),200,'packaged API health with restored database');assert.equal(health.json.ready,true);assert.equal(health.json.generation,GENERATION);
 const wh=status(await request(web,'/api/healthz'),200,'packaged Web health');assert.equal(wh.json.ready,true);assert.equal(wh.json.generation,GENERATION);
 const service=status(await request(web,'/api/v1/service-status'),200,'packaged Web status BFF reaches real API');assert.equal(service.json.generation,GENERATION);
 status(await request(api,'/api/v1/config/public'),200,'restored public configuration contract');
 status(await request(api,'/api/v1/home/public'),200,'restored public home contract');
 const counts=(await db.query('SELECT (SELECT count(*)::int FROM platform_language.entries) raw,(SELECT count(*)::int FROM platform_language.public_entries) public,(SELECT count(*)::int FROM platform_heritage.rights_records) rights')).rows[0];
 assert.equal(counts.raw,13000);assert.equal(counts.rights,3605);
 const language=status(await request(api,'/api/v1/language/public'),200,'real language public rights projection');assert.equal(language.json.total,counts.public);assert.ok(counts.public<counts.raw);
 status(await request(api,'/api/v1/language/validation'),404,'language validation route stays disabled');
 status(await request(api,'/api/v1/identity/me'),403,'API identity keeps trusted BFF boundary');
 status(await request(api,'/api/v1/identity/me',{bff:true}),401,'BFF key alone is not a session');
 status(await request(api,'/api/v1/native/member/communication?view=settings',{headers:nativeHeaders}),401,'native endpoint requires a real bearer session');
 status(await request(web,'/api/identity/me'),401,'Web anonymous identity rejected');
 status(await request(web,'/api/communication?view=settings'),401,'Web anonymous private communication rejected');
 for(const path of ['/messages','/cms/collaboration','/cms/system']){
  const r=await request(web,path);let location=r.headers.get('location');
  if(r.status===200){
   const refresh=r.text.match(/<meta id="__next-page-redirect" http-equiv="refresh" content="[0-9]+;url=([^"]+)"\/?>/);
   assert.ok(refresh,'Next streaming redirect metadata '+path);location=refresh[1];
   assert.ok(r.text.includes('NEXT_REDIRECT;replace;'+location+';307;'));
  }else assert.ok([302,303,307,308].includes(r.status));
  assert.ok(location);const target=new URL(location,web);
  assert.equal(target.origin,web);assert.equal(target.pathname,'/login');assert.equal(target.searchParams.get('next'),path);
  assert.match(r.headers.get('cache-control'),/no-store/);
  assert.equal(r.text.includes('class="content communication-page"'),false);assert.equal(r.text.includes('class="admin-frame"'),false);
  pass('anonymous page navigates to login '+path,r.status);
 }
 status(await request(web,'/api/identity/login',{body:{identifier:'invalid@validation.invalid',password:'invalid-password-123'},headers:{origin:'https://untrusted.invalid'}}),403,'Web rejects cross-origin login');
 const A=await fixture('a'),B=await fixture('b'),C=await fixture('admin',true);
 assert.equal(status(await request(web,'/api/identity/me',{cookie:A.cookie}),200,'authenticated Web identity reads restored runtime').json.id,A.id);
 for(const space of ['collaboration','system']){
  const v=status(await request(api,'/api/v1/identity/cms/'+space,{token:C.token,bff:true}),200,'strong validation session reads CMS '+space);
  assert.ok(isCmsOverviewForSpace(v.json,space));
  const page=status(await request(web,'/cms/'+space,{cookie:C.cookie}),200,'packaged authenticated CMS page '+space);
  assert.ok(!/http-equiv="refresh"[^>]*\/login/i.test(page.text));assert.ok(page.text.includes('Private release fixture admin'));
 }
 const settings={discoverable:true,mode:'invite',shareRead:false};
 for(const f of [A,B]){await communication(f,{view:'settings'});await mutate(f,{action:'preferences',expectedVersion:0,preferences:settings},'packaged BFF commits preferences '+f.kind);}
 const invite=await mutate(A,{action:'start',handle:B.handle},'packaged BFF starts invitation');
 await mutate(B,{action:'decide',id:invite.conversationId,accept:true},'packaged BFF accepts invitation');
 const before=Number((await db.query('SELECT count(*) FROM identity.audit WHERE account_id=$1',[A.id])).rows[0].count);
 const command={action:'send',id:invite.conversationId,clientId:randomUUID(),text:'Private packaged release verification message'};
 const sent=await mutate(A,command,'packaged BFF sends real transactional message');
 const retry=await mutate(A,command,'packaged BFF retries same UUID');
 assert.equal(sent.changed,true);assert.equal(retry.changed,false);assert.ok(sent.messageSeq);assert.equal(sent.messageSeq,retry.messageSeq);
 assert.equal(Number((await db.query('SELECT count(*) FROM platform_communication.messages WHERE conversation_id=$1 AND sender_id=$2 AND client_id=$3',[invite.conversationId,A.id,command.clientId])).rows[0].count),1);
 const after=Number((await db.query('SELECT count(*) FROM identity.audit WHERE account_id=$1',[A.id])).rows[0].count);assert.equal(after-before,1);pass('send plus retry adds exactly one transaction audit');
 const native=status(await request(api,'/api/v1/native/member/communication?view=thread&id='+invite.conversationId,{token:B.token,headers:nativeHeaders}),200,'native reads same packaged Web conversation');
 assert.ok(isCommunicationEnvelope(native.json,parseCommunicationQuery({view:'thread',id:invite.conversationId})));
 assert.ok(native.json.data.items.some(m=>m.text===command.text));
 status(await request(api,'/api/v1/native/member/communication?view=settings',{token:A.token,headers:{...nativeHeaders,cookie:A.cookie}}),403,'native rejects ambient browser cookie');
 const apiStatus=await request(api,'/api/v1/service-status');assert.equal(apiStatus.status,200);
 const observations=Number((await db.query("SELECT count(*) FROM monitoring.service_observations WHERE service_id='web' AND state='operational' AND checked_at>clock_timestamp()-interval '5 minutes'")).rows[0].count);assert.ok(observations>0);pass('API persists operational observation of the paired Web');
 status(await request(web,'/api/identity/logout',{cookie:A.cookie,body:{}}),200,'packaged Web logout revokes the real session');
 status(await request(api,'/api/v1/native/member/communication?view=settings',{token:A.token,headers:nativeHeaders}),401,'native rejects same bearer after Web logout');
 console.log('RELEASE_DATABASE_HTTP_RESULT '+JSON.stringify({generation:GENERATION,passed:checks.length,total:checks.length,checks,originalLanguageRows:counts.raw,originalRightsRows:counts.rights,publicLanguageRows:counts.public,syntheticValidationFixtures:3,client:'Node HTTP; no browser automation',realHumanAuthentication:false,publicNetworkExposed:false}));
}finally{await db.end();}
