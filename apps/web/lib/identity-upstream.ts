import "server-only";
import {supportQueryString,type SupportQuery} from "../../../packages/platform-contract/support.ts";
import {reportQueryString,type ReportQuery} from "../../../packages/platform-contract/moderation.ts";
import {socialQueryString,type SocialQuery} from "../../../packages/platform-contract/social.ts";
import {communicationQueryString,type CommunicationQuery} from "../../../packages/platform-contract/communication.ts";
import type {NotificationQuery} from "../../../packages/platform-contract/notifications.ts";
import type {BookmarkQuery,BookmarkTarget} from "../../../packages/platform-contract/member.ts";
import {readFile} from "node:fs/promises";
import {cookies} from "next/headers";
import {isIdentity,isToken,isCmsOverviewForSpace,type Identity,type CmsOverview} from "../../../packages/platform-contract/identity.ts";
export const SESSION_COOKIE="__Host-pinu_session";
const paths={login:"/login",me:"/me",sessions:"/sessions",logout:"/logout",revoke:"/sessions/revoke",collaboration:"/cms/collaboration",system:"/cms/system",searchGovernance:"/search-governance",homeWorkflow:"/home-workflow",homeWorkflowRevisions:"/home-workflow/revisions",newsContent:"/content/news",eventsContent:"/content/events",knowledgeContent:"/content/knowledge",knowledgeHistory:"/content/knowledge/history",knowledgeFeedback:"/member/knowledge-feedback",memberProfile:"/member/profile",memberPreview:"/member/preview",memberBookmarks:"/member/bookmarks",memberBookmark:"/member/bookmark",memberNotifications:"/member/notifications",notificationPreferences:"/member/notification-preferences",communication:"/member/communication",social:"/member/social",socialReports:"/member/social-reports",support:"/member/support"} as const;
export type IdentityOperation=keyof typeof paths;
let keyPromise:Promise<string>|null=null;
async function key(){if(!keyPromise){keyPromise=readFile(process.env.IDENTITY_BFF_KEY_FILE??"/run/secrets/identity-bff-key","utf8").then(s=>{const k=s.trim();if(!/^[a-f0-9]{64}$/.test(k))throw Error("invalid identity connection");return k;}).catch(e=>{keyPromise=null;throw e;});}return keyPromise;}
export async function identityRequest(operation:IdentityOperation,token?:string,body?:unknown,query?:{page:number;limit:number;id:string|null}|BookmarkQuery|BookmarkTarget|NotificationQuery|CommunicationQuery|SocialQuery|ReportQuery|SupportQuery|{id:string;revision:number}|{id:string;before:number|null;limit:number}|{before:number|null}){
 const base=new URL(process.env.STATUS_API_ORIGIN??"");
 if(!["http:","https:"].includes(base.protocol)||base.username||base.password||base.pathname!=="/"||base.search||base.hash)throw Error("invalid origin");
 const headers:Record<string,string>={accept:"application/json","x-pinu-bff-key":await key()};
 if(token&&isToken(token))headers.authorization="Bearer "+token;
 const method=body===undefined?"GET":"POST";if(method==="POST")headers["content-type"]="application/json";
 const endpoint=new URL("/api/v1/identity"+paths[operation],base);
 if(query&&"page" in query&&(operation==="newsContent"||operation==="eventsContent"||operation==="knowledgeContent")){endpoint.searchParams.set("page",String(query.page));endpoint.searchParams.set("limit",String(query.limit));if(query.id)endpoint.searchParams.set("id",query.id);}
 if(query&&"sort" in query&&operation==="memberBookmarks"){for(const [k,v] of Object.entries(query))if(v!==null)endpoint.searchParams.set(k,String(v));}
 if(query&&"kind" in query&&"id" in query&&operation==="memberBookmark"){endpoint.searchParams.set("kind",query.kind);endpoint.searchParams.set("id",query.id);}
 if(query&&"filter" in query&&operation==="memberNotifications"){endpoint.searchParams.set("filter",query.filter);endpoint.searchParams.set("limit",String(query.limit));if(query.cursor)endpoint.searchParams.set("cursor",query.cursor);}
 if(query&&"view" in query&&operation==="communication"){endpoint.search=communicationQueryString(query as CommunicationQuery);}
 if(query&&"view" in query&&operation==="social"){endpoint.search=socialQueryString(query as SocialQuery);}
 if(query&&"view" in query&&operation==="socialReports"){endpoint.search=reportQueryString(query as ReportQuery);}
 if(query&&"view" in query&&operation==="support"){endpoint.search=supportQueryString(query as SupportQuery);}
 if(query&&"revision" in query&&typeof query.id==="string"&&operation==="knowledgeFeedback"){endpoint.searchParams.set("id",query.id);endpoint.searchParams.set("revision",String(query.revision));}
 if(query&&"before" in query&&"id" in query&&typeof query.id==="string"&&operation==="knowledgeHistory"){endpoint.searchParams.set("id",query.id);endpoint.searchParams.set("limit",String(query.limit));if(query.before!==null)endpoint.searchParams.set("before",String(query.before));}
 if(query&&"before" in query&&operation==="homeWorkflowRevisions"&&query.before!==null)endpoint.searchParams.set("before",String(query.before));
 const r=await fetch(endpoint,{method,headers,body:body===undefined?undefined:JSON.stringify(body),cache:"no-store",redirect:"error",signal:AbortSignal.timeout(8000)});
 const raw=await r.text();if(raw.length>(operation==="knowledgeHistory"?524288:operation==="communication"||operation==="social"||operation==="socialReports"||operation==="support"?262144:65536))throw Error("invalid response");
 return {status:r.status,value:JSON.parse(raw) as unknown,requestId:r.headers.get("x-request-id")};
}
export async function sessionToken(){const v=(await cookies()).get(SESSION_COOKIE)?.value;return isToken(v)?v:undefined;}
export async function readIdentity():Promise<{status:number;identity:Identity|null}>{
 const token=await sessionToken();if(!token)return {status:401,identity:null};
 try{const r=await identityRequest("me",token);return {status:r.status,identity:r.status===200&&isIdentity(r.value)?r.value:null};}catch{return {status:503,identity:null};}
}
export async function readCms(space:"collaboration"|"system"):Promise<{status:number;overview:CmsOverview|null}>{
 const token=await sessionToken();if(!token)return {status:401,overview:null};
 try{const r=await identityRequest(space,token);return {status:r.status,overview:r.status===200&&isCmsOverviewForSpace(r.value,space)?r.value:null};}catch{return {status:503,overview:null};}
}
