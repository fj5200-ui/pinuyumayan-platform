import assert from "node:assert/strict";
import {readFile,writeFile} from "node:fs/promises";
import {randomUUID} from "node:crypto";
import pg from "pg";
import {passwordHash,newToken,newTotpSecret,encryptTotp,totp} from "../apps/api/src/identity-crypto.ts";
import {isWorkflowResult,isPayload,isPublicItem} from "../packages/platform-contract/content.ts";
import {isSearchResult} from "../packages/platform-contract/search.ts";
const secret=async name=>(await readFile("/fixture-secrets/"+name,"utf8")).trim();
const bff=await secret("bff"),owner=await secret("owner"),totpKey=Buffer.from(await secret("totp"),"hex");
const db=new pg.Client({host:"status-db",database:"pinu_status",user:"pinu_owner",password:owner});
const origin="http://r25-api:4281",base=origin+"/api/v1/identity";
let checked=0;
const pass=name=>{checked++;console.log("PASS "+name);};
async function req(path,{token,body,expected=200}={}){
 const headers={"x-pinu-bff-key":bff,accept:"application/json"};if(token)headers.authorization="Bearer "+token;
 if(body!==undefined)headers["content-type"]="application/json";
 const response=await fetch(base+path,{method:body===undefined?"GET":"POST",headers,body:body===undefined?undefined:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(12000)});
 assert.equal(response.status,expected,path);assert.match(response.headers.get("cache-control")??"",/private.*no-store/);return response.json();
}
async function open(account,id){const value=await req("/content/knowledge"+(id?"?id="+id:""),{token:account.token});assert.ok(isWorkflowResult(value));return value;}
async function action(account,doc,operation,extra={}){
 const value=await open(account,operation==="create"?undefined:doc.id);
 const body={context:value.context,id:doc.id,kind:"knowledge",action:operation,expectedVersion:operation==="create"?0:value.detail.version,note:"隔離驗證操作，非正式知識發布",...extra};
 const receipt=await req("/content/knowledge",{token:account.token,body});assert.equal(receipt.id,doc.id);doc.version=receipt.version;doc.revision=receipt.revision;return receipt;
}
function payload(title,overrides={}){
 return {title,indigenousTitle:"隔離字串 a'á",summary:"這份內容僅用於驗證使用說明功能，不代表正式文化或族語知識。",blocks:[{type:"heading",text:"操作前的確認"},{type:"paragraph",text:"這是隔離測試說明，請在測試環境檢查設定。"},{type:"heading",text:"仍需要協助"},{type:"paragraph",text:"可以使用問題回報入口。這是測試文字。"}],category:"platform",publisher:"隔離驗證工作區",villageLabel:"",tags:["隔離驗證"],sourceName:"專案工程測試資料",sourceUrl:null,license:"僅限隔離測試，非正式發布授權",featured:null,announcement:null,event:null,relatedEventId:null,knowledge:{format:"guide",functions:["search","preferences"],problemTypes:["how-to","troubleshooting"],keywords:["隔離操作詞","測試搜尋"],synonyms:["隔離替代稱呼"],appliesToVersion:"V2.9 隔離驗證",relatedIds:[],sectionIds:["section-before","section-body","section-more","section-contact"]},...overrides};
}
try{
 await db.connect();assert.equal(Number((await db.query("SELECT count(*) FROM identity.accounts")).rows[0].count),0);
 const accounts={};
 for(const name of ["editor","reviewer","publisher","otherEditor","member","otherMember"]){
  const staff=["editor","reviewer","publisher","otherEditor"].includes(name),identifier="r25-browser-"+name.toLowerCase()+"@validation.invalid",password=newToken(),seed=staff?newTotpSecret():null;
  const id=(await db.query("INSERT INTO identity.accounts(identifier,display_name,password_hash,totp_cipher) VALUES($1,$2,$3,$4) RETURNING id",[identifier,"隔離驗證 "+name,await passwordHash(password),seed?encryptTotp(seed,totpKey):null])).rows[0].id;
  await db.query("INSERT INTO identity.grants(account_id,role,scope) VALUES($1,'member','self')",[id]);
  if(staff)for(const role of name==="otherEditor"?["content-editor"]:["content-editor","content-reviewer","content-publisher"])await db.query("INSERT INTO identity.grants(account_id,role,scope) VALUES($1,$2,'knowledge')",[id,role]);
  accounts[name]={id,identifier,password,seed};
 }
 await db.end();
 for(const account of Object.values(accounts)){const login=await req("/login",{body:{identifier:account.identifier,password:account.password,...(account.seed?{otp:totp(account.seed).generate()}:{})}});assert.equal(login.identity.id,account.id);assert.equal(login.identity.validationOnly,true);account.token=login.token;}
 pass("six real isolated accounts login with existing password/TOTP authentication");
 const knowledge={};
 async function create(name,title,p){const doc={id:randomUUID(),slug:"r25-"+name.toLowerCase(),payload:p};assert.ok(isPayload(p,"knowledge"));await action(accounts.editor,doc,"create",{slug:doc.slug,payload:p});knowledge[name]=doc;return doc;}
 async function publish(doc){await action(accounts.editor,doc,"submit");await action(accounts.reviewer,doc,"approve",{rightsEvidence:"隔離fixture來源及範圍核對",cultureEvidence:"僅工程測試文字，不含實際文化知識"});await action(accounts.publisher,doc,"publish");}
 const faqPayload=payload("隔離驗證：如何回報使用問題？");faqPayload.knowledge.format="faq";faqPayload.category="account";faqPayload.knowledge.functions=["support"];faqPayload.knowledge.keywords=["隔離常見問題"];faqPayload.knowledge.synonyms=["隔離客服說明"];
 const faq=await create("publishedFaq",faqPayload.title,faqPayload);await publish(faq);
 const helpPayload=payload("隔離驗證：使用搜尋與閱讀設定");helpPayload.knowledge.relatedIds=[faq.id];
 const help=await create("publishedHelp",helpPayload.title,helpPayload);await publish(help);
 pass("two knowledge formats publish through separate owner, reviewer and publisher identities");
 const draftPayload=payload("隔離驗證：未發布私人修訂");draftPayload.summary="r25-private-draft-marker";draftPayload.knowledge.keywords=["r25-private-keyword"];draftPayload.knowledge.synonyms=["r25-private-synonym"];
 await create("draft",draftPayload.title,draftPayload);
 const withdrawnPayload=payload("隔離驗證：已下架說明");withdrawnPayload.knowledge.keywords=["r25-withdrawn-keyword"];withdrawnPayload.knowledge.synonyms=["r25-withdrawn-synonym"];
 const withdrawn=await create("withdrawn",withdrawnPayload.title,withdrawnPayload);await publish(withdrawn);await action(accounts.publisher,withdrawn,"withdraw");
 for(const doc of [help,faq]){const response=await fetch(origin+"/api/v1/content/knowledge/"+doc.slug,{redirect:"error"});assert.equal(response.status,200);assert.ok(isPublicItem(await response.json()));}
 for(const doc of [knowledge.draft,withdrawn])assert.equal((await fetch(origin+"/api/v1/content/knowledge/"+doc.slug,{redirect:"error"})).status,404);
 pass("published projection includes guide and FAQ, excludes drafts and withdrawn revisions");
 const searchResponse=await fetch(origin+"/api/v1/search/public?q=&kind=knowledge&dialect=all&sort=relevance&page=1&limit=20",{redirect:"error"});assert.equal(searchResponse.status,200);const search=await searchResponse.json();assert.ok(isSearchResult(search));assert.equal(search.schemaVersion,"1.1.0");assert.deepEqual(new Set(search.items.map(x=>x.id)),new Set([help.id,faq.id]));
 pass("real global search returns only the two published knowledge documents with schema 1.1.0");
 const clean=account=>({id:account.id,identifier:account.identifier,password:account.password,...(account.seed?{seed:account.seed}:{})});
 await writeFile("/fixture-secrets/browser-accounts.json",JSON.stringify({...Object.fromEntries(Object.entries(accounts).map(([name,a])=>[name,clean(a)])),knowledge}),{mode:0o600});
 console.log("TOTAL "+checked+"/"+checked+"; credentials remain in restricted fixture file");
}catch(error){console.error("FAIL "+(error instanceof Error?error.message:"unknown"));process.exitCode=1;try{await db.end();}catch{}}
