import {GENERATION} from "./status.ts";
const kind={enum:["culture","places","language","events","news","knowledge"]};
const id={type:"string",maxLength:64,pattern:"^[a-fA-F0-9-]+$"};
const object=(properties:Record<string,unknown>)=>({type:"object",additionalProperties:false,required:Object.keys(properties),properties});
const hit=object({kind,id,routeKey:{type:"string",minLength:1,maxLength:100},title:{type:"string",minLength:1,maxLength:300},excerpt:{type:"string",maxLength:500},category:{type:"string",minLength:1,maxLength:120},dialect:{enum:[null,"Nanwang","Zhiben","Jianhe","Xiqun"]},publishedAt:{type:["string","null"],format:"date-time"},score:{type:"integer",minimum:0,maximum:100000}});
const base={schemaVersion:{const:"1.1.0"},generation:{const:GENERATION},scope:{const:"public"}};
export const searchSchemas={SearchHit:hit,SearchResult:object({...base,total:{type:"integer",minimum:0},page:{type:"integer",minimum:1,maximum:2000},limit:{type:"integer",minimum:1,maximum:50},facets:{type:"array",minItems:6,maxItems:6,items:object({kind,count:{type:"integer",minimum:0}})},items:{type:"array",maxItems:50,items:{$ref:"#/components/schemas/SearchHit"}}}),RelatedResult:object({...base,sourceKind:kind,sourceId:id,items:{type:"array",maxItems:8,items:object({item:{$ref:"#/components/schemas/SearchHit"},reason:{enum:["editorial-event","reviewed"]}})}})};
