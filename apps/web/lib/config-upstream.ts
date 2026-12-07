import "server-only";
import {PublicConfigClient} from "../../../packages/platform-contract/config-client.ts";
import {SAFE_CONFIG} from "../../../packages/platform-contract/config.ts";
let client:PublicConfigClient|null=null;let origin="";
export async function readPublicConfig(){
 try{
  const u=new URL(process.env.STATUS_API_ORIGIN??"");
  if(!["http:","https:"].includes(u.protocol)||u.username||u.password||u.pathname!=="/"||u.search||u.hash)throw Error("bad origin");
  if(!client||origin!==u.origin){origin=u.origin;client=new PublicConfigClient(new URL("/api/v1/config/public",u).href);}
  const r=await client.read();
  return {config:r.value?.config??SAFE_CONFIG,revision:r.value?.revision??null,source:r.source};
 }catch{return {config:SAFE_CONFIG,revision:null,source:"unavailable" as const};}
}
