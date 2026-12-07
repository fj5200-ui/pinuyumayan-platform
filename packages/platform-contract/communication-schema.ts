import {GENERATION} from "./status.ts";
import {CONTACT_MODES,CONVERSATION_STATES} from "./communication.ts";
const obj=(properties:Record<string,unknown>)=>({type:"object",additionalProperties:false,required:Object.keys(properties),properties});
const str=(maxLength:number,minLength=0)=>({type:"string",minLength,maxLength});
const nul=(s:object)=>({anyOf:[s,{type:"null"}]});
const uuid={type:"string",format:"uuid"};
const iso={type:"string",format:"date-time"};
const handle={type:"string",minLength:3,maxLength:32,pattern:"^[a-z][a-z0-9-]{1,30}[a-z0-9]$"};
const context={type:"string",pattern:"^[a-f0-9]{64}$"};
const seq={type:"string",pattern:"^[1-9][0-9]{0,18}$"};
const count={type:"integer",minimum:0,maximum:2147483647};
const bool={type:"boolean"};
const prefs=obj({discoverable:bool,mode:{enum:[...CONTACT_MODES]},shareRead:bool});
const conversation=obj({id:uuid,peer:handle,state:{enum:[...CONVERSATION_STATES]},direction:{enum:["incoming","outgoing"]},updatedAt:iso,unread:count,canSend:bool,blockedBySelf:bool});
const msg=obj({seq,clientId:uuid,own:bool,text:str(2000,1),sentAt:iso,status:{enum:["saved","read",null]}});
const base={schemaVersion:{const:"1.0.0"},generation:{const:GENERATION},scope:{const:"self"},context};
const envelope=(view:string,data:object)=>obj({...base,view:{const:view},data});
const command=(action:string,props:Record<string,unknown>)=>obj({context,action:{const:action},...props});
export const communicationSchemas={
 ContactPreferences:prefs,
 ContactSettings:obj({version:count,preferences:{$ref:"#/components/schemas/ContactPreferences"},ownHandle:nul(handle)}),
 Conversation:conversation,PrivateMessage:msg,
 CommunicationEnvelope:{oneOf:[
  envelope("settings",{$ref:"#/components/schemas/ContactSettings"}),
  envelope("people",obj({following:{type:"array",maxItems:500,uniqueItems:true,items:handle},blocked:{type:"array",maxItems:500,uniqueItems:true,items:handle}})),
  envelope("lookup",obj({handle,following:bool,blocked:bool})),
  envelope("inbox",obj({items:{type:"array",maxItems:30,items:{$ref:"#/components/schemas/Conversation"}},nextCursor:nul(str(61,61))})),
  envelope("thread",obj({conversation:{$ref:"#/components/schemas/Conversation"},items:{type:"array",maxItems:30,items:{$ref:"#/components/schemas/PrivateMessage"}},nextBefore:nul(seq)}))
 ]},
 CommunicationMutation:{oneOf:[
 command("preferences",{expectedVersion:count,preferences:{$ref:"#/components/schemas/ContactPreferences"}}),
 command("relationship",{handle,operation:{enum:["follow","unfollow","block","unblock"]}}),
 command("start",{handle}),command("decide",{id:uuid,accept:bool}),
 command("send",{id:uuid,clientId:uuid,text:str(2000,1)}),command("read",{id:uuid,through:seq})
 ].map((x)=>x)},
 CommunicationReceipt:obj({...base,action:{enum:["preferences","relationship","start","decide","send","read"]},changed:bool,conversationId:nul(uuid),messageSeq:nul(seq)})
};
