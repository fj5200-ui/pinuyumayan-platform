// EMS 受控郵件投遞（eng-14-02）：HTTP API 供應商鏈，零新增依賴，秘密一律來自 secret 檔。
// 投遞收據落 identity.mail_deliveries（收件者僅存 SHA-256 與網域，不存明文地址）。
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import type pg from "pg";
const PROVIDERS=["graph","brevo","mailjet","resend","log"] as const;
type Provider=typeof PROVIDERS[number];
export type MailPurpose="register-otp"|"register-welcome"|"recovery-otp"|"sensitive-verify";
export type DeliveryResult={provider:Provider;status:"accepted"|"rejected"|"failed"|"skipped";messageId?:string;errorCode?:string};
const isProvider=(x:unknown):x is Provider=>typeof x==="string"&&(PROVIDERS as readonly string[]).includes(x);
const recipientHash=(recipient:string)=>createHash("sha256").update("pinu-mail-recipient-v1|"+recipient).digest("hex");
const recipientDomain=(recipient:string)=>recipient.slice(recipient.indexOf("@")+1);
async function readSecret(path:string|undefined):Promise<string|null>{if(!path)return null;try{const v=(await readFile(path,"utf8")).trim();return v.length>0?v:null;}catch{return null;}}
export function providerChain():Provider[]{const raw=process.env.MAIL_PROVIDERS;if(!raw)return ["log"];const list=raw.split(",").map(x=>x.trim()).filter(isProvider);return list.length?list:["log"];}
type Message={purpose:MailPurpose;recipient:string;subject:string;text:string;requestId:string};
type Attempt=(m:Message)=>Promise<{ok:boolean;messageId?:string;errorCode?:string;permanent?:boolean}>;
async function graphToken(tenant:string,id:string,secret:string):Promise<string>{
 const r=await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`,{method:"POST",signal:AbortSignal.timeout(8000),headers:{"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"client_credentials",client_id:id,client_secret:secret,scope:"https://graph.microsoft.com/.default"})});
 if(!r.ok)throw Error("graph_token");
 const j=await r.json() as {access_token?:string};if(typeof j.access_token!=="string")throw Error("graph_token_shape");return j.access_token;
}
const graph:Attempt=async m=>{
 const [tenant,id,secret,sender]=await Promise.all([readSecret(process.env.MAIL_GRAPH_TENANT_FILE),readSecret(process.env.MAIL_GRAPH_CLIENT_ID_FILE),readSecret(process.env.MAIL_GRAPH_CLIENT_SECRET_FILE),readSecret(process.env.MAIL_GRAPH_SENDER_FILE)]);
 if(!tenant||!id||!secret||!sender)throw Object.assign(Error("missing_secret"),{code:"MISSING_SECRET"});
 const token=await graphToken(tenant,id,secret);
 const r=await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(sender)}/sendMail`,{method:"POST",signal:AbortSignal.timeout(10000),headers:{authorization:`Bearer ${token}`,"content-type":"application/json"},body:JSON.stringify({message:{subject:m.subject,body:{contentType:"Text",content:m.text},toRecipients:[{emailAddress:{address:m.recipient}}]},saveToSentItems:false})});
 if(r.status===202)return {ok:true,messageId:r.headers.get("request-id")??undefined};
 if(r.status===401||r.status===403)throw Object.assign(Error("graph_auth"),{code:"AUTH"});
 const j=await r.json().catch(()=>({})) as {error?:{code?:string}};
 return {ok:false,errorCode:j.error?.code??"GRAPH_REJECTED",permanent:true};
};
const brevo:Attempt=async m=>{
 const key=await readSecret(process.env.MAIL_BREVO_API_KEY_FILE);const sender=await readSecret(process.env.MAIL_BREVO_SENDER_FILE);
 if(!key||!sender)throw Object.assign(Error("missing_secret"),{code:"MISSING_SECRET"});
 const r=await fetch("https://api.brevo.com/v3/smtp/email",{method:"POST",signal:AbortSignal.timeout(10000),headers:{"api-key":key,"content-type":"application/json",accept:"application/json"},body:JSON.stringify({sender:{email:sender},to:[{email:m.recipient}],subject:m.subject,textContent:m.text})});
 const j=await r.json().catch(()=>({})) as {messageId?:string;code?:string;message?:string};
 if(r.status===201)return {ok:true,messageId:typeof j.messageId==="string"?j.messageId:undefined};
 if(r.status===401)throw Object.assign(Error("brevo_auth"),{code:"AUTH"});
 return {ok:false,errorCode:(typeof j.code==="string"?j.code:"BREVO_REJECTED")+(r.status===429?"_RATE":"")};
};
const mailjet:Attempt=async m=>{
 const key=await readSecret(process.env.MAIL_MAILJET_KEY_FILE);const secret=await readSecret(process.env.MAIL_MAILJET_SECRET_FILE);const sender=await readSecret(process.env.MAIL_MAILJET_SENDER_FILE);
 if(!key||!secret||!sender)throw Object.assign(Error("missing_secret"),{code:"MISSING_SECRET"});
 const auth=Buffer.from(key+":"+secret).toString("base64");
 const r=await fetch("https://api.mailjet.com/v3.1/send",{method:"POST",signal:AbortSignal.timeout(10000),headers:{authorization:`Basic ${auth}`,"content-type":"application/json"},body:JSON.stringify({Messages:[{From:{Email:sender},To:[{Email:m.recipient}],Subject:m.subject,TextPart:m.text}]})});
 const j=await r.json().catch(()=>({})) as {Messages?:{Status?:string;To?:{MessageID?:string|number}[]}[]};
 const first=j.Messages?.[0];
 if(r.status===200&&first?.Status==="success")return {ok:true,messageId:first.To?.[0]?.MessageID!==undefined?String(first.To[0].MessageID):undefined};
 if(r.status===401)throw Object.assign(Error("mailjet_auth"),{code:"AUTH"});
 return {ok:false,errorCode:"MAILJET_REJECTED"+(r.status===429?"_RATE":"")};
};
const resend:Attempt=async m=>{
 const key=await readSecret(process.env.MAIL_RESEND_API_KEY_FILE);const sender=await readSecret(process.env.MAIL_RESEND_SENDER_FILE);
 if(!key||!sender)throw Object.assign(Error("missing_secret"),{code:"MISSING_SECRET"});
 const r=await fetch("https://api.resend.com/emails",{method:"POST",signal:AbortSignal.timeout(10000),headers:{authorization:`Bearer ${key}`,"content-type":"application/json"},body:JSON.stringify({from:sender,to:[m.recipient],subject:m.subject,text:m.text})});
 const j=await r.json().catch(()=>({})) as {id?:string;name?:string;message?:string};
 if(r.status===200&&typeof j.id==="string")return {ok:true,messageId:j.id};
 if(r.status===401||r.status===403)throw Object.assign(Error("resend_auth"),{code:"AUTH"});
 return {ok:false,errorCode:"RESEND_REJECTED"+(r.status===429?"_RATE":"")};
};
const log:Attempt=async()=>({ok:false,errorCode:"NO_DELIVERY_PROVIDER"});
const ADAPTERS:Record<Provider,Attempt>={graph,brevo,mailjet,resend,log};
export async function deliverMail(db:Pick<pg.Pool,"query">,m:Message):Promise<DeliveryResult>{
 const record=async(r:DeliveryResult)=>{await db.query("INSERT INTO identity.mail_deliveries(purpose,recipient_hash,recipient_domain,provider,status,message_id,error_code,request_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",[m.purpose,recipientHash(m.recipient),recipientDomain(m.recipient),r.provider,r.status,r.messageId??null,r.errorCode??null,m.requestId]);return r;};
 for(const provider of providerChain()){
  if(provider==="log"){await record({provider,status:"skipped",errorCode:"NO_DELIVERY_PROVIDER"});continue;}
  try{const a=await ADAPTERS[provider](m);const r:DeliveryResult=a.ok?{provider,status:"accepted",messageId:a.messageId}:{provider,status:"rejected",errorCode:a.errorCode};await record(r);if(a.ok)return r;if(a.permanent)continue;}
  catch(e){const code=(e as {code?:string}).code;const r:DeliveryResult={provider,status:code==="MISSING_SECRET"?"skipped":"failed",errorCode:code??((e as Error).name==="TimeoutError"?"TIMEOUT":"PROVIDER_ERROR")};await record(r);}
 }
 const r:DeliveryResult={provider:"log",status:"failed",errorCode:"ALL_PROVIDERS_FAILED"};return record(r);
}
