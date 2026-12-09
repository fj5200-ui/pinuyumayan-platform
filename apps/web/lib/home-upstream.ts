import "server-only";
import {discardResponse,readBoundedJson} from "./bounded-json.ts";
import {isHomeSnapshot,SAFE_HOME,PREVIEW_ASSETS,canUsePrivatePreview,type HomeSnapshot,type GalleryItem} from "../../../packages/platform-contract/home.ts";
import {readFile,stat} from "node:fs/promises";
import {createHash} from "node:crypto";
import path from "node:path";
export async function readHome():Promise<HomeSnapshot|null>{
 try{
  const base=new URL(process.env.STATUS_API_ORIGIN??"");
  if(!["http:","https:"].includes(base.protocol)||base.username||base.password||base.pathname!=="/"||base.search||base.hash)throw Error("invalid origin");
  const r=await fetch(new URL("/api/v1/home/public",base),{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(3500),headers:{accept:"application/json"}});
  if(!r.ok||!r.headers.get("content-type")?.includes("application/json")){await discardResponse(r);return null;}
  const d=await readBoundedJson(r,32000);return isHomeSnapshot(d)?d:null;
 }catch{return null;}
}
export function privatePreviewEnabled(){return canUsePrivatePreview(process.env.PRIVATE_HOME_PREVIEW_GENERATION,process.env.PRIVATE_HOME_ASSET_DIR);}
export function privateGallery():GalleryItem[]{
 if(!privatePreviewEnabled())return [];
 return PREVIEW_ASSETS.map((a,i)=>({id:a.id,title:"提供插畫 "+String(i+1).padStart(2,"0"),alt:"使用者提供的原始設計插畫 "+(i+1),credit:"W1 V2.9 設計交接；文化與公開權利待核對",url:"/api/validation/home-assets/"+a.id}));
}
async function verifiedBytes(dir:string,id:string,sha:string):Promise<ArrayBuffer|null>{
 try{
  const file=path.join(dir,id+".webp");
  const s=await stat(file);if(!s.isFile()||s.size<12||s.size>8*1024*1024)return null;
  const b=await readFile(file);if(b.toString("ascii",0,4)!=="RIFF"||b.toString("ascii",8,12)!=="WEBP"||createHash("sha256").update(b).digest("hex")!==sha)return null;
  return Uint8Array.from(b).buffer;
 }catch{return null;}
}
export async function readPrivateHeroAsset(id:string){
 if(!privatePreviewEnabled())return null;
 const asset=PREVIEW_ASSETS.find(x=>x.id===id);if(!asset)return null;
 return verifiedBytes(process.env.PRIVATE_HOME_ASSET_DIR!,asset.id,asset.sha256);
}
export async function readPublicHeroAsset(id:string){
 const dir=process.env.PUBLIC_HOME_ASSET_DIR;if(!dir||!dir.startsWith("/"))return null;
 const snapshot=await readHome();const asset=snapshot?.assets.find(x=>x.id===id);if(!asset)return null;
 return verifiedBytes(dir,asset.id,asset.sha256);
}
export async function homePageData(){
 const published=await readHome();
 const publicItems:GalleryItem[]=(published?.assets??[]).map(a=>({id:a.id,title:a.title,alt:a.alt,credit:a.credit,url:"/api/v1/home/assets/"+a.id}));
 const preview=privateGallery();
 return {config:published?.config??SAFE_HOME,revision:published?.revision??null,items:publicItems.length?publicItems:preview,preview:publicItems.length===0&&preview.length>0,publicAssetCount:publicItems.length};
}
