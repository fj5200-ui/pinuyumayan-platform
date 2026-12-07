import {SEARCH_TYPES} from "./search.ts";
const obj=(properties:Record<string,unknown>)=>({type:"object",additionalProperties:false,required:Object.keys(properties),properties});
const str=(maxLength:number,minLength=0)=>({type:"string",minLength,maxLength});
const nullable=(s:object)=>({anyOf:[s,{type:"null"}]});
const fields={displayName:str(80,1),handle:str(32,3),indigenousName:str(80),village:str(100),bio:str(1000),visibility:{enum:["private","public"]},showIndigenousName:{type:"boolean"},showVillage:{type:"boolean"},showBio:{type:"boolean"}};
const kind={enum:Object.keys(SEARCH_TYPES)};
const target=obj({kind,id:str(64,1)});
export const memberSchemas={
 ProfileUpdate:obj({expectedVersion:{type:"integer",minimum:0},profile:obj(fields)}),
 OwnProfile:obj({...fields,handle:str(32),version:{type:"integer",minimum:0},updatedAt:nullable({type:"string",format:"date-time"}),validationOnly:{const:true}}),
 VisitorProfile:obj({handle:fields.handle,displayName:fields.displayName,indigenousName:nullable(str(80,1)),village:nullable(str(100,1)),bio:nullable(str(1000,1))}),
 VisitorPreview:obj({profile:nullable({$ref:"#/components/schemas/VisitorProfile"}),validationOnly:{const:true}}),
 BookmarkStatus:obj({saved:{type:"boolean"},available:{type:"boolean"}}),
 BookmarkMutation:{oneOf:[obj({action:{const:"set"},target,saved:{type:"boolean"}}),obj({action:{const:"remove"},targets:{type:"array",minItems:1,maxItems:50,uniqueItems:true,items:target}})]},
 BookmarkReceipt:obj({changed:{type:"integer",minimum:0,maximum:50}}),
 BookmarkResult:obj({total:{type:"integer",minimum:0,maximum:10000},items:{type:"array",maxItems:50,items:obj({kind,id:str(64,1),savedAt:{type:"string",format:"date-time"},item:nullable({$ref:"#/components/schemas/SearchHit"})})},nextCursor:nullable(str(61,61)),query:obj({q:str(100),kind:{enum:["all",...Object.keys(SEARCH_TYPES)]},sort:{enum:["newest","oldest"]},limit:{type:"integer",minimum:1,maximum:50},cursor:nullable(str(61,61))})})
};
