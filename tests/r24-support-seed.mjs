import assert from "node:assert/strict";
import {readFile,writeFile} from "node:fs/promises";
import {randomUUID} from "node:crypto";
import pg from "pg";
import {passwordHash,newToken,newTotpSecret,encryptTotp,totp} from "../apps/api/src/identity-crypto.ts";
import {isSupportEnvelope,parseSupportQuery,isSupportReceipt} from "../packages/platform-contract/support.ts";
import {isNotificationInbox,parseNotificationQuery} from "../packages/platform-contract/notifications.ts";
const secret=async name=>(await readFile("/fixture-secrets/"+name,"utf8")).trim();
const bff=await secret("bff"),owner=await secret("owner"),totpKey=Buffer.from(await secret("totp"),"hex");
const db=new pg.Client({host:"status-db",database:"pinu_status",user:"pinu_owner",password:owner});
const base="http://r24-api:4281/api/v1/identity";
let checked=0;
const pass=name=>{checked++;console.log("PASS "+name);};
async function req(path,{method="GET",token,body,expected=200}={}){
 const headers={"x-pinu-bff-key":bff,accept:"application/json"};
 if(token)headers.authorization="Bearer "+token;
 if(body!==undefined)headers["content-type"]="application/json";
 const r=await fetch(base+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(12000)});
 assert.equal(r.status,expected,path);assert.match(r.headers.get("cache-control")??"",/private.*no-store/);return r.json();
}
async function get(a,q="view=mine",expected=200){
 const v=await req("/member/support?"+q,{token:a.token,expected});
 if(expected===200){assert.ok(isSupportEnvelope(v,parseSupportQuery(Object.fromEntries(new URLSearchParams(q)))));a.context=v.context;}
 return v.data;
}
async function act(a,c){const body={...c,context:a.context};const v=await req("/member/support",{method:"POST",token:a.token,body});assert.ok(isSupportReceipt(v,body));return v;}
async function inbox(a){const query=parseNotificationQuery({filter:"support",limit:"50"});const v=await req("/member/notifications?filter=support&limit=50",{token:a.token});assert.ok(isNotificationInbox(v,query));return v;}
try{
 await db.connect();assert.equal(Number((await db.query("SELECT count(*) FROM identity.accounts")).rows[0].count),0);
 const accounts=[];
 for(const name of ["member","other","staff"]){
  const identifier="r24-browser-"+name+"@validation.invalid",password=newToken(),seed=name==="staff"?newTotpSecret():null;
  const id=(await db.query("INSERT INTO identity.accounts(identifier,display_name,password_hash,totp_cipher) VALUES($1,$2,$3,$4) RETURNING id",[identifier,"隔離測試 "+name,await passwordHash(password),seed?encryptTotp(seed,totpKey):null])).rows[0].id;
  await db.query("INSERT INTO identity.grants(account_id,role,scope) VALUES($1,'member','self')",[id]);
  if(seed)await db.query("INSERT INTO identity.grants(account_id,role,scope) VALUES($1,'support-agent','support')",[id]);
  accounts.push({id,identifier,password,seed});
 }
 await db.end();
 for(const a of accounts){const login=await req("/login",{method:"POST",body:{identifier:a.identifier,password:a.password,...(a.seed?{otp:totp(a.seed).generate()}: {})}});assert.equal(login.identity.id,a.id);assert.equal(login.identity.validationOnly,true);a.token=login.token;await get(a);}
 pass("actual isolated password member and TOTP support-agent login");
 const [member,other,staff]=accounts;
 const id=randomUUID(),create={view:"mine",action:"create",id,opId:randomUUID(),expectedVersion:0,category:"language",subject:"隔離瀏覽器測試案件",body:"這是驗證專用案件，並非真實族語回饋。",detail:"南王",reference:null,source:null,consent:true};
 let version=(await act(member,create)).version;
 assert.equal((await act(member,create)).changed,false);
 await get(other,"view=mine&id="+id,404);
 await get(staff,"view=queue&id="+id);
 const command=(view,action,extra={})=>({view,action,id,opId:randomUUID(),expectedVersion:version,...extra});
 version=(await act(staff,command("queue","claim",{priority:"important"}))).version;
 version=(await act(staff,command("queue","note",{message:"僅供承辦的隔離測試備註"}))).version;
 assert.equal((await inbox(member)).total,0);assert.equal((await inbox(staff)).total,0);
 pass("claim and internal note produce no public notification");
 for(let n=1;n<=22;n++)version=(await act(staff,command("queue","reply",{message:"隔離測試回覆 "+n,nextState:"processing"}))).version;
 const before=await inbox(member);assert.equal(before.total,22);assert.equal(before.items.length,22);
 assert.ok(before.items.every(x=>x.target.kind==="support-case"&&x.target.id===id));
 assert.ok(!JSON.stringify(before).includes("隔離測試回覆"));assert.ok(!JSON.stringify(before).includes("僅供承辦"));
 assert.equal((await inbox(other)).total,0);
 pass("22 real support events are private to owner and contain no case bodies");
 version=(await act(member,command("mine","reply",{message:"會員補充，僅供隔離驗證",nextState:null}))).version;
 const assigned=await inbox(staff);assert.equal(assigned.total,1);assert.equal(assigned.items[0].target.kind,"support-queue");
 pass("member supplement notifies only assigned support-agent");
 const clean=a=>({identifier:a.identifier,password:a.password,...(a.seed?{seed:a.seed}:{})});
 await writeFile("/fixture-secrets/browser-accounts.json",JSON.stringify({member:clean(member),other:clean(other),staff:clean(staff),caseId:id}),{mode:0o600});
 console.log("TOTAL "+checked+"/"+checked+"; browser fixture prepared without emitting credentials");
}catch(e){console.error("FAIL "+(e instanceof Error?e.message:"unknown"));process.exitCode=1;try{await db.end();}catch{}}
