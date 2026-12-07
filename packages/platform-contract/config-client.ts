import {ApiError} from "./client.ts";
import {isPublishedConfig,configETag,type PublishedConfig} from "./config.ts";
export type ConfigCache={value:PublishedConfig;validatedAt:number};
type Fetcher=typeof fetch;
export class PublicConfigClient{
 private cache:ConfigCache|null=null;private inflight:Promise<{value:PublishedConfig|null;source:"published"|"last-valid"|"unavailable"}>|null=null;
 private url:string;private fetcher:Fetcher;private now:()=>number;
 constructor(url:string,fetcher:Fetcher=fetch,now=()=>Date.now()){this.url=url;this.fetcher=fetcher;this.now=now;}
 async read():Promise<{value:PublishedConfig|null;source:"published"|"last-valid"|"unavailable"}>{
  if(this.cache&&this.now()-this.cache.validatedAt<30000)return {value:this.cache.value,source:"published"};
  if(this.inflight)return this.inflight;
  this.inflight=this.load().finally(()=>{this.inflight=null});
  return this.inflight;
 }
 private async load():Promise<{value:PublishedConfig|null;source:"published"|"last-valid"|"unavailable"}>{
  try{
   const headers:Record<string,string>={accept:"application/json"};
   if(this.cache)headers["if-none-match"]=configETag(this.cache.value.revision);
   const r=await this.fetcher(this.url,{method:"GET",headers,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(3500)});
   if(r.status===304&&this.cache&&r.headers.get("etag")===configETag(this.cache.value.revision)){this.cache.validatedAt=this.now();return {value:this.cache.value,source:"published"};}
   if(!r.ok||!r.headers.get("content-type")?.includes("application/json"))throw new ApiError(r.status,"CONFIG_UNAVAILABLE",null);
   const raw=await r.text();if(raw.length>16000)throw Error("configuration too large");
   const value:unknown=JSON.parse(raw);
   if(!isPublishedConfig(value)||r.headers.get("etag")!==configETag(value.revision)||Date.parse(value.publishedAt)>this.now()+5000||(this.cache&&value.revision<this.cache.value.revision)||(this.cache&&value.revision===this.cache.value.revision&&JSON.stringify(value)!==JSON.stringify(this.cache.value)))throw Error("invalid configuration revision");
   this.cache={value,validatedAt:this.now()};return {value,source:"published"};
  }catch{
   if(this.cache&&this.now()-this.cache.validatedAt<=600000)return {value:this.cache.value,source:"last-valid"};
   return {value:null,source:"unavailable"};
  }
 }
}
