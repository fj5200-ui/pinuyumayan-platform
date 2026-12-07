import {SEARCH_TYPES,isSearchKind,type SearchKind} from "./search.ts";
import {GENERATION} from "./status.ts";
export type GovernanceRow={kind:SearchKind;publicCount:number;pendingAliases:number;effectiveAliases:number;deniedOrRevokedAliases:number};
export type SearchGovernance={generation:typeof GENERATION;scope:"system";kinds:GovernanceRow[]};
const obj=(v:unknown):v is Record<string,unknown>=>typeof v==="object"&&v!==null&&!Array.isArray(v);
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const count=(v:unknown)=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
export function isSearchGovernance(v:unknown):v is SearchGovernance{
 return obj(v)&&exact(v,["generation","scope","kinds"])&&v.generation===GENERATION&&v.scope==="system"&&Array.isArray(v.kinds)&&v.kinds.length===Object.keys(SEARCH_TYPES).length&&v.kinds.every(x=>obj(x)&&exact(x,["kind","publicCount","pendingAliases","effectiveAliases","deniedOrRevokedAliases"])&&isSearchKind(x.kind)&&count(x.publicCount)&&count(x.pendingAliases)&&count(x.effectiveAliases)&&count(x.deniedOrRevokedAliases))&&new Set(v.kinds.map(x=>x.kind)).size===v.kinds.length;
}
