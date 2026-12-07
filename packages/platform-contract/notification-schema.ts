import {FILTERS,EVENTS} from "./notifications.ts";
import {GENERATION} from "./status.ts";
const obj=(properties:Record<string,unknown>)=>({type:"object",additionalProperties:false,required:Object.keys(properties),properties});
const id={type:"string",pattern:"^[sc]:[1-9]\\d{0,18}$"},cursor={type:"string",maxLength:50};
const nullable=(s:object)=>({anyOf:[s,{type:"null"}]});
const count={type:"integer",minimum:0,maximum:2147483647};
const target={oneOf:[obj({kind:{const:"devices"},id:{type:"null"}}),obj({kind:{enum:["news","events"]},id:{type:"string",format:"uuid"}})]};
const query=obj({filter:{enum:[...FILTERS]},limit:{type:"integer",minimum:1,maximum:50},cursor:nullable(cursor)});
export const notificationSchemas={
 NotificationItem:obj({id,event:{enum:[...EVENTS]},category:{enum:["security","system"]},occurredAt:{type:"string",format:"date-time"},read:{type:"boolean"},hidden:{type:"boolean"},target}),
 NotificationInbox:obj({schemaVersion:{const:"1.0.0"},generation:{const:GENERATION},scope:{const:"self"},total:count,unread:count,latest:nullable(cursor),nextCursor:nullable(cursor),query,items:{type:"array",maxItems:50,items:{$ref:"#/components/schemas/NotificationItem"}}}),
 NotificationMutation:{oneOf:[obj({action:{enum:["read","unread","hide","restore"]},ids:{type:"array",minItems:1,maxItems:50,uniqueItems:true,items:id}}),obj({action:{const:"readAll"},through:cursor})]},
 NotificationReceipt:obj({changed:count})
};