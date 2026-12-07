import {REPORT_CATEGORIES,CASE_STATES,RISKS} from "./moderation.ts";
import {GENERATION} from "./status.ts";
const obj=(properties:Record<string,unknown>)=>({type:"object",additionalProperties:false,required:Object.keys(properties),properties});
const nullable=(s:object)=>({anyOf:[s,{type:"null"}]});
const ref=(n:string)=>({$ref:"#/components/schemas/"+n});
const id={type:"string",format:"uuid"},context={type:"string",pattern:"^[a-f0-9]{64}$"},ver={type:"integer",minimum:1,maximum:2147483647},expectedVersion={type:"integer",minimum:1,maximum:2147483646};
const str=(maxLength:number)=>({type:"string",minLength:1,maxLength});
const category={enum:Object.keys(REPORT_CATEGORIES)},risk={enum:Object.keys(RISKS)},state={enum:Object.keys(CASE_STATES)},bool={type:"boolean"};
const base={schemaVersion:{const:"1.0.0"},generation:{const:GENERATION},scope:{const:"self"},context};
const cmd=(action:string,extra:Record<string,unknown>)=>obj({context,action:{const:action},id,...extra});
export const moderationSchemas={
 ReportItem:obj({id,targetId:id,targetKind:{enum:["post","comment"]},targetVersion:ver,version:ver,category,risk,state,updatedAt:{type:"string",format:"date-time"},detail:nullable(str(1000)),evidence:nullable(str(3000)),decisionReason:nullable(str(500)),appealReason:nullable(str(1000)),finalReason:nullable(str(500)),canClaim:bool,canClassify:bool,canDecide:bool,canRestrict:bool,canAppeal:bool}),
 ReportEnvelope:obj({...base,view:{enum:["mine","received","review"]},data:obj({items:{type:"array",maxItems:30,items:ref("ReportItem")},nextCursor:nullable({type:"string",minLength:61,maxLength:61})})}),
 ReportMutation:{oneOf:[cmd("create",{targetId:id,targetVersion:ver,category,detail:str(1000)}),cmd("claim",{expectedVersion,risk}),cmd("classify",{expectedVersion,risk}),cmd("decide",{expectedVersion,decision:{enum:["dismiss","restrict","restore","uphold"]},reason:str(500)}),cmd("appeal",{expectedVersion,reason:str(1000)})]},
 ReportReceipt:obj({...base,action:{enum:["create","claim","classify","decide","appeal"]},id,version:ver,state,changed:bool})
};