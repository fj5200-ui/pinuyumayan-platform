import {SUPPORT_CATEGORIES,SUPPORT_STATES,SUPPORT_PRIORITIES} from "./support.ts";
import {GENERATION} from "./status.ts";
const obj=(properties:Record<string,unknown>)=>({type:"object",additionalProperties:false,required:Object.keys(properties),properties});
const nullable=(s:object)=>({anyOf:[s,{type:"null"}]});
const ref=(n:string)=>({$ref:"#/components/schemas/"+n});
const uuid={type:"string",format:"uuid"},context={type:"string",pattern:"^[a-f0-9]{64}$"},version={type:"integer",minimum:1,maximum:2147483647},expectedVersion={type:"integer",minimum:0,maximum:2147483646};
const str=(maxLength:number)=>({type:"string",minLength:1,maxLength});
const state={enum:Object.keys(SUPPORT_STATES)},category={enum:Object.keys(SUPPORT_CATEGORIES)},priority={enum:Object.keys(SUPPORT_PRIORITIES)},view={enum:["mine","queue"]},action={enum:["create","claim","reply","note","close","reopen","withdraw"]},bool={type:"boolean"},at={type:"string",format:"date-time"};
const base={schemaVersion:{const:"1.0.0"},generation:{const:GENERATION},scope:{const:"self"},context};
const cmd=(a:string,fields:Record<string,unknown>)=>obj({context,view,id:uuid,opId:uuid,expectedVersion,action:{const:a},...fields});
export const supportSchemas={
 SupportCase:obj({id:uuid,category,subject:str(120),detail:nullable(str(100)),reference:nullable(str(500)),source:nullable(str(500)),state,priority,version,createdAt:at,updatedAt:at,assigned:bool,actions:{type:"array",maxItems:6,uniqueItems:true,items:{enum:["claim","reply","note","close","reopen","withdraw"]}}}),
 SupportEvent:obj({version,action,actor:{enum:["member","staff"]},message:nullable(str(4000)),state,createdAt:at,internal:bool}),
 SupportEnvelope:obj({...base,view,data:obj({items:{type:"array",maxItems:30,items:ref("SupportCase")},nextCursor:nullable({type:"string",minLength:61,maxLength:61}),case:nullable(ref("SupportCase")),events:{type:"array",maxItems:30,items:ref("SupportEvent")},nextBefore:nullable(version)})}),
 SupportMutation:{oneOf:[cmd("create",{view:{const:"mine"},expectedVersion:{const:0},category,subject:str(120),body:str(4000),detail:nullable(str(100)),reference:nullable(str(500)),source:nullable(str(500)),consent:{const:true}}),cmd("claim",{view:{const:"queue"},priority}),cmd("reply",{message:str(2000),nextState:{enum:["processing","waiting","resolved",null]}}),...["note","close","reopen","withdraw"].map(a=>cmd(a,{message:str(2000)}))]},
 SupportReceipt:obj({...base,id:uuid,opId:uuid,action,version,state,changed:bool})
};
