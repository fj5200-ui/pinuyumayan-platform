import {knowledgeSchemas} from "../packages/platform-contract/knowledge-schema.ts";
import {KNOWLEDGE_CATEGORIES,KNOWLEDGE_FUNCTIONS,KNOWLEDGE_PROBLEM_TYPES} from "../packages/platform-contract/knowledge.ts";
import {supportSchemas} from "../packages/platform-contract/support-schema.ts";
import {moderationSchemas} from "../packages/platform-contract/moderation-schema.ts";
import {socialSchemas} from "../packages/platform-contract/social-schema.ts";
import {TOPICS} from "../packages/platform-contract/social.ts";
import {communicationSchemas} from "../packages/platform-contract/communication-schema.ts";
import {notificationSchemas} from "../packages/platform-contract/notification-schema.ts";
import {memberSchemas} from "../packages/platform-contract/member-schema.ts";
import {searchSchemas} from "../packages/platform-contract/search-schema.ts";
import {heritageSchemas} from "../packages/platform-contract/heritage-schema.ts";
import {HERITAGE_BOUNDS_PATTERN,HERITAGE_MAP_GRIDS,PLACE_CATEGORIES} from "../packages/platform-contract/heritage.ts";
import {writeFileSync} from "node:fs";
import {statusSchema,CONTRACT_VERSION,GENERATION} from "../packages/platform-contract/status.ts";
import {publishedConfigSchema} from "../packages/platform-contract/config.ts";
import {homeSnapshotSchema} from "../packages/platform-contract/home.ts";
import {identitySchema} from "../packages/platform-contract/identity.ts";
import {homeMutationSchema,homeRestoreInputSchema} from "../packages/platform-contract/home-workflow.ts";
import {mediaCatalogSchema,mediaUploadIntentSchema,mediaRightsRecordSchema} from "../packages/platform-contract/media.ts";
import {contentSchemas} from "../packages/platform-contract/content-schema.ts";
import {CATEGORIES,EVENT_VILLAGE_FILTER_MAX_LENGTH} from "../packages/platform-contract/content.ts";
import {apiErrorSchema as error} from "../packages/platform-contract/errors.ts";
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
Object.assign(doc.components.schemas,{HomeMutation:homeMutationSchema,HomeRestoreInput:homeRestoreInputSchema});
Object.assign(doc.paths,{"/api/v1/identity/home-workflow":{get:{operationId:"listHomeWorkflow",summary:"Read scoped private drafts and active presentation",security:[{InternalBff:[],MemberSession:[]}],responses:{"200":{description:"Scoped workflow snapshot including the current session context"},...authResponses}},post:{operationId:"applyHomeWorkflow",summary:"Apply versioned independent review workflow with the current session context",security:[{InternalBff:[],MemberSession:[]}],requestBody:{required:true,content:{"application/json":{schema:{$ref:"#/components/schemas/HomeMutation"}}}},responses:{"200":{description:"Committed draft version and publication receipt"},"400":{description:"Invalid input"},"409":{description:"SESSION_CHANGED or VERSION_OR_STATE_CONFLICT",content:{"application/json":{schema:{$ref:"#/components/schemas/ApiError"}}}},...authResponses}}}});
Object.assign(doc.paths,{"/api/v1/identity/home-workflow/revisions":{
 get:{operationId:"listHomeRevisions",security:[{InternalBff:[],MemberSession:[]}],
  parameters:[{in:"query",name:"before",schema:{type:"integer",minimum:1,maximum:Number.MAX_SAFE_INTEGER}}],
  responses:{"200":{description:"Paged previously published configuration snapshots and current session context"},"400":{description:"Invalid revision cursor"},...authResponses}},
 post:{operationId:"restoreHomeRevisionAsDraft",security:[{InternalBff:[],MemberSession:[]}],
  requestBody:{required:true,content:{"application/json":{schema:{$ref:"#/components/schemas/HomeRestoreInput"}}}},
  responses:{"200":{description:"Draft receipt for independent review"},"400":{description:"Invalid restoration input"},
   "404":{description:"Source revision unavailable"},"409":{description:"Session, active version or request conflict"},...authResponses}},
}});
Object.assign(doc.components.schemas,{MediaValidationCatalog:mediaCatalogSchema,MediaUploadIntent:mediaUploadIntentSchema,MediaRightsRecord:mediaRightsRecordSchema});
Object.assign(doc.paths,{"/api/v1/media/validation":{get:{operationId:"getMediaValidationCatalog",summary:"Private validation-only hash-pinned existing S3 corpus samples",responses:{"200":{description:"Validated media manifest",content:{"application/json":{schema:{$ref:"#/components/schemas/MediaValidationCatalog"}}}},"404":{description:"Validation route disabled"},"503":{description:"Catalog unavailable"}}}}});
const languageEntry={type:"object",additionalProperties:false,required:["id","dialect","source","sourceRecordId","sourcePath","sourceSha256","sourceCommit","original","standard","originalPhonetic","standardPhonetic","zh","en","citation","declaredLicense","sourceRights","cultureState","audioReferences"],properties:{id:{type:"string",pattern:"^[a-f0-9]{64}$"},dialect:{enum:["Nanwang","Zhiben","Jianhe","Xiqun"]},source:{enum:["ilrdf","epark"]},sourceRecordId:{type:"string"},sourcePath:{type:"string"},sourceSha256:{type:"string",pattern:"^[a-f0-9]{64}$"},sourceCommit:{type:"string",pattern:"^[a-f0-9]{40}$"},original:{type:"string"},standard:{type:"string"},originalPhonetic:{type:["string","null"]},standardPhonetic:{type:["string","null"]},zh:{type:"array",items:{type:"string"}},en:{type:"array",items:{type:"string"}},citation:{type:"string"},declaredLicense:{enum:["CC BY-NC 4.0","CC BY-NC-SA 4.0"]},sourceRights:{enum:["review-required","approved"]},cultureState:{enum:["pending","approved"]},audioReferences:{type:"integer",minimum:0}}};
Object.assign(doc.components.schemas,{LanguageEntry:languageEntry,LanguageResult:{type:"object",additionalProperties:false,required:["schemaVersion","generation","scope","total","page","limit","items","counts"],properties:{schemaVersion:{const:"1.0.0"},generation:{const:GENERATION},scope:{enum:["validation","public"]},total:{type:"integer",minimum:0},page:{type:"integer",minimum:1,maximum:2000},limit:{type:"integer",minimum:1,maximum:50},items:{type:"array",maxItems:50,items:{$ref:"#/components/schemas/LanguageEntry"}},counts:{type:"array",items:{type:"object",required:["dialect","source","count"],properties:{dialect:{enum:["Nanwang","Zhiben","Jianhe","Xiqun"]},source:{enum:["ilrdf","epark"]},count:{type:"integer",minimum:0}}}}}}});
for(const scope of ["validation","public"]){const suffix=scope==="validation"?"Validation":"Public";Object.assign(doc.paths,{["/api/v1/language/"+scope]:{get:{operationId:"searchLanguage"+suffix,parameters:[{name:"q",in:"query",schema:{type:"string",maxLength:100}},{name:"dialect",in:"query",schema:{enum:["all","Nanwang","Zhiben","Jianhe","Xiqun"]}},{name:"source",in:"query",schema:{enum:["all","ilrdf","epark"]}},{name:"audio",in:"query",schema:{enum:["all","referenced","missing"]}},{name:"page",in:"query",schema:{type:"integer",minimum:1,maximum:2000}},{name:"limit",in:"query",schema:{type:"integer",minimum:1,maximum:50}}],responses:{"200":{description:"Scoped real source records",content:{"application/json":{schema:{$ref:"#/components/schemas/LanguageResult"}}}},"400":{description:"Invalid query"},"404":{description:"Validation disabled"},"503":{description:"Unavailable"}}}},["/api/v1/language/"+scope+"/{id}"]:{get:{operationId:"getLanguage"+suffix+"Entry",parameters:[{name:"id",in:"path",required:true,schema:{type:"string",pattern:"^[a-f0-9]{64}$"}}],responses:{"200":{description:"Scoped source record",content:{"application/json":{schema:{$ref:"#/components/schemas/LanguageEntry"}}}},"404":{description:"Not found or not published"},"503":{description:"Unavailable"}}}}});}
Object.assign(doc.components.schemas,contentSchemas);
const contentResponse=(name:string)=>({description:"Versioned content response",content:{"application/json":{schema:{$ref:"#/components/schemas/"+name}}}});
const contentKind={in:"path",name:"kind",required:true,schema:{enum:["news","events","knowledge"]}};
const contentErrors={"400":{description:"Invalid request"},"403":{description:"Permission or publication condition denied"},"404":{description:"Not found"},"409":{description:"Version or state conflict"},"503":{description:"Content unavailable"}};
const pageParams=[{in:"query",name:"page",schema:{type:"integer",minimum:1,maximum:2000}},{in:"query",name:"limit",schema:{type:"integer",minimum:1,maximum:50}}];
const villageParam={in:"query",name:"village",description:"Events only. Exact published source label after NFC normalization. An empty value or omission matches all labels. The limit is measured in UTF-16 code units before and after normalization.",schema:{type:"string",maxLength:EVENT_VILLAGE_FILTER_MAX_LENGTH}};
Object.assign(doc.paths,{
"/api/v1/content/{kind}":{get:{operationId:"listPublishedContent",parameters:[contentKind,...pageParams,{in:"query",name:"q",schema:{type:"string",maxLength:100}},{in:"query",name:"category",schema:{type:"string"}},{in:"query",name:"from",schema:{type:"string",format:"date"}},{in:"query",name:"to",schema:{type:"string",format:"date"}},{in:"query",name:"sort",schema:{enum:["latest","oldest","upcoming"]}},{in:"query",name:"state",schema:{enum:["all","pending","upcoming","ongoing","ended","postponed","cancelled"]}},villageParam],responses:{"200":contentResponse("PublicContentResult"),...contentErrors}}},
"/api/v1/content/{kind}/{slug}":{get:{operationId:"getPublishedContent",parameters:[contentKind,{in:"path",name:"slug",required:true,schema:{type:"string"}}],responses:{"200":contentResponse("PublicContentItem"),...contentErrors}}},
"/api/v1/events/calendar":{get:{operationId:"getEventCalendar",summary:"Count filtered published events on each Taipei calendar day",parameters:[
 {in:"query",name:"month",required:true,schema:{type:"string",pattern:"^(?!0000)\\d{4}-(0[1-9]|1[0-2])$"}},
 {in:"query",name:"q",schema:{type:"string",maxLength:100}},
 {in:"query",name:"category",schema:{enum:["all",...Object.keys(CATEGORIES.events)]}},
 {in:"query",name:"state",description:"Unscheduled and postponed events are not assigned to calendar dates.",schema:{enum:["all","pending","upcoming","ongoing","ended","postponed","cancelled"]}},
 villageParam,
],responses:{"200":contentResponse("EventCalendar"),...contentErrors}}},
"/api/v1/events/villages":{get:{operationId:"listPublicEventVillageLabels",summary:"Page published event source labels by filtered event count",description:"Counts distinct events for each nonempty normalized source label. Sort by count descending and then label. A source label does not assert a canonical community identifier.",parameters:[
 ...pageParams,
 {in:"query",name:"q",schema:{type:"string",maxLength:100}},
 {in:"query",name:"category",schema:{enum:["all",...Object.keys(CATEGORIES.events)]}},
 {in:"query",name:"state",schema:{enum:["all","pending","upcoming","ongoing","ended","postponed","cancelled"]}},
 {in:"query",name:"from",schema:{type:"string",format:"date"}},{in:"query",name:"to",schema:{type:"string",format:"date"}},
],responses:{"200":contentResponse("EventVillages"),...contentErrors}}},
"/api/v1/news/villages":{get:{operationId:"listPublicNewsVillageLabels",summary:"Page published news source labels by filtered news count",description:"Counts published news for each nonempty normalized source label. Sort by count descending and then label. A source label does not assert a canonical community identifier.",parameters:[
 ...pageParams,
 {in:"query",name:"q",schema:{type:"string",maxLength:100}},
 {in:"query",name:"category",schema:{enum:["all",...Object.keys(CATEGORIES.news)]}},
 {in:"query",name:"state",schema:{enum:["all"]}},
 {in:"query",name:"from",schema:{type:"string",format:"date"}},{in:"query",name:"to",schema:{type:"string",format:"date"}},
],responses:{"200":contentResponse("EventVillages"),...contentErrors}}},
"/api/v1/identity/content/{kind}":{get:{operationId:"listContentWorkflow",parameters:[contentKind,...pageParams,{in:"query",name:"id",schema:{type:"string",format:"uuid"}}],security:[{InternalBff:[],MemberSession:[]}],responses:{"200":contentResponse("ContentWorkflowResult"),...contentErrors,...authResponses}},post:{operationId:"mutateContentWorkflow",parameters:[contentKind],security:[{InternalBff:[],MemberSession:[]}],requestBody:{required:true,content:{"application/json":{schema:{$ref:"#/components/schemas/ContentMutation"}}}},responses:{"200":contentResponse("ContentMutationReceipt"),...contentErrors,...authResponses}}}
});
Object.assign(doc.components.schemas,heritageSchemas);
const heritageKind={in:"path",name:"kind",required:true,schema:{enum:["culture","places"]}};
Object.assign(doc.paths,{
"/api/v1/heritage/{kind}":{get:{operationId:"listPublishedHeritage",parameters:[heritageKind,...pageParams,{in:"query",name:"q",schema:{type:"string",maxLength:100}},{in:"query",name:"category",schema:{type:"string"}},{in:"query",name:"bbox",description:"Places only. Comma-separated WGS84 west,south,east,north in decimal degrees. Use −180 to 180 for longitude and −90 to 90 for latitude. West must be less than east and south less than north. Boundary points are included. The result counts and returns only locations with approved public coordinates within the bounds.",schema:{type:"string",pattern:HERITAGE_BOUNDS_PATTERN},example:"120.8,22.6,121.3,23.1"}],responses:{"200":contentResponse("HeritageResult"),...contentErrors}}},
"/api/v1/heritage/places/clusters":{get:{operationId:"clusterPublishedHeritagePlaces",summary:"Group approved precise public places in a bounded WGS84 viewport grid",description:"Rows run south to north and columns west to east, both zero-based. Return one center and count per occupied cell. placeId is non-null only for a single visible place; aggregate centers are not place coordinates.",parameters:[
 {in:"query",name:"bbox",required:true,description:"Comma-separated WGS84 west,south,east,north. Boundary points are included. West must be less than east and south less than north.",schema:{type:"string",pattern:HERITAGE_BOUNDS_PATTERN}},
 {in:"query",name:"grid",description:"Cells along each axis",schema:{type:"integer",enum:[...HERITAGE_MAP_GRIDS],default:8}},
 {in:"query",name:"markers",description:"Use 1 to include an approved title, indigenous title and category for singleton markers. The marker field is null for grouped cells. Omit to use the existing compact shape.",schema:{type:"string",enum:["1"]}},
 {in:"query",name:"q",schema:{type:"string",maxLength:100}},
 {in:"query",name:"category",schema:{enum:["all",...Object.keys(PLACE_CATEGORIES)]}},
],responses:{"200":contentResponse("HeritageClusterResult"),...contentErrors}}},
"/api/v1/heritage/{kind}/{id}":{get:{operationId:"getPublishedHeritage",parameters:[heritageKind,{in:"path",name:"id",required:true,schema:{type:"string",pattern:"^[a-f0-9]{64}$"}}],responses:{"200":contentResponse("HeritageItem"),...contentErrors}}}
});
Object.assign(doc.components.schemas,searchSchemas);
const searchKinds=["culture","places","language","events","news","knowledge"];
Object.assign(doc.paths,{
"/api/v1/search/public":{get:{operationId:"searchPublishedContent",summary:"Live public-only cross-module search with literal terms and reviewed aliases",parameters:[...pageParams,{in:"query",name:"q",schema:{type:"string",maxLength:100}},{in:"query",name:"kind",schema:{enum:["all",...searchKinds]}},{in:"query",name:"dialect",schema:{enum:["all","Nanwang","Zhiben","Jianhe","Xiqun"]}},{in:"query",name:"sort",schema:{enum:["relevance","latest","oldest","name"]}}],responses:{"200":contentResponse("SearchResult"),...contentErrors}}},
"/api/v1/search/related/{kind}/{id}":{get:{operationId:"listPublishedRelatedContent",summary:"Explicitly reviewed or editorial relationships, both endpoints currently public",parameters:[{in:"path",name:"kind",required:true,schema:{enum:searchKinds}},{in:"path",name:"id",required:true,schema:{type:"string",maxLength:64}}],responses:{"200":contentResponse("RelatedResult"),...contentErrors}}}
});
Object.assign(doc.components.schemas,memberSchemas);
const memberSec=[{InternalBff:[],MemberSession:[]}];
const memberGet=(operationId:string,schema:string,parameters:object[]=[])=>({operationId,security:memberSec,parameters,responses:{"200":contentResponse(schema),...contentErrors,...authResponses}});
const memberPost=(operationId:string,input:string,schema:string)=>({operationId,security:memberSec,requestBody:{required:true,content:{"application/json":{schema:{$ref:"#/components/schemas/"+input}}}},responses:{"200":contentResponse(schema),...contentErrors,...authResponses}});
Object.assign(doc.paths,{
"/api/v1/identity/member/profile":{get:memberGet("getOwnProfile","OwnProfile"),post:memberPost("saveOwnProfile","ProfileUpdate","OwnProfile")},
"/api/v1/identity/member/preview":{get:memberGet("previewOwnProfile","VisitorPreview")},
"/api/v1/identity/member/bookmark":{get:memberGet("getOwnBookmarkStatus","BookmarkStatus",[{in:"query",name:"kind",required:true,schema:{enum:searchKinds}},{in:"query",name:"id",required:true,schema:{type:"string",maxLength:64}}])},
"/api/v1/identity/member/bookmarks":{get:memberGet("listOwnBookmarks","BookmarkResult",[{in:"query",name:"q",schema:{type:"string",maxLength:100}},{in:"query",name:"kind",schema:{enum:["all",...searchKinds]}},{in:"query",name:"sort",schema:{enum:["newest","oldest"]}},{in:"query",name:"limit",schema:{type:"integer",minimum:1,maximum:50}},{in:"query",name:"cursor",schema:{type:"string",maxLength:61}}]),post:memberPost("mutateOwnBookmarks","BookmarkMutation","BookmarkReceipt")},
"/api/v1/members/public/{handle}":{get:{operationId:"getPublicMemberProfile",parameters:[{in:"path",name:"handle",required:true,schema:{type:"string",minLength:3,maxLength:32}}],responses:{"200":contentResponse("VisitorProfile"),...contentErrors}}}
});
Object.assign(doc.components.schemas,notificationSchemas);
Object.assign(doc.paths,{"/api/v1/identity/member/notifications":{get:memberGet("listOwnNotifications","NotificationInbox",[{in:"query",name:"filter",schema:{enum:["all","unread","security","system","support","hidden"]}},{in:"query",name:"limit",schema:{type:"integer",minimum:1,maximum:50}},{in:"query",name:"cursor",schema:{type:"string",maxLength:74}}]),post:memberPost("mutateOwnNotifications","NotificationMutation","NotificationReceipt")}});
const attentionPrefs={type:"object",additionalProperties:false,required:["editorialAttention","supportAttention","quietEnabled","quietStart","quietEnd"],properties:{editorialAttention:{type:"boolean"},supportAttention:{type:"boolean"},quietEnabled:{type:"boolean"},quietStart:{type:["string","null"],pattern:"^([01][0-9]|2[0-3]):[0-5][0-9]$"},quietEnd:{type:["string","null"],pattern:"^([01][0-9]|2[0-3]):[0-5][0-9]$"}}};
const attentionVersion={type:"integer",minimum:0,maximum:2147483647};
Object.assign(doc.components.schemas,{AttentionPreferences:attentionPrefs,AttentionUpdate:{type:"object",additionalProperties:false,required:["context","expectedVersion","preferences"],properties:{context:{type:"string",pattern:"^[a-f0-9]{64}$"},expectedVersion:attentionVersion,preferences:{$ref:"#/components/schemas/AttentionPreferences"}}},AttentionSnapshot:{type:"object",additionalProperties:false,required:["schemaVersion","generation","scope","context","version","preferences"],properties:{schemaVersion:{const:"1.1.0"},generation:{const:GENERATION},scope:{const:"self"},context:{type:"string",pattern:"^[a-f0-9]{64}$"},version:attentionVersion,preferences:{$ref:"#/components/schemas/AttentionPreferences"}}}});
Object.assign(doc.paths,{"/api/v1/identity/member/notification-preferences":{get:memberGet("getNotificationPreferences","AttentionSnapshot"),post:memberPost("saveNotificationPreferences","AttentionUpdate","AttentionSnapshot")}});
Object.assign(doc.components.schemas,communicationSchemas);
Object.assign(doc.paths,{"/api/v1/identity/member/communication":{get:memberGet("readPrivateCommunication","CommunicationEnvelope",[{in:"query",name:"view",required:true,schema:{enum:["settings","people","lookup","inbox","thread"]}},{in:"query",name:"handle",schema:{type:"string",maxLength:32}},{in:"query",name:"filter",schema:{enum:["all","requests","unread"]}}, {in:"query",name:"q",description:"Optional literal lowercase substring of a peer handle within the authenticated member’s own inbox; never searches other members or message contents.",schema:{type:"string",minLength:1,maxLength:32,pattern:"^[a-z0-9-]{1,32}$"}},{in:"query",name:"id",schema:{type:"string",format:"uuid"}},{in:"query",name:"limit",schema:{type:"integer",minimum:1,maximum:30}},{in:"query",name:"cursor",schema:{type:"string",maxLength:61}},{in:"query",name:"before",schema:{type:"string",maxLength:19}}]),post:memberPost("mutatePrivateCommunication","CommunicationMutation","CommunicationReceipt")}});
Object.assign(doc.components.schemas,socialSchemas);
Object.assign(doc.paths,{"/api/v1/identity/member/social":{get:memberGet("readSocialContent","SocialEnvelope",[{in:"query",name:"view",required:true,schema:{enum:["feed","thread","review"]}},{in:"query",name:"filter",schema:{enum:["latest","following","mine"]}},{in:"query",name:"topic",schema:{enum:["all",...Object.keys(TOPICS)]}},{in:"query",name:"id",schema:{type:"string",format:"uuid"}},{in:"query",name:"limit",schema:{type:"integer",minimum:1,maximum:30}},{in:"query",name:"cursor",schema:{type:"string",maxLength:61}}]),post:memberPost("mutateSocialContent","SocialMutation","SocialReceipt")}});
Object.assign(doc.components.schemas,moderationSchemas);
Object.assign(doc.paths,{"/api/v1/identity/member/social-reports":{get:memberGet("readSocialReports","ReportEnvelope",[{in:"query",name:"view",required:true,schema:{enum:["mine","received","review"]}},{in:"query",name:"state",schema:{enum:["all","pending","investigating","dismissed","restricted","appealed","restored","upheld"]}},{in:"query",name:"risk",schema:{enum:["all","general","important","urgent"]}},{in:"query",name:"kind",schema:{enum:["all","post","comment"]}},{in:"query",name:"limit",schema:{type:"integer",minimum:1,maximum:30}},{in:"query",name:"cursor",schema:{type:"string",maxLength:61}}]),post:memberPost("mutateSocialReport","ReportMutation","ReportReceipt")}});
Object.assign(doc.components.schemas,supportSchemas);
Object.assign(doc.paths,{"/api/v1/identity/member/support":{get:memberGet("readSupportCases","SupportEnvelope",[{in:"query",name:"view",schema:{enum:["mine","queue"]}},{in:"query",name:"state",schema:{enum:["all","received","processing","waiting","resolved","closed","withdrawn"]}},{in:"query",name:"category",schema:{enum:["all","website","language","culture","account","media","suggestion","accessibility","other"]}},{in:"query",name:"id",schema:{type:"string",format:"uuid"}},{in:"query",name:"limit",schema:{type:"integer",minimum:1,maximum:30}},{in:"query",name:"cursor",schema:{type:"string",maxLength:61}},{in:"query",name:"before",schema:{type:"integer",minimum:1,maximum:2147483647}}]),post:memberPost("mutateSupportCase","SupportMutation","SupportReceipt")}});
Object.assign(doc.components.schemas,knowledgeSchemas);
const knowledgeQueries=[{in:"query",name:"q",schema:{type:"string",maxLength:100}},{in:"query",name:"format",schema:{enum:["all","guide","faq"]}},{in:"query",name:"category",schema:{enum:["all",...Object.keys(KNOWLEDGE_CATEGORIES)]}},{in:"query",name:"function",schema:{enum:["all",...Object.keys(KNOWLEDGE_FUNCTIONS)]}},{in:"query",name:"problemType",schema:{enum:["all",...Object.keys(KNOWLEDGE_PROBLEM_TYPES)]}},{in:"query",name:"sort",schema:{enum:["latest","oldest"]}},...pageParams];
Object.assign(doc.paths,{
 "/api/v1/content/knowledge":{get:{operationId:"listKnowledge",summary:"Published current help and FAQ; literal multilingual metadata search; no-store",parameters:knowledgeQueries,responses:{"200":contentResponse("PublicContentResult"),...contentErrors}}},
 "/api/v1/knowledge/suggestions":{get:{operationId:"suggestKnowledge",parameters:[knowledgeQueries[0],{in:"query",name:"limit",schema:{type:"integer",minimum:1,maximum:8,default:8}}],responses:{"200":contentResponse("KnowledgeSuggestions"),...contentErrors}}},
 "/api/v1/knowledge/{slug}/related":{get:{operationId:"relatedKnowledge",parameters:[{in:"path",name:"slug",required:true,schema:{type:"string",maxLength:100}},{in:"query",name:"limit",schema:{type:"integer",minimum:1,maximum:8,default:8}}],responses:{"200":contentResponse("KnowledgeRelated"),...contentErrors}}},
 "/api/v1/identity/content/knowledge/history":{get:memberGet("knowledgeHistory","KnowledgeHistory",[{in:"query",name:"id",required:true,schema:{type:"string",format:"uuid"}},{in:"query",name:"before",schema:{type:"integer",minimum:1,maximum:2147483647}},{in:"query",name:"limit",schema:{type:"integer",minimum:1,maximum:10,default:5}}])},
 "/api/v1/identity/member/knowledge-feedback":{get:memberGet("readKnowledgeFeedback","KnowledgeFeedback",[{in:"query",name:"id",required:true,schema:{type:"string",format:"uuid"}},{in:"query",name:"revision",required:true,schema:{type:"integer",minimum:1,maximum:2147483647}}]),post:memberPost("saveKnowledgeFeedback","KnowledgeFeedbackMutation","KnowledgeFeedbackReceipt")}
});
// Validation-only registration and recovery operations. The BFF gate applies to all;
// authenticated mutations additionally require the live member session.
const identityEmail={type:"string",maxLength:120,pattern:"^[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9.-]+\\.[a-z]{2,}$"};
const identityPassword={type:"string",minLength:12,maxLength:128,writeOnly:true};
const identityToken={type:"string",pattern:"^[A-Za-z0-9_-]{43}$"};
const identityOtp={type:"string",pattern:"^[0-9]{6}$",writeOnly:true};
const strictIdentityObject=(properties:Record<string,unknown>)=>({type:"object",additionalProperties:false,required:Object.keys(properties),properties});
const identityEnvelope={schemaVersion:{const:"1.0.0"},generation:{const:GENERATION}};
Object.assign(doc.components.schemas,{
 RegisterInput:strictIdentityObject({identifier:identityEmail,password:identityPassword,displayName:{type:"string",minLength:1,maxLength:80},acceptTerms:{const:true}}),
 OtpResendInput:strictIdentityObject({identifier:identityEmail}),
 OtpVerifyInput:strictIdentityObject({identifier:identityEmail,code:identityOtp}),
 RegisterStarted:strictIdentityObject({...identityEnvelope,resendAfter:{type:"integer",minimum:30,maximum:600}}),
 RegisterVerified:strictIdentityObject({...identityEnvelope,verified:{const:true}}),
 StepUpInput:strictIdentityObject({password:identityPassword,purpose:{enum:["device-approve","profile-privacy","passkey-manage","recovery-view"]}}),
 StepUpReceipt:strictIdentityObject({...identityEnvelope,token:identityToken,expiresIn:{type:"integer",minimum:60,maximum:600}}),
 RecoveryStatus:strictIdentityObject({...identityEnvelope,remaining:{type:"integer",minimum:0,maximum:10},generatedAt:{type:["string","null"],format:"date-time"}}),
 RecoveryGenerateInput:strictIdentityObject({stepUpToken:identityToken}),
 RecoveryCodesReceipt:strictIdentityObject({...identityEnvelope,codes:{type:"array",minItems:10,maxItems:10,uniqueItems:true,items:{type:"string",pattern:"^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$"}}}),
 SessionLabelInput:strictIdentityObject({sessionId:{type:"string",format:"uuid"},label:{type:"string",minLength:1,maxLength:40}}),
 SessionLabelReceipt:strictIdentityObject({ok:{const:true},sessionId:{type:"string",format:"uuid"},label:{type:"string",minLength:1,maxLength:40}})
});
const identityOp=(operationId:string,output:string,authenticated:boolean,input?:string)=>({
 operationId,security:authenticated?[{InternalBff:[],MemberSession:[]}]:[{InternalBff:[]}],
 ...(input?{requestBody:{required:true,content:{"application/json":{schema:{$ref:"#/components/schemas/"+input}}}}}:{}),
 responses:{"200":{description:"Validation-only operation response; registration acceptance does not prove email delivery",headers:{"Cache-Control":{schema:{type:"string",const:"private, no-store"}}},content:{"application/json":{schema:{$ref:"#/components/schemas/"+output}}}},"400":{description:"Invalid input or verification code"},"404":{description:"Resource not found"},"409":{description:"State conflict"},...authResponses}
});
for(const [suffix,input,output,operationId,authenticated] of [
 ["register","RegisterInput","RegisterStarted","startRegistration",false],
 ["register/resend","OtpResendInput","RegisterStarted","resendRegistrationOtp",false],
 ["register/verify","OtpVerifyInput","RegisterVerified","verifyRegistrationOtp",false],
 ["auth/step-up","StepUpInput","StepUpReceipt","issueStepUp",true],
 ["account/recovery/generate","RecoveryGenerateInput","RecoveryCodesReceipt","generateRecoveryCodes",true],
 ["sessions/label","SessionLabelInput","SessionLabelReceipt","labelSession",true],
] as const) Object.assign(doc.paths,{["/api/v1/identity/"+suffix]:{post:identityOp(operationId,output,authenticated,input)}});
Object.assign(doc.paths,{"/api/v1/identity/account/recovery/status":{get:identityOp("getRecoveryStatus","RecoveryStatus",true)}});

writeFileSync("contracts/openapi.json",JSON.stringify(doc,null,2)+"\n");
