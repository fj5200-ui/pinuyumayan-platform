import {isUuid,isIdentity,type Identity} from "./identity.ts";
import {isHomeConfig,type HomeConfig,SAFE_HOME} from "./home.ts";
import {isContext} from "./communication.ts";
export const STATES=["draft","submitted","returned","approved","published","archived"] as const;
export type DraftState=typeof STATES[number];
export const ACTIONS=["create","save","submit","return","approve","publish","archive"] as const;
export type DraftAction=typeof ACTIONS[number];
export type HomeEdit={title:string;summary:string;todayEnabled:boolean;servicesEnabled:boolean};
export type HomeMutation={context:string;action:DraftAction;id:string;expectedVersion:number;note:string;edit?:HomeEdit};
export type HomeDraft={id:string;authorId:string;reviewerId:string|null;state:DraftState;version:number;baseRevision:number;publishedRevision:number|null;config:HomeConfig;note:string;updatedAt:string};
export type WorkflowSnapshot={context:string;identity:Identity;activeRevision:number;activeConfig:HomeConfig;drafts:HomeDraft[]};
export type MutationReceipt={id:string;version:number;state:DraftState;publishedRevision:number|null};
export type HomeRestoreInput={context:string;id:string;activeRevision:number;sourceRevision:number;note:string};
export type HomeRevision={revision:number;config:HomeConfig;publishedAt:string};
export type HomeRevisionPage={context:string;activeRevision:number;items:HomeRevision[];nextBefore:number|null};
const record=(v:unknown):v is Record<string,unknown>=>typeof v==="object"&&v!==null&&!Array.isArray(v);
const exact=(v:Record<string,unknown>,k:string[])=>Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const integer=(x:unknown,min=1):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min;
const plain=(x:unknown,max:number,empty=false):x is string=>typeof x==="string"&&x.length<=max&&(empty||x.trim().length>0)&&x===x.trim()&&!/[<>&\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(x);
export function parseHomeRevisionQuery(value:unknown):{before:number|null}|null{
 if(!record(value))return null;
 if(Object.keys(value).length===0)return {before:null};
 if(!exact(value,["before"])||typeof value.before!=="string"||!/^[1-9][0-9]{0,15}$/.test(value.before))return null;
 const before=Number(value.before);
 return integer(before)&&String(before)===value.before?{before}:null;
}
export function isHomeRestoreInput(value:unknown):value is HomeRestoreInput{
 return record(value)&&exact(value,["context","id","activeRevision","sourceRevision","note"])
  &&isContext(value.context)&&isUuid(value.id)&&integer(value.activeRevision)
  &&integer(value.sourceRevision)&&value.sourceRevision<value.activeRevision&&plain(value.note,240);
}
export function isHomeRevisionPage(value:unknown):value is HomeRevisionPage{
 if(!record(value)||!exact(value,["context","activeRevision","items","nextBefore"])
  ||!isContext(value.context)||!integer(value.activeRevision)||!Array.isArray(value.items)||value.items.length>10)return false;
 let prior=value.activeRevision;
 for(const item of value.items){
  if(!record(item)||!exact(item,["revision","config","publishedAt"])||!integer(item.revision)||item.revision>=prior
   ||!isHomeConfig(item.config)||typeof item.publishedAt!=="string"||!Number.isFinite(Date.parse(item.publishedAt)))return false;
  prior=item.revision;
 }
 return value.nextBefore===null||(value.items.length===10&&value.nextBefore===prior);
}
export function homeEdit(config:HomeConfig):HomeEdit{return {title:config.title,summary:config.summary,todayEnabled:config.sections.some(x=>x.id==="today"&&x.enabled),servicesEnabled:config.sections.some(x=>x.id==="services"&&x.enabled)};}
export function isHomeEdit(v:unknown):v is HomeEdit{return record(v)&&exact(v,["title","summary","todayEnabled","servicesEnabled"])&&plain(v.title,80)&&plain(v.summary,240)&&typeof v.todayEnabled==="boolean"&&typeof v.servicesEnabled==="boolean"&&isHomeConfig({...SAFE_HOME,title:v.title,summary:v.summary});}
export function isHomeMutation(v:unknown):v is HomeMutation{
 if(!record(v)||!isContext(v.context)||!ACTIONS.includes(v.action as DraftAction)||!isUuid(v.id)||!integer(v.expectedVersion,0)||!plain(v.note,240,true))return false;
 const fields=["context","action","id","expectedVersion","note"];
 if(v.action==="save")return exact(v,[...fields,"edit"])&&v.expectedVersion>0&&isHomeEdit(v.edit);
 return exact(v,fields)&&(v.action==="create"?v.expectedVersion===0:v.expectedVersion>0)&&(v.action==="create"||v.note.length>0);
}
export function isHomeDraft(v:unknown):v is HomeDraft{return record(v)&&exact(v,["id","authorId","reviewerId","state","version","baseRevision","publishedRevision","config","note","updatedAt"])&&isUuid(v.id)&&isUuid(v.authorId)&&(v.reviewerId===null||isUuid(v.reviewerId))&&STATES.includes(v.state as DraftState)&&integer(v.version)&&integer(v.baseRevision)&&(v.publishedRevision===null||integer(v.publishedRevision))&&isHomeConfig(v.config)&&plain(v.note,240,true)&&typeof v.updatedAt==="string"&&Number.isFinite(Date.parse(v.updatedAt));}
export function isWorkflowSnapshot(v:unknown):v is WorkflowSnapshot{return record(v)&&exact(v,["context","identity","activeRevision","activeConfig","drafts"])&&isContext(v.context)&&isIdentity(v.identity)&&integer(v.activeRevision)&&isHomeConfig(v.activeConfig)&&Array.isArray(v.drafts)&&v.drafts.length<=20&&v.drafts.every(isHomeDraft);}
export function isMutationReceipt(v:unknown):v is MutationReceipt{return record(v)&&exact(v,["id","version","state","publishedRevision"])&&isUuid(v.id)&&integer(v.version)&&STATES.includes(v.state as DraftState)&&(v.publishedRevision===null||integer(v.publishedRevision));}
export function permittedActions(identity:Identity,draft:HomeDraft):DraftAction[]{
 if(identity.level==="password")return [];
 const own=identity.id===draft.authorId,role=(r:string)=>identity.grants.some(g=>g.scope==="home"&&g.role===r);
 const out:DraftAction[]=[];
 if(own&&role("content-editor")&&["draft","returned"].includes(draft.state))out.push("save","submit","archive");
 if(!own&&role("content-reviewer")&&draft.state==="submitted")out.push("approve","return");
 if(!own&&draft.reviewerId!==identity.id&&role("content-publisher")&&draft.state==="approved")out.push("publish");
 return out;
}
export const homeMutationSchema={type:"object",additionalProperties:false,required:["context","action","id","expectedVersion","note"],properties:{context:{type:"string",pattern:"^[a-f0-9]{64}$"},action:{enum:[...ACTIONS]},id:{type:"string",format:"uuid"},expectedVersion:{type:"integer",minimum:0,maximum:Number.MAX_SAFE_INTEGER},note:{type:"string",maxLength:240},edit:{type:"object",additionalProperties:false,required:["title","summary","todayEnabled","servicesEnabled"],properties:{title:{type:"string",minLength:1,maxLength:80},summary:{type:"string",minLength:1,maxLength:240},todayEnabled:{type:"boolean"},servicesEnabled:{type:"boolean"}}}}} as const;
const revisionSchema={type:"integer",minimum:1,maximum:Number.MAX_SAFE_INTEGER} as const;
export const homeRestoreInputSchema={type:"object",additionalProperties:false,
 required:["context","id","activeRevision","sourceRevision","note"],
 properties:{context:homeMutationSchema.properties.context,id:homeMutationSchema.properties.id,
  activeRevision:revisionSchema,sourceRevision:revisionSchema,note:{type:"string",minLength:1,maxLength:240}},
} as const;
