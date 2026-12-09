// MAIN 2026-12-09: existing communication API, real HTTP + runtime PostgreSQL.
// Runs only inside scripts/communication-http-isolated.sh's disposable internal network.
import {readFileSync,writeFileSync} from 'node:fs';
import {createHmac,createHash,randomBytes,randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import pg from 'pg';
import {GENERATION} from '../packages/platform-contract/status.ts';
import {parseCommunicationQuery,communicationQueryString,isCommunicationEnvelope,isCommunicationReceipt} from '../packages/platform-contract/communication.ts';
const secret=n=>readFileSync('/run/secrets/'+n,'utf8').trim();
const db=new pg.Pool({host:'status-db',database:'pinu_status',user:'pinu_owner',password:secret('owner'),max:2});
const runtime=new pg.Pool({host:'status-db',database:'pinu_status',user:'pinu_identity_runtime',password:secret('identity'),max:1});
const base='http://r55-api:4281/api/v1/identity',nativeBase='http://r55-api:4281/api/v1/native',bff=secret('bff');
const nativeMode=process.env.PINU_COMMUNICATION_NATIVE==='1';
let count=0;
const pass=label=>{console.log('PASS '+label);count++;};
const req=async(path,method='GET',body,token,bffHeader=true,extraHeaders={},forceWeb=false)=>{
 const native=nativeMode&&!forceWeb&&path.startsWith('/member/communication');
 const headers=Object.fromEntries(Object.entries({...(native?{'x-pinu-generation':GENERATION}:bffHeader?{'x-pinu-bff-key':bff}:{}),...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{}),...extraHeaders}).filter(([,v])=>v!==undefined));
 const r=await fetch((native?nativeBase:base)+path,{method,headers,...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(15000)});
 let value;try{value=await r.json();}catch{value=null;}
 return {status:r.status,cache:r.headers.get('cache-control'),value};
};
const check=(x,status,label)=>{assert.equal(x.status,status,label+' HTTP code '+String(x.value?.code??'none'));assert.match(x.cache??'',/no-store/);pass(label);return x.value;};
const path='/member/communication';
async function read(m,input,label,status=200){
 const q=parseCommunicationQuery(input);assert.ok(q);
 const v=check(await req(path+'?'+communicationQueryString(q),'GET',undefined,m?.token),status,label);
 if(status===200){assert.ok(isCommunicationEnvelope(v,q),label+' contract');assert.equal(v.context,m.context??v.context);m.context=v.context;}
 return v;
}
async function mutate(m,command,label,status=200){
 const commandWithContext={context:m.context,...command};
 const v=check(await req(path,'POST',commandWithContext,m.token),status,label);
 if(status===200)assert.ok(isCommunicationReceipt(v,commandWithContext),label+' receipt');
 return v;
}
const password=randomBytes(24).toString('hex'),code='274615';
async function member(tag){
 const identifier='communication-r72-'+tag+'@validation.invalid';
 check(await req('/register','POST',{identifier,password,displayName:'Communication fixture '+tag,acceptTerms:true}),200,'register '+tag);
 const key=createHmac('sha256',Buffer.from(secret('totp'),'hex')).update('pinu-registration-otp-key-v1').digest();
 const hash=createHmac('sha256',key).update('pinu-register-otp-v1\0').update(identifier).update('\0').update(code).digest('hex');
 await db.query('UPDATE identity.pending_registrations SET otp_hash=$1 WHERE identifier=$2',[hash,identifier]);
 check(await req('/register/verify','POST',{identifier,code}),200,'verify '+tag);
 const login=check(await req('/login','POST',{identifier,password}),200,'login '+tag);
 const id=(await db.query('SELECT id FROM identity.accounts WHERE identifier=$1',[identifier])).rows[0].id;
 const session=(await db.query('SELECT id FROM identity.sessions WHERE token_hash=$1',[createHash('sha256').update(login.token).digest('hex')])).rows[0].id;
 await db.query('INSERT INTO platform_member.profiles(account_id,handle,version) VALUES($1,$2,1)',[id,'comm-fixture-'+tag]);
 const m={id,session,token:login.token,handle:'comm-fixture-'+tag};
 await read(m,{view:'settings'},'default private settings '+tag);
 return m;
}
try{
 const A=await member('a'),B=await member('b'),C=await member('c'),D=await member('d');
 check(await req(path+'?view=settings','GET',undefined,A.token,false,{},true),403,'Web BFF remains required');
 if(nativeMode){
  check(await req(path+'?view=settings','GET',undefined,undefined,false,{'x-pinu-bff-key':bff}),401,'forged BFF cannot authenticate native request');
  check(await req(path+'?view=settings','GET',undefined,'malformed'),401,'malformed native bearer rejected');
  check(await req(path+'?view=settings','GET',undefined,randomBytes(32).toString('base64url')),401,'unknown native bearer rejected');
  check(await req(path+'?view=settings','GET',undefined,A.token,false,{'x-pinu-generation':undefined}),409,'native missing generation rejected');
  check(await req(path+'?view=settings','GET',undefined,A.token,false,{'x-pinu-generation':'wrong-generation'}),409,'native generation mismatch rejected');
  check(await req(path+'?view=settings','GET',undefined,A.token,false,{cookie:'pinu_session='+A.token}),403,'native rejects ambient browser cookie with valid bearer');
  check(await req(path+'?view=settings','GET',undefined,undefined,false,{cookie:'pinu_session='+A.token}),403,'native never uses cookie as authentication');
  check(await req(path+'?view=settings','GET',undefined,A.token,false,{origin:'https://beta.pinuyumayan.tw'}),403,'native refuses browser Origin even with bearer');
  check(await req(path+'?view=settings','GET',undefined,A.token,false,{'sec-fetch-site':'same-origin'}),403,'native refuses browser fetch metadata');
  const web=check(await req(path+'?view=settings','GET',undefined,A.token,true,{},true),200,'Web BFF route remains available');
  const native=await read(A,{view:'settings'},'native bearer succeeds without BFF');
  assert.deepEqual(native,web);pass('Web and native share account session context and private settings');
 }
 await read(null,{view:'settings'},'session required',401);
 const settings={discoverable:true,mode:'invite',shareRead:false};
 for(const m of [A,B,C,D])await mutate(m,{action:'preferences',expectedVersion:0,preferences:settings},'enable contact '+m.handle);
 await mutate(A,{action:'start',handle:B.handle,context:'0'.repeat(64)},'stale session context refused',409);
 const AB=await mutate(A,{action:'start',handle:B.handle},'start consent invitation');
 const id=AB.conversationId;
 assert.ok(id);
 const repeated=await mutate(A,{action:'start',handle:B.handle},'start retry keeps conversation');
 assert.equal(repeated.conversationId,id);assert.equal(repeated.changed,false);
 await mutate(A,{action:'send',id,clientId:randomUUID(),text:'pending message'},'pending sender cannot send',403);
 await mutate(A,{action:'decide',id,accept:true},'sender cannot accept own request',403);
 const requests=await read(B,{view:'inbox',filter:'requests',q:'comm-fixture-a'},'recipient request inbox');
 assert.equal(requests.data.items[0].id,id);
 await mutate(B,{action:'decide',id,accept:true},'recipient accepts request');
 await read(C,{view:'thread',id},'third party cannot read thread',404);
 await mutate(C,{action:'send',id,clientId:randomUUID(),text:'intrude'},'third party cannot send',404);
 const messageId=randomUUID(),command={action:'send',id,clientId:messageId,text:'isolated private message'};
 const saved=await mutate(A,command,'save real message');
 const auditCount=async()=>Number((await db.query("SELECT count(*) FROM identity.audit WHERE account_id=$1 AND event='communication_message_saved'",[A.id])).rows[0].count);
 assert.equal(await auditCount(),1);pass('message and audit committed together');
 const retry=await mutate(A,command,'same UUID retries safely');
 assert.equal(retry.changed,false);assert.equal(retry.messageSeq,saved.messageSeq);assert.equal(await auditCount(),1);
 pass('retry creates neither duplicate message nor duplicate change audit');
 await mutate(A,{...command,text:'different'},'same UUID different body conflicts',409);
 const concurrentId=randomUUID();
 const concurrent=await Promise.all([mutate(A,{...command,clientId:concurrentId,text:'concurrent retry'},'concurrent send one'),mutate(A,{...command,clientId:concurrentId,text:'concurrent retry'},'concurrent send two')]);
 assert.equal(concurrent[0].messageSeq,concurrent[1].messageSeq);assert.deepEqual(concurrent.map(v=>v.changed).sort(),[false,true]);assert.equal(await auditCount(),2);
 pass('concurrent duplicate submission serializes once');
 const newest=await read(B,{view:'thread',id,limit:'1'},'bounded history page');
 assert.equal(newest.data.items.length,1);assert.ok(newest.data.nextBefore);
 const older=await read(B,{view:'thread',id,limit:'1',before:newest.data.nextBefore},'older history page');
 assert.equal(older.data.items[0].seq,saved.messageSeq);assert.equal(older.data.nextBefore,null);
 await mutate(B,{action:'read',id,through:newest.data.items[0].seq},'advance read watermark');
 const hiddenRead=await read(A,{view:'thread',id},'read status private by default');
 assert.ok(hiddenRead.data.items.every(m=>m.status==='saved'));
 await mutate(B,{action:'preferences',expectedVersion:1,preferences:{...settings,shareRead:true}},'consent to share read receipts');
 const visibleRead=await read(A,{view:'thread',id},'read status after explicit consent');
 assert.ok(visibleRead.data.items.every(m=>m.status==='read'));
 const AC=await mutate(A,{action:'start',handle:C.handle},'second invitation');
 const firstInbox=await read(A,{view:'inbox',limit:'1'},'first inbox page');
 assert.ok(firstInbox.data.nextCursor);
 const nextInbox=await read(A,{view:'inbox',limit:'1',cursor:firstInbox.data.nextCursor},'next inbox page');
 assert.notEqual(firstInbox.data.items[0].id,nextInbox.data.items[0].id);
 await mutate(C,{action:'decide',id:AC.conversationId,accept:false},'recipient declines request');
 const declined=await mutate(A,{action:'start',handle:C.handle},'declined invitation is not re-spammed');
 assert.equal(declined.changed,false);
 await mutate(D,{action:'preferences',expectedVersion:1,preferences:{...settings,mode:'closed'}},'set closed contact mode');
 await mutate(A,{action:'start',handle:D.handle},'closed mode blocks new contact',404);
 await mutate(A,{action:'preferences',expectedVersion:0,preferences:settings},'stale preference version conflicts',409);
 const rollbackClientId=randomUUID();
 const beforeMessages=Number((await db.query('SELECT count(*) FROM platform_communication.messages WHERE conversation_id=$1',[id])).rows[0].count);
 const beforeAudit=await auditCount();
 const beforeUpdated=(await db.query('SELECT updated_at::text FROM platform_communication.conversations WHERE id=$1',[id])).rows[0].updated_at;
 await db.query("CREATE FUNCTION public.communication_fixture_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.event='communication_message_saved' THEN RAISE EXCEPTION 'fixture audit failure'; END IF; RETURN NEW; END $$");
 await db.query('CREATE TRIGGER communication_fixture_audit_failure BEFORE INSERT ON identity.audit FOR EACH ROW EXECUTE FUNCTION public.communication_fixture_audit_failure()');
 await mutate(A,{...command,clientId:rollbackClientId,text:'must roll back'},'audit failure rejects mutation',503);
 assert.equal(Number((await db.query('SELECT count(*) FROM platform_communication.messages WHERE conversation_id=$1',[id])).rows[0].count),beforeMessages);
 assert.equal(await auditCount(),beforeAudit);
 assert.equal((await db.query('SELECT updated_at::text FROM platform_communication.conversations WHERE id=$1',[id])).rows[0].updated_at,beforeUpdated);
 pass('audit failure rolls back message and conversation timestamp');
 await db.query('DROP TRIGGER communication_fixture_audit_failure ON identity.audit');
 await db.query('DROP FUNCTION public.communication_fixture_audit_failure()');
 await mutate(A,{...command,clientId:rollbackClientId,text:'must roll back'},'same request succeeds after dependency recovery');
 assert.equal(await auditCount(),beforeAudit+1);
 await mutate(B,{action:'relationship',handle:A.handle,operation:'block'},'block contact');
 await mutate(A,{...command,clientId:randomUUID(),text:'blocked'},'blocked contact cannot send',403);
 const blockedHistory=await read(A,{view:'thread',id},'private history remains after block');
 assert.equal(blockedHistory.data.conversation.canSend,false);assert.ok(blockedHistory.data.items.every(m=>m.status==='saved'));
 await mutate(B,{action:'relationship',handle:A.handle,operation:'unblock'},'unblock contact');
 await mutate(A,{...command,clientId:randomUUID(),text:'not reopened'},'unblock does not silently reopen',403);
 const events=(await db.query("SELECT DISTINCT event FROM identity.audit WHERE event LIKE 'communication_%' ORDER BY event")).rows.map(r=>r.event);
 for(const event of ['communication_preferences_updated','communication_invitation_started','communication_invitation_accepted','communication_invitation_declined','communication_message_saved','communication_read_updated','communication_blocked','communication_unblocked'])assert.ok(events.includes(event),event);
 pass('privacy consent invitation message read and block actions audited');
 await assert.rejects(runtime.query('SELECT platform_communication.read($1,$2,$3::jsonb)',[A.id,B.session,'{"view":"settings"}']),e=>e.code==='42501');
 pass('runtime role cannot use another accounts session');
 await db.query('UPDATE identity.sessions SET revoked_at=clock_timestamp() WHERE id=$1',[A.session]);
 await assert.rejects(runtime.query('SELECT platform_communication.read($1,$2,$3::jsonb)',[A.id,A.session,'{"view":"settings"}']),e=>e.code==='42501');
 pass('transaction authorization rejects revoked session');
 await read(A,{view:'settings'},'HTTP revoked session rejected',401);
 await assert.rejects(runtime.query('INSERT INTO platform_communication.messages(conversation_id,sender_id,client_id,body) VALUES($1,$2,$3,$4)',[id,B.id,randomUUID(),'direct write']),e=>e.code==='42501');
 pass('runtime direct private table writes denied');
 if(process.env.PINU_COMMUNICATION_INTEROP==='1'){
  const nativeA=await member('native-a'),nativeB=await member('native-b');
  for(const m of [nativeA,nativeB])await mutate(m,{action:'preferences',expectedVersion:0,preferences:settings},'native fixture consent');
  const nativeThread=await mutate(nativeA,{action:'start',handle:nativeB.handle},'native fixture invitation');
  await mutate(nativeB,{action:'decide',id:nativeThread.conversationId,accept:true},'native fixture acceptance');
  writeFileSync('/handoff/native-fixture.json',JSON.stringify({base:nativeMode?nativeBase:base,conversationId:nativeThread.conversationId,accounts:[nativeA,nativeB]}),{mode:0o600});
  pass('native interop fixture saved to restricted handoff');
 }
 console.log('COMMUNICATION_HTTP_PASS count='+count+' transport='+(nativeMode?'native-bearer-without-bff':'web-bff')+' source=existing-communication-service no-external-mail no-production-data');
}finally{await Promise.all([runtime.end(),db.end()]);}
