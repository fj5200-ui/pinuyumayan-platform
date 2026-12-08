import test from "node:test";import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {CMS_ROUTES,CMS_MODULES,workspaceForRoute,pathForRoute,existsPageForRoute} from "../apps/web/lib/cms-nav.ts";
test("CMS 路由登記：83 條且欄位完整",()=>{
 assert.equal(CMS_ROUTES.length,83);
 assert.ok(CMS_ROUTES.every(r=>typeof r.id==="string"&&r.id.startsWith("cms-")&&r.module.length>0&&r.title.length>0));
 assert.ok(CMS_MODULES.length>=2);
});
test("路徑對映與工作區歸類為確定性",()=>{
 assert.equal(pathForRoute("cms-culture"),"/cms/culture");
 assert.equal(pathForRoute("cms-dashboard"),"/cms/dashboard");
 const a=workspaceForRoute(CMS_ROUTES[0]);const b=workspaceForRoute(CMS_ROUTES[0]);
 assert.equal(a,b);assert.ok(a==="collaboration"||a==="system");
 assert.ok(CMS_ROUTES.every(r=>workspaceForRoute(r)==="collaboration"||workspaceForRoute(r)==="system"));
});
test("既有頁面偵測與規劃中視圖並存",()=>{
 const live=CMS_ROUTES.filter(r=>existsPageForRoute(r.id));
 const planned=CMS_ROUTES.filter(r=>!existsPageForRoute(r.id));
 assert.deepEqual(live.map(r=>r.id).sort(),["cms-community","cms-events","cms-news","cms-support"],"既有頁面路由對映應為確定集合");
 assert.equal(planned.length,CMS_ROUTES.length-live.length);
 assert.ok(planned.length>=70,"V2.9 尚有大量規劃中視圖待逐頁實作");
});
test("外殼檔案：容器查詢、雙降級、資料驅動接線",()=>{
 const css=readFileSync(new URL("../apps/web/app/cms-shell.css",import.meta.url),"utf8");
 assert.ok(css.includes("@container"),"應使用容器查詢斷點");
 assert.ok(css.includes("@media(prefers-reduced-motion:reduce)"),"系統減量動畫降級");
 assert.ok(css.includes("html[data-motion=reduce]"),"手動低動態降級");
 const tsx=readFileSync(new URL("../apps/web/components/cms-workspace.tsx",import.meta.url),"utf8");
 assert.ok(tsx.includes("cms-shell.css"),"外殼應引入響應式樣式");
 assert.ok(tsx.includes("routesByModule"),"選單應資料驅動");
 assert.ok(tsx.includes("existsPageForRoute"),"未上線視圖應標示規劃中");
});
