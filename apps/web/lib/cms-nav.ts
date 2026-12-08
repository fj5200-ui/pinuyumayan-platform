// CMS 路由登記（eng-02-04）：以 docs/design-v29/routes.json 為單一事實來源，
// 提供 83 條 surface=cms 路由的工作區歸類、模組分組與路徑對映；僅供伺服器端使用。
import {readFileSync,existsSync} from "node:fs";
type RouteEntry={id:string;surface:string;module:string;title:string};
const routesUrl=new URL("../../../docs/design-v29/routes.json",import.meta.url);
const allRoutes=JSON.parse(readFileSync(routesUrl,"utf8")) as RouteEntry[];
export const CMS_ROUTES:RouteEntry[]=allRoutes.filter(r=>r.surface==="cms");
export type WorkspaceSpace="collaboration"|"system";
const SYSTEM_PATTERN=/系統|搜尋|治理|金鑰|維運|監測/;
export function workspaceForRoute(r:RouteEntry):WorkspaceSpace{return SYSTEM_PATTERN.test(r.module)?"system":"collaboration";}
export function pathForRoute(id:string){return "/cms/"+id.replace(/^cms-/,"");}
export function existsPageForRoute(id:string){const p=new URL("../app/cms/"+id.replace(/^cms-/,"")+"/page.tsx",import.meta.url);return existsSync(p);}
export const CMS_MODULES:string[]=[...new Set(CMS_ROUTES.map(r=>r.module))];
export function routesByModule():Map<string,RouteEntry[]>{
 const m=new Map<string,RouteEntry[]>();
 for(const r of CMS_ROUTES){const a=m.get(r.module)??[];a.push(r);m.set(r.module,a);}
 return m;
}
