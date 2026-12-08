import {parseNotificationQuery} from "./notification-query.ts";import {GENERATION} from "./status.ts";
export const AUTH_VERSION="1.0.0";
export const ROLES=["member","content-editor","content-reviewer","content-publisher","system-operator","support-agent"] as const;
export type Role=typeof ROLES[number];
export type Level="password"|"totp"|"passkey";
export type Grant={role:Role;scope:"self"|"home"|"news"|"events"|"knowledge"|"social"|"system"|"support"};
export type Permission="member.read"|"cms.collaboration.read"|"cms.system.read";
export type Identity={id:string;displayName:string;level:Level;grants:Grant[];expiresAt:string;validationOnly:true};
export type SessionItem={id:string;current:boolean;createdAt:string;lastSeenAt:string;expiresAt:string;level:Level;deviceLabel:string|null};
const rec=(x:unknown):x is Record<string,unknown>=>typeof x==="object"&&x!==null&&!Array.isArray(x);
const exact=(x:Record<string,unknown>,k:string[])=>Object.keys(x).length===k.length&&k.every(y=>Object.hasOwn(x,y));
export const isUuid=(s:unknown):s is string=>typeof s==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s);
export const isToken=(s:unknown):s is string=>typeof s==="string"&&/^[A-Za-z0-9_-]{43}$/.test(s);
const iso=(s:unknown):s is string=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(s)&&Number.isFinite(Date.parse(s));
const levels:Level[]=["password","totp","passkey"];
export function isGrant(x:unknown):x is Grant{return rec(x)&&exact(x,["role","scope"])&&((x.role==="member"&&x.scope==="self")||(typeof x.role==="string"&&typeof x.scope==="string"&&["content-editor","content-reviewer","content-publisher"].includes(x.role)&&["home","news","events","knowledge"].includes(x.scope))||(x.role==="content-reviewer"&&x.scope==="social")||(x.role==="system-operator"&&x.scope==="system")||(x.role==="support-agent"&&x.scope==="support"));}
export function allows(grants:Grant[],level:Level,permission:Permission,scope:string):boolean{
 if(permission==="member.read")return scope==="self"&&grants.some(g=>g.role==="member"&&g.scope==="self");
 if(level!=="totp"&&level!=="passkey")return false;
 if(permission==="cms.collaboration.read"&&scope==="support")return grants.some(g=>g.role==="support-agent"&&g.scope==="support");
 if(permission==="cms.collaboration.read"&&scope==="social")return grants.some(g=>g.role==="content-reviewer"&&g.scope==="social");
 if(permission==="cms.collaboration.read")return ["home","news","events","knowledge"].includes(scope)&&grants.some(g=>g.scope===scope&&(g.role==="content-editor"||g.role==="content-reviewer"||g.role==="content-publisher"));
 if(permission==="cms.system.read")return scope==="system"&&grants.some(g=>g.scope===scope&&g.role==="system-operator");
 return false;
}
export function isIdentity(x:unknown):x is Identity{return rec(x)&&exact(x,["id","displayName","level","grants","expiresAt","validationOnly"])&&isUuid(x.id)&&typeof x.displayName==="string"&&x.displayName.length>0&&x.displayName.length<=80&&levels.includes(x.level as Level)&&Array.isArray(x.grants)&&x.grants.length<=16&&x.grants.every(isGrant)&&iso(x.expiresAt)&&x.validationOnly===true;}
export function isSessionItems(x:unknown):x is SessionItem[]{return Array.isArray(x)&&x.length<=20&&x.every(v=>rec(v)&&exact(v,["id","current","createdAt","lastSeenAt","expiresAt","level","deviceLabel"])&&isUuid(v.id)&&typeof v.current==="boolean"&&iso(v.createdAt)&&iso(v.lastSeenAt)&&iso(v.expiresAt)&&levels.includes(v.level as Level)&&(v.deviceLabel===null||typeof v.deviceLabel==="string"&&v.deviceLabel.length>=1&&v.deviceLabel.length<=40));}
export const RETURN_ROUTES=["/","/member","/member/devices","/member/profile","/member/profile/preview","/member/privacy","/member/collections","/notifications","/cms/collaboration","/cms/system","/cms/search","/cms/home-config","/cms/news","/cms/events","/support/status","/preferences/appearance","/preferences/notifications","/messages","/messages/requests","/community/mine","/member/blocked","/preferences/messages","/community","/cms/community","/community/reports","/cms/community/reports","/support","/support/contact","/support/cases","/cms/support","/cms/knowledge","/support/help","/support/faq"] as const;
export function safeReturnTo(s:unknown):string{
 if(typeof s!=="string")return "/member";
 if((RETURN_ROUTES as readonly string[]).includes(s))return s;
 if(/^\/support\/help\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s)&&s.slice("/support/help/".length).length<=100)return s;
 if(s.startsWith("/cms/knowledge?")){
  const q=new URLSearchParams(s.slice("/cms/knowledge?".length));
  if([...q.keys()].length===1&&q.getAll("id").length===1&&isUuid(q.get("id")))return "/cms/knowledge?id="+q.get("id");
  return "/member";
 }
 if(s.length>512||!s.startsWith("/notifications?")||s.includes("#")||s.includes("\\"))return "/member";
 const params=new URLSearchParams(s.slice("/notifications?".length));
 if([...params.keys()].some(key=>!["filter","cursor"].includes(key)||params.getAll(key).length!==1))return "/member";
 const q=parseNotificationQuery({...Object.fromEntries(params),limit:"20"});
 if(!q)return "/member";
 const query=new URLSearchParams({...(q.filter!=="all"?{filter:q.filter}:{}),...(q.cursor?{cursor:q.cursor}:{})}).toString();
 return "/notifications"+(query?"?"+query:"");
}
export type LoginInput={identifier:string;password:string;otp?:string}|{identifier:string;recoveryCode:string};
export function isLoginInput(v:unknown):v is LoginInput{
 if(!rec(v))return false;
 if(exact(v,["identifier","recoveryCode"]))return typeof v.identifier==="string"&&v.identifier.length<=120&&/^[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9.-]+\.[a-z]{2,}$/i.test(v.identifier)&&isRecoveryCodeFormat(v.recoveryCode);
 if(exact(v,["identifier","password"])||exact(v,["identifier","password","otp"]))return typeof v.identifier==="string"&&v.identifier.length<=120&&/^[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9.-]+\.[a-z]{2,}$/i.test(v.identifier)&&typeof v.password==="string"&&v.password.length>=12&&v.password.length<=128&&(v.otp===undefined||typeof v.otp==="string"&&/^\d{6}$/.test(v.otp));
 return false;
}
export const isRevokeInput=(v:unknown):v is {sessionId:string}=>rec(v)&&exact(v,["sessionId"])&&isUuid(v.sessionId);
export type CmsOverview={space:"collaboration"|"system";identity:Identity;records:{name:string;value:number}[];configurationRevision:number;homeRevision:number};
export function isCmsOverview(v:unknown):v is CmsOverview{return rec(v)&&exact(v,["space","identity","records","configurationRevision","homeRevision"])&&["collaboration","system"].includes(String(v.space))&&isIdentity(v.identity)&&typeof v.configurationRevision==="number"&&Number.isSafeInteger(v.configurationRevision)&&v.configurationRevision>0&&typeof v.homeRevision==="number"&&Number.isSafeInteger(v.homeRevision)&&v.homeRevision>0&&Array.isArray(v.records)&&v.records.length<=10&&v.records.every(r=>rec(r)&&exact(r,["name","value"])&&typeof r.name==="string"&&r.name.length<=80&&typeof r.value==="number"&&Number.isSafeInteger(r.value)&&r.value>=0);}
// A private CMS response must match the requested work space and its granted scope.
export function isCmsOverviewForSpace(v:unknown,space:CmsOverview["space"]):v is CmsOverview{
 if(!isCmsOverview(v)||v.space!==space)return false;
 const {identity,records}=v;
 const allowed=space==="system"?allows(identity.grants,identity.level,"cms.system.read","system"):
 ["home","news","events","knowledge","social","support"].some(scope=>allows(identity.grants,identity.level,"cms.collaboration.read",scope));
 const expected=space==="system"?"最近十分鐘實際監測紀錄":"已核定公開首頁圖片";
 return allowed&&records.length===1&&records[0].name===expected;
}
export const identitySchema={type:"object",additionalProperties:false,required:["id","displayName","level","grants","expiresAt","validationOnly"],properties:{id:{type:"string",format:"uuid"},displayName:{type:"string",maxLength:80},level:{enum:levels},grants:{type:"array",maxItems:16,items:{type:"object",additionalProperties:false,required:["role","scope"],properties:{role:{enum:[...ROLES]},scope:{enum:["self","home","news","events","knowledge","social","system","support"]}}}},expiresAt:{type:"string",format:"date-time"},validationOnly:{const:true}}} as const;
// 註冊與 Email OTP 契約（eng-14-02）
export type RegisterInput={identifier:string;password:string;displayName:string;acceptTerms:boolean};
export type OtpResendInput={identifier:string};
export type OtpVerifyInput={identifier:string;code:string};
export type RegisterStarted={schemaVersion:"1.0.0";generation:typeof GENERATION;resendAfter:number};
export type OtpResendState=RegisterStarted;
export type RegisterVerified={schemaVersion:"1.0.0";generation:typeof GENERATION;verified:true};
export const isEmailIdentifier=(x:unknown):x is string=>typeof x==="string"&&x.length<=120&&/^[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9.-]+\.[a-z]{2,}$/i.test(x)&&x===x.toLowerCase();
const plainName=(x:unknown):x is string=>typeof x==="string"&&x.length>=1&&x.length<=80&&x===x.trim()&&!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(x);
export function isRegisterInput(v:unknown):v is RegisterInput{
 if(!rec(v)||!exact(v,["identifier","password","displayName","acceptTerms"]))return false;
 return isEmailIdentifier(v.identifier)&&typeof v.password==="string"&&v.password.length>=12&&v.password.length<=128&&plainName(v.displayName)&&v.acceptTerms===true;
}
export function isOtpResendInput(v:unknown):v is OtpResendInput{
 if(!rec(v)||!exact(v,["identifier"]))return false;
 return isEmailIdentifier(v.identifier);
}
export function isOtpVerifyInput(v:unknown):v is OtpVerifyInput{
 if(!rec(v)||!exact(v,["identifier","code"]))return false;
 return isEmailIdentifier(v.identifier)&&typeof v.code==="string"&&/^\d{6}$/.test(v.code);
}
export function isRegisterStarted(v:unknown):v is RegisterStarted{
 return rec(v)&&exact(v,["schemaVersion","generation","resendAfter"])&&v.schemaVersion==="1.0.0"&&v.generation===GENERATION&&typeof v.resendAfter==="number"&&Number.isSafeInteger(v.resendAfter)&&v.resendAfter>=30&&v.resendAfter<=600;
}
export function isRegisterVerified(v:unknown):v is RegisterVerified{
 return rec(v)&&exact(v,["schemaVersion","generation","verified"])&&v.schemaVersion==="1.0.0"&&v.generation===GENERATION&&v.verified===true;
}
// 復原碼、敏感重新驗證與裝置標記契約（eng-14-03）
export const RECOVERY_CODE_ALPHABET="23456789ABCDEFGHJKMNPQRSTUVWXYZ" as const;
export type StepUpPurpose="device-approve"|"profile-privacy"|"passkey-manage"|"recovery-view";
export type StepUpInput={password:string;purpose:StepUpPurpose};
export type StepUpReceipt={schemaVersion:"1.0.0";generation:typeof GENERATION;token:string;expiresIn:number};
export type RecoveryStatus={schemaVersion:"1.0.0";generation:typeof GENERATION;remaining:number;generatedAt:string|null};
export type RecoveryCodesReceipt={schemaVersion:"1.0.0";generation:typeof GENERATION;codes:string[]};
export type SessionLabelInput={sessionId:string;label:string};
const STEP_UP_PURPOSES=["device-approve","profile-privacy","passkey-manage","recovery-view"] as const;
export const isStepUpPurpose=(x:unknown):x is StepUpPurpose=>typeof x==="string"&&(STEP_UP_PURPOSES as readonly string[]).includes(x);
export const normalizeRecoveryCode=(x:string)=>x.toUpperCase().replace(/[^A-Z0-9]/g,"");
export const isRecoveryCodeFormat=(x:unknown):x is string=>typeof x==="string"&&(x.length===8||x.length===9)&&/^[2-9A-HJKMNP-Z]{4}-?[2-9A-HJKMNP-Z]{4}$/i.test(x)&&[...normalizeRecoveryCode(x)].every(c=>RECOVERY_CODE_ALPHABET.includes(c));
export function isStepUpInput(v:unknown):v is StepUpInput{
 if(!rec(v)||!exact(v,["password","purpose"]))return false;
 return typeof v.password==="string"&&v.password.length>=12&&v.password.length<=128&&isStepUpPurpose(v.purpose);
}
export function isStepUpReceipt(v:unknown):v is StepUpReceipt{
 return rec(v)&&exact(v,["schemaVersion","generation","token","expiresIn"])&&v.schemaVersion==="1.0.0"&&v.generation===GENERATION&&isToken(v.token)&&typeof v.expiresIn==="number"&&Number.isSafeInteger(v.expiresIn)&&v.expiresIn>=60&&v.expiresIn<=600;
}
export function isRecoveryStatus(v:unknown):v is RecoveryStatus{
 return rec(v)&&exact(v,["schemaVersion","generation","remaining","generatedAt"])&&v.schemaVersion==="1.0.0"&&v.generation===GENERATION&&typeof v.remaining==="number"&&Number.isSafeInteger(v.remaining)&&v.remaining>=0&&v.remaining<=10&&(v.generatedAt===null||(typeof v.generatedAt==="string"&&Number.isFinite(Date.parse(v.generatedAt))));
}
export function isRecoveryCodesReceipt(v:unknown):v is RecoveryCodesReceipt{
 return rec(v)&&exact(v,["schemaVersion","generation","codes"])&&v.schemaVersion==="1.0.0"&&v.generation===GENERATION&&Array.isArray(v.codes)&&v.codes.length===10&&v.codes.every(c=>typeof c==="string"&&c.length===9&&/^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/.test(c));
}
export function isSessionLabelInput(v:unknown):v is SessionLabelInput{
 if(!rec(v)||!exact(v,["sessionId","label"]))return false;
 return isUuid(v.sessionId)&&typeof v.label==="string"&&v.label.length>=1&&v.label.length<=40&&v.label===v.label.trim()&&!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(v.label);
}

