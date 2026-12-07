import {TOPICS} from "./social.ts";
import {GENERATION} from "./status.ts";
const obj=(properties:Record<string,unknown>)=>({type:"object",additionalProperties:false,required:Object.keys(properties),properties});
const ref=(name:string)=>({$ref:"#/components/schemas/"+name});
const nullable=(s:object)=>({anyOf:[s,{type:"null"}]});
const id={type:"string",format:"uuid"},context={type:"string",pattern:"^[a-f0-9]{64}$"};
const str=(maxLength:number,minLength=1)=>({type:"string",minLength,maxLength});
const version={type:"integer",minimum:1,maximum:2147483647},expectedVersion={type:"integer",minimum:1,maximum:2147483646},count={type:"integer",minimum:0,maximum:2147483647};
const topic={enum:Object.keys(TOPICS)},audience={enum:["private","followers","public"]},state={enum:["draft","pending","returned","published","withdrawn"]};
const post=obj({body:str(3000),topic,audience,commentsEnabled:{type:"boolean"}});
const command=(action:string,extra:Record<string,unknown>)=>obj({context,action:{const:action},id,...extra});
const actions=["createPost","createComment","savePost","saveComment","submit","withdraw","review","react"];
const envelope={schemaVersion:{const:"1.0.0"},generation:{const:GENERATION},scope:{const:"self"},context};
export const socialSchemas={
 SocialPostInput:post,
 SocialEntry:obj({id,parentId:nullable(id),author:str(32,3),own:{type:"boolean"},body:str(3000),topic:nullable(topic),audience:{enum:["private","followers","public","inherit"]},commentsEnabled:{type:"boolean"},state,version,updatedAt:{type:"string",format:"date-time"},publishedAt:nullable({type:"string",format:"date-time"}),reviewReason:nullable(str(500)),reviewContext:nullable(str(3000)),likes:count,liked:{type:"boolean"},commentCount:count,canComment:{type:"boolean"},canReact:{type:"boolean"}}),
 SocialEnvelope:obj({...envelope,view:{enum:["feed","thread","review"]},data:obj({post:nullable(ref("SocialEntry")),items:{type:"array",maxItems:30,items:ref("SocialEntry")},nextCursor:nullable(str(61,61))})}),
 SocialMutation:{oneOf:[command("createPost",{post:ref("SocialPostInput")}),command("createComment",{parentId:id,body:str(2000)}),command("savePost",{expectedVersion,post:ref("SocialPostInput")}),command("saveComment",{expectedVersion,body:str(2000)}),command("submit",{expectedVersion}),command("withdraw",{expectedVersion}),command("review",{expectedVersion,decision:{enum:["approve","return"]},reason:str(500)}),command("react",{liked:{type:"boolean"}})]},
 SocialReceipt:obj({...envelope,action:{enum:actions},id,version,state,changed:{type:"boolean"}})
};
