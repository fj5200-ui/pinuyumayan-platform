// CMS 路由登記（eng-02-04）：以 docs/design-v29/routes.json 為單一事實來源，
// 提供 83 條 surface=cms 路由的工作區歸類、模組分組與路徑對映；僅供伺服器端使用。
// 路徑解析：從 cwd 向上搜尋 repo 根（webpack 打包下 import.meta.url 為 webpack:// 不可用）。
import {readFileSync,existsSync} from "node:fs";
import {resolve} from "node:path";
type RouteEntry={id:string;surface:string;module:string;title:string};
function walkUp(match:(dir:string)=>string|null):string|null{
 let dir=process.cwd();
 for(let i=0;i<10;i++){
  const hit=match(dir);if(hit)return hit;
  const up=resolve(dir,"..");if(up===dir)return null;dir=up;
 }
 return null;
}
const routesPath=walkUp(d=>{const p=resolve(d,"docs/design-v29/routes.json");return existsSync(p)?p:null;})
 ?? walkUp(d=>{const p=resolve(d,"docs/design-v29/routes.json");return p;});
if(!routesPath)throw new Error("docs/design-v29/routes.json not found from cwd upward walk");
const allRoutes=JSON.parse(readFileSync(routesPath,"utf8")) as RouteEntry[];
export const CMS_ROUTES:RouteEntry[]=allRoutes.filter(r=>r.surface==="cms");
export type WorkspaceSpace="collaboration"|"system";
const SYSTEM_PATTERN=/系統|搜尋|治理|金鑰|維運|監測/;
export function workspaceForRoute(r:RouteEntry):WorkspaceSpace{return SYSTEM_PATTERN.test(r.module)?"system":"collaboration";}
export function pathForRoute(id:string){return "/cms/"+id.replace(/^cms-/,"");}
export function existsPageForRoute(id:string){
 const dir=walkUp(d=>{
  const a=resolve(d,"apps/web/app/cms");if(existsSync(a))return a;
  const b=resolve(d,"app/cms");if(existsSync(b))return b;return null;});
 if(!dir)return false;
 return existsSync(resolve(dir,id.replace(/^cms-/,""),"page.tsx"));
}
export const CMS_MODULES:string[]=[...new Set(CMS_ROUTES.map(r=>r.module))];
export function routesByModule():Map<string,RouteEntry[]>{
 const m=new Map<string,RouteEntry[]>();
 for(const r of CMS_ROUTES){const a=m.get(r.module)??[];a.push(r);m.set(r.module,a);}
 return m;
}