export type PasskeyOptionsReceipt={schemaVersion:"1.0.0";generation:string;purpose:"register"|"login";challenge:string;rpId:string;timeout:number};
const PASSKEY_OPTIONS_KEYS=["schemaVersion","generation","purpose","challenge","rpId","timeout"];
export function isPasskeyOptionsReceipt(v:unknown):v is PasskeyOptionsReceipt{
 if(typeof v!=="object"||v===null)return false;const x=v as Record<string,unknown>;
 if(Object.keys(x).some(k=>!PASSKEY_OPTIONS_KEYS.includes(k)))return false;
 return x.schemaVersion==="1.0.0"&&typeof x.generation==="string"&&x.generation.length>0
  &&(x.purpose==="register"||x.purpose==="login")&&typeof x.challenge==="string"&&x.challenge.length>=32
  &&typeof x.rpId==="string"&&x.rpId.length>0&&typeof x.timeout==="number"&&x.timeout>=30000;
}
export type PasskeyRegisteredReceipt={schemaVersion:"1.0.0";generation:string;status:"registered";credentialId:string;deviceLabel:string|null};
const PASSKEY_REGISTERED_KEYS=["schemaVersion","generation","status","credentialId","deviceLabel"];
export function isPasskeyRegisteredReceipt(v:unknown):v is PasskeyRegisteredReceipt{
 if(typeof v!=="object"||v===null)return false;const x=v as Record<string,unknown>;
 if(Object.keys(x).some(k=>!PASSKEY_REGISTERED_KEYS.includes(k)))return false;
 return x.schemaVersion==="1.0.0"&&typeof x.generation==="string"&&x.generation.length>0
  &&x.status==="registered"&&typeof x.credentialId==="string"&&x.credentialId.length>=32
  &&(x.deviceLabel===null||typeof x.deviceLabel==="string");
}
export type PasskeyLoginReceipt={schemaVersion:"1.0.0";generation:string;level:"passkey";token:string;expiresIn:number};
const PASSKEY_LOGIN_KEYS=["schemaVersion","generation","level","token","expiresIn"];
export function isPasskeyLoginReceipt(v:unknown):v is PasskeyLoginReceipt{
 if(typeof v!=="object"||v===null)return false;const x=v as Record<string,unknown>;
 if(Object.keys(x).some(k=>!PASSKEY_LOGIN_KEYS.includes(k)))return false;
 return x.schemaVersion==="1.0.0"&&typeof x.generation==="string"&&x.generation.length>0
  &&x.level==="passkey"&&typeof x.token==="string"&&x.token.length>=43&&x.token.length<=256
  &&typeof x.expiresIn==="number"&&x.expiresIn>=900;
}
export type DeviceEntry={id:string;kind:"request"|"passkey";label:string;status:"pending"|"approved"|"denied"|"revoked"|"active";requestedAt:string;lastUsedAt:string|null};
const DEVICE_ENTRY_KEYS=["id","kind","label","status","requestedAt","lastUsedAt"];
export type DeviceListReceipt={schemaVersion:"1.0.0";generation:string;devices:DeviceEntry[]};
const DEVICE_LIST_KEYS=["schemaVersion","generation","devices"];
export function isDeviceListReceipt(v:unknown):v is DeviceListReceipt{
 if(typeof v!=="object"||v===null)return false;const x=v as Record<string,unknown>;
 if(Object.keys(x).some(k=>!DEVICE_LIST_KEYS.includes(k)))return false;
 if(x.schemaVersion!=="1.0.0"||typeof x.generation!=="string"||x.generation.length>0===false)return false;
 if(!Array.isArray(x.devices))return false;
 return x.devices.every(d=>{if(typeof d!=="object"||d===null)return false;const e=d as Record<string,unknown>;
  if(Object.keys(e).some(k=>!DEVICE_ENTRY_KEYS.includes(k)))return false;
  return typeof e.id==="string"&&e.id.length>0&&(e.kind==="request"||e.kind==="passkey")
   &&typeof e.label==="string"&&["pending","approved","denied","revoked","active"].includes(String(e.status))
   &&typeof e.requestedAt==="string"&&(e.lastUsedAt===null||typeof e.lastUsedAt==="string");});
}
export type DeviceDecisionReceipt={schemaVersion:"1.0.0";generation:string;deviceId:string;status:"approved"|"denied"|"revoked"};
const DEVICE_DECISION_KEYS=["schemaVersion","generation","deviceId","status"];
export function isDeviceDecisionReceipt(v:unknown):v is DeviceDecisionReceipt{
 if(typeof v!=="object"||v===null)return false;const x=v as Record<string,unknown>;
 if(Object.keys(x).some(k=>!DEVICE_DECISION_KEYS.includes(k)))return false;
 return x.schemaVersion==="1.0.0"&&typeof x.generation==="string"&&x.generation.length>0
  &&typeof x.deviceId==="string"&&x.deviceId.length>0
  &&(x.status==="approved"||x.status==="denied"||x.status==="revoked");
}
const DEVICE_LABEL_KEYS=["label"];
export function isDeviceLabelInput(v:unknown):v is {label:string}{
 if(typeof v!=="object"||v===null)return false;const x=v as Record<string,unknown>;
 if(Object.keys(x).some(k=>!DEVICE_LABEL_KEYS.includes(k)))return false;
 return typeof x.label==="string"&&x.label.length>=1&&x.label.length<=120;
}
const DEVICE_ACTION_KEYS=["stepUpToken"];
export function isDeviceActionInput(v:unknown):v is {stepUpToken:string}{
 if(typeof v!=="object"||v===null)return false;const x=v as Record<string,unknown>;
 if(Object.keys(x).some(k=>!DEVICE_ACTION_KEYS.includes(k)))return false;
 return typeof x.stepUpToken==="string"&&x.stepUpToken.length>=43&&x.stepUpToken.length<=256;
}
const PASSKEY_LOGIN_INPUT_KEYS=["identifier","credential"];
const PASSKEY_CRED_KEYS=["id","rawId","type","response"];
// 登入斷言採真實驗證器形狀（WebAuthn L3 AuthenticationResponseJSON）：
// authenticatorData+signature 為必要欄位；attestationObject 僅屬註冊回應，不得出現在登入斷言。
const PASSKEY_RESP_KEYS=["clientDataJSON","authenticatorData","signature","userHandle"];
export function isPasskeyLoginInput(v:unknown):v is {identifier:string;credential:{id:string;rawId:string;type:string;response:{clientDataJSON:string;authenticatorData:string;signature:string;userHandle:string|null}}}{
 if(typeof v!=="object"||v===null)return false;const x=v as Record<string,unknown>;
 if(Object.keys(x).some(k=>!PASSKEY_LOGIN_INPUT_KEYS.includes(k)))return false;
 if(typeof x.identifier!=="string"||x.identifier.length<3||x.identifier.length>254)return false;
 const c=x.credential;if(typeof c!=="object"||c===null)return false;const cr=c as Record<string,unknown>;
 if(Object.keys(cr).some(k=>!PASSKEY_CRED_KEYS.includes(k)))return false;
 if(typeof cr.id!=="string"||cr.id.length===0||typeof cr.rawId!=="string"||cr.rawId.length===0||cr.type!=="public-key")return false;
 const rs=cr.response;if(typeof rs!=="object"||rs===null)return false;const rp=rs as Record<string,unknown>;
 if(Object.keys(rp).some(k=>!PASSKEY_RESP_KEYS.includes(k)))return false;
 return typeof rp.clientDataJSON==="string"&&rp.clientDataJSON.length>0
  &&typeof rp.authenticatorData==="string"&&rp.authenticatorData.length>0
  &&typeof rp.signature==="string"&&rp.signature.length>0
  &&(rp.userHandle===null||typeof rp.userHandle==="string");
}
// 角色與會員管理契約（eng-14-04）
export type AdminMemberSummary={id:string;identifier:string;displayName:string;active:boolean;createdAt:string;roles:{role:string;scope:string}[]};
export type AdminMemberList={schemaVersion:"1.0.0";generation:typeof GENERATION;members:AdminMemberSummary[];nextCursor:string|null};
export type AdminMemberDetail={schemaVersion:"1.0.0";generation:typeof GENERATION;member:{id:string;identifier:string;displayName:string;active:boolean;createdAt:string;activeSessions:number;roles:{role:string;scope:string}[]};recentAudit:{event:string;at:string}[]};
export type AdminMemberActiveInput={active:boolean;reason:string};
export type AdminRoleAssignInput={role:string;scope:string;expiresInDays?:number};
export type AdminAuditEntry={id:number;event:string;accountId:string|null;sessionId:string|null;requestId:string;at:string};
export type AdminAuditList={schemaVersion:"1.0.0";generation:typeof GENERATION;entries:AdminAuditEntry[];nextCursor:string|null};
const adminRolePairs=(role:string,scope:string):boolean=>role!=="member"&&scope!=="self"&&((["content-editor","content-reviewer","content-publisher"].includes(role)&&["home","news","events","knowledge"].includes(scope))||(role==="content-reviewer"&&scope==="social")||(role==="system-operator"&&scope==="system")||(role==="support-agent"&&scope==="support"));
export function isAdminRoleAssignInput(v:unknown):v is AdminRoleAssignInput{
 if(!rec(v))return false;
 if(!exact(v,["role","scope"])&&!exact(v,["role","scope","expiresInDays"]))return false;
 if(typeof v.role!=="string"||typeof v.scope!=="string"||!adminRolePairs(v.role,v.scope))return false;
 if(v.expiresInDays===undefined)return true;
 return typeof v.expiresInDays==="number"&&Number.isSafeInteger(v.expiresInDays)&&v.expiresInDays>=1&&v.expiresInDays<=3650;
}
export const isAdminMemberActiveInput=(v:unknown):v is AdminMemberActiveInput=>rec(v)&&exact(v,["active","reason"])&&typeof v.active==="boolean"&&typeof v.reason==="string"&&v.reason.length>=1&&v.reason.length<=200&&v.reason===v.reason.trim()&&!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(v.reason);
const adminGrantRows=(x:unknown):x is {role:string;scope:string}[]=>Array.isArray(x)&&x.length<=16&&x.every(g=>rec(g)&&exact(g,["role","scope"])&&typeof g.role==="string"&&g.role.length<=40&&typeof g.scope==="string"&&g.scope.length<=20);
export function isAdminMemberSummary(x:unknown):x is AdminMemberSummary{
 if(!rec(x)||!exact(x,["id","identifier","displayName","active","createdAt","roles"]))return false;
 return isUuid(x.id)&&typeof x.identifier==="string"&&x.identifier.length>=3&&x.identifier.length<=64&&typeof x.displayName==="string"&&x.displayName.length>=1&&x.displayName.length<=80&&typeof x.active==="boolean"&&iso(x.createdAt)&&adminGrantRows(x.roles);
}
export function isAdminMemberList(v:unknown):v is AdminMemberList{
 if(!rec(v)||!exact(v,["schemaVersion","generation","members","nextCursor"])||v.schemaVersion!=="1.0.0"||v.generation!==GENERATION)return false;
 if(!Array.isArray(v.members)||v.members.length>50||!v.members.every(isAdminMemberSummary))return false;
 return v.nextCursor===null||(typeof v.nextCursor==="string"&&v.nextCursor.length>=1&&v.nextCursor.length<=128);
}
export function isAdminMemberDetail(v:unknown):v is AdminMemberDetail{
 if(!rec(v)||!exact(v,["schemaVersion","generation","member","recentAudit"])||v.schemaVersion!=="1.0.0"||v.generation!==GENERATION)return false;
 const m=v.member;
 if(!rec(m)||!exact(m,["id","identifier","displayName","active","createdAt","activeSessions","roles"]))return false;
 if(!(isUuid(m.id)&&typeof m.identifier==="string"&&m.identifier.length>=3&&m.identifier.length<=120&&typeof m.displayName==="string"&&m.displayName.length>=1&&m.displayName.length<=80&&typeof m.active==="boolean"&&iso(m.createdAt)&&typeof m.activeSessions==="number"&&Number.isSafeInteger(m.activeSessions)&&m.activeSessions>=0&&m.activeSessions<=5&&adminGrantRows(m.roles)))return false;
 if(!Array.isArray(v.recentAudit)||v.recentAudit.length>12)return false;
 return v.recentAudit.every(a=>rec(a)&&exact(a,["event","at"])&&typeof a.event==="string"&&a.event.length>=1&&a.event.length<=60&&iso(a.at));
}
export function isAdminAuditList(v:unknown):v is AdminAuditList{
 if(!rec(v)||!exact(v,["schemaVersion","generation","entries","nextCursor"])||v.schemaVersion!=="1.0.0"||v.generation!==GENERATION)return false;
 if(!Array.isArray(v.entries)||v.entries.length>100)return false;
 if(!(v.nextCursor===null||(typeof v.nextCursor==="string"&&v.nextCursor.length>=1&&v.nextCursor.length<=32)))return false;
 return v.entries.every(e=>rec(e)&&exact(e,["id","event","accountId","sessionId","requestId","at"])&&typeof e.id==="number"&&Number.isSafeInteger(e.id)&&e.id>0&&typeof e.event==="string"&&e.event.length>=1&&e.event.length<=60&&(e.accountId===null||isUuid(e.accountId))&&(e.sessionId===null||isUuid(e.sessionId))&&typeof e.requestId==="string"&&e.requestId.length>=1&&e.requestId.length<=64&&iso(e.at));
}

export const isRecoveryGenerateInput=(v:unknown):v is {stepUpToken:string}=>rec(v)&&exact(v,["stepUpToken"])&&isToken(v.stepUpToken);
