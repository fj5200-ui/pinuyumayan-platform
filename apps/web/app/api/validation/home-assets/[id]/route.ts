import {readPrivateHeroAsset} from "../../../../../lib/home-upstream";
export const dynamic="force-dynamic";
export async function GET(_req:Request,{params}:{params:Promise<{id:string}>}){
 const {id}=await params;const b=await readPrivateHeroAsset(id);
 if(!b)return new Response(null,{status:404,headers:{"cache-control":"no-store"}});
 return new Response(b,{headers:{"content-type":"image/webp","cache-control":"private, no-store","x-content-type-options":"nosniff","x-robots-tag":"noindex, nofollow"}});
}
