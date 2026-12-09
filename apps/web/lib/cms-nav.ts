// CMS 路由登記沿用 V2.9 單一來源；JSON 於建置時打包，執行時不讀取專案 docs。
import allRoutes from "../../../docs/design-v29/routes.json" with {type:"json"};
import {readFileSync,existsSync} from "node:fs";
import {resolve} from "node:path";
type RouteEntry={id:string;surface:string;module:string;title:string};
function walkUp(match:(dir:string)=>string|null,start=process.cwd()):string|null{
 let dir=resolve(start);
 for(let i=0;i<10;i++){
  const hit=match(dir);if(hit)return hit;
  const up=resolve(dir,"..");if(up===dir)return null;dir=up;
 }
 return null;
}
export const CMS_ROUTES:RouteEntry[]=allRoutes.filter(r=>r.surface==="cms");
export type WorkspaceSpace="collaboration"|"system";
const SYSTEM_PATTERN=/系統|搜尋|治理|金鑰|維運|監測/;
export function workspaceForRoute(r:RouteEntry):WorkspaceSpace{return SYSTEM_PATTERN.test(r.module)?"system":"collaboration";}
export function pathForRoute(id:string){return "/cms/"+id.replace(/^cms-/,"");}
export function existsPageForRoute(id:string,start=process.cwd()){
 if(!CMS_ROUTES.some(route=>route.id===id))return false;
 const slug=id.replace(/^cms-/,"");
 if(process.env.NODE_ENV!=="production"){
  const dir=walkUp(d=>{
   const a=resolve(d,"apps/web/app/cms");if(existsSync(a))return a;
   const b=resolve(d,"app/cms");if(existsSync(b))return b;return null;
  },start);
  if(dir)return existsSync(resolve(dir,slug,"page.tsx"));
 }
 // Runtime image contains compiled routes, not app/**/*.tsx.
 const manifest=walkUp(d=>{
  for(const rel of [".next/server/app-paths-manifest.json","apps/web/.next/server/app-paths-manifest.json"]){
   const file=resolve(d,rel);if(existsSync(file))return file;
  }
  return null;
 },start);
 if(!manifest)return false;
 try{
  const parsed:unknown=JSON.parse(readFileSync(manifest,"utf8"));
  if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))return false;
  const key="/cms/"+slug+"/page";
  const file=(parsed as Record<string,unknown>)[key];
  return typeof file==="string"&&file==="app/cms/"+slug+"/page.js";
 }catch{return false;}
}
export const CMS_MODULES:string[]=[...new Set(CMS_ROUTES.map(r=>r.module))];
export function routesByModule():Map<string,RouteEntry[]>{
 const m=new Map<string,RouteEntry[]>();
 for(const r of CMS_ROUTES){const a=m.get(r.module)??[];a.push(r);m.set(r.module,a);}
 return m;
}
