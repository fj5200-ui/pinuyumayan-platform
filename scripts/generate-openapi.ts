import {writeFileSync} from "node:fs";
import {statusSchema,CONTRACT_VERSION,GENERATION} from "../packages/platform-contract/status.ts";
import {publishedConfigSchema} from "../packages/platform-contract/config.ts";
import {homeSnapshotSchema} from "../packages/platform-contract/home.ts";
import {identitySchema} from "../packages/platform-contract/identity.ts";
const error={type:"object",additionalProperties:false,required:["code","requestId"],properties:{code:{type:"string"},requestId:{type:"string"}}};
const doc={openapi:"3.1.0",info:{title:"Pinuyumayan platform — public contracts",version:CONTRACT_VERSION,description:"New generation "+GENERATION+"; validation only until release acceptance."},paths:{"/api/v1/service-status":{get:{operationId:"getServiceStatus",summary:"Read actual health observations; missing or stale evidence is unknown",responses:{"200":{description:"Public status snapshot",headers:{"X-Request-ID":{schema:{type:"string"}}},content:{"application/json":{schema:{$ref:"#/components/schemas/StatusSnapshot"}}}},"503":{description:"Monitoring unavailable",content:{"application/json":{schema:{$ref:"#/components/schemas/ApiError"}}}}}}}},components:{schemas:{StatusSnapshot:statusSchema,ApiError:error}}};
Object.assign(doc.paths,{"/api/v1/config/public":{get:{operationId:"getPublicConfig",summary:"Read active immutable public presentation configuration",parameters:[{in:"header",name:"If-None-Match",schema:{type:"string"}}],responses:{"200":{description:"Published configuration",headers:{ETag:{schema:{type:"string"}}},content:{"application/json":{schema:{$ref:"#/components/schemas/PublishedConfig"}}}},"304":{description:"Unchanged revision"},"503":{description:"No valid published configuration",content:{"application/json":{schema:{$ref:"#/components/schemas/ApiError"}}}}}}}});
Object.assign(doc.components.schemas,{PublishedConfig:publishedConfigSchema});
Object.assign(doc.paths,{"/api/v1/home/public":{get:{operationId:"getPublicHome",summary:"Read published homepage configuration and rights-approved delivery-ready hero metadata",responses:{"200":{description:"Published home",content:{"application/json":{schema:{$ref:"#/components/schemas/HomeSnapshot"}}}},"503":{description:"No valid published homepage",content:{"application/json":{schema:{$ref:"#/components/schemas/ApiError"}}}}}}}});
Object.assign(doc.components.schemas,{HomeSnapshot:homeSnapshotSchema});
Object.assign(doc.components.schemas,{Identity:identitySchema});
const authResponses={"401":{description:"Authentication required or invalid credentials"},"403":{description:"Insufficient scope or BFF authentication"},"429":{description:"Rate limited"},"503":{description:"Service unavailable"}};
for(const [suffix,method,operationId,description] of [["login","post","loginMember","Verify isolated password/TOTP; internal BFF only"],["me","get","getMemberIdentity","Read live scoped grants and session"],["sessions","get","listMemberSessions","List own active sessions"],["logout","post","logoutMember","Revoke current session"],["sessions/revoke","post","revokeMemberSession","Revoke own other session"],["cms/{space}","get","getCmsWorkspace","Strong auth and exact workspace scope required"]]){
 const op={operationId,summary:description,security:suffix==="login"?[{InternalBff:[]}]:[{InternalBff:[],MemberSession:[]}],responses:{"200":{description:"Operation completed"},...authResponses}};
 Object.assign(doc.paths,{["/api/v1/identity/"+suffix]:{[method]:op}});
}
Object.assign(doc.components,{securitySchemes:{InternalBff:{type:"apiKey",in:"header",name:"X-Pinu-Bff-Key"},MemberSession:{type:"http",scheme:"bearer"}}});
writeFileSync("contracts/openapi.json",JSON.stringify(doc,null,2)+"\n");
