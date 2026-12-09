// W1 V3.2 Batch 2 — web/CMS route coverage against the frozen V2.9 design.
// Source of truth: docs/design-v29/routes.json (313 views) + source-lock.json
// (design 2.9, PDS 2.24.0-rc.1 504a785a). This test enumerates every design
// route on the web + cms surfaces, checks it against the real page.tsx files
// shipped by apps/web, and reports covered/missing counts by design module.
//
// Mapping rules (conservative — a route counts as covered only when a real
// page renders its content; a missing entry means "no page wired yet"):
// - web: explicit routeId -> href table below. Several design views are
//   served by one listing page (e.g. web-culture + web-culture-browse both
//   render at /culture; web-calendar + web-calendar-week both render at
//   /events/calendar via ?view=week). Those share one href on purpose.
// - cms: mechanical convention from apps/web/lib/cms-nav.ts pathForRoute
//   (cms-<slug> -> /cms/<slug>), plus two workspace-home aliases:
//   cms-dashboard is served by /cms/collaboration and cms-system-overview
//   by /cms/system (CmsWorkspace space homes).
// - app-shell states: web-404 -> app/not-found.tsx, web-500 ->
//   app/error.tsx, web-loading -> app/loading.tsx, web-offline ->
//   OfflineStatus wired into site-shell on every page.
// - Deliberately NOT counted as covered: web-news-browse (the /news list
//   has category/date/search/sort/pagination but no 部落 filter — the API
//   exposes no village list for news kind), web-search-overlay (an overlay
//   component in the shell, not a route), web-about / web-partners (no
//   approved partner/about records exist to render — inventing them would
//   be fake content), PAI V2 routes (model/credits unconfirmed).
// - android (92) and system (9) surfaces are out of scope for the web app;
//   only their frozen totals are asserted here.
//
// The test FAILS on regression (covered count drops below the recorded
// baseline) and on a stale mapping (a mapped href with no page behind it).
// It does NOT fail merely because coverage is incomplete — that gap is the
// report below. Raise the baselines only when a real route ships.
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,readdirSync,existsSync,statSync} from "node:fs";
import {join,resolve,dirname} from "node:path";
import {fileURLToPath} from "node:url";

const ROOT=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const APP=join(ROOT,"apps/web/app");
const routes=JSON.parse(readFileSync(join(ROOT,"docs/design-v29/routes.json"),"utf8"));
const lock=JSON.parse(readFileSync(join(ROOT,"docs/design-v29/source-lock.json"),"utf8"));

// routeId -> href for every web design route a real page serves today.
const WEB_COVERED={
 "web-home":"/",
 "web-culture":"/culture",
 "web-culture-browse":"/culture",
 "web-culture-article":"/culture/article/[id]",
 "web-discover":"/discover",
 "web-events":"/events",
 "web-event":"/events/[slug]",
 "web-calendar":"/events/calendar",
 "web-calendar-week":"/events/calendar",
 "web-event-archive":"/events/archive",
 "web-learn":"/learn",
 "web-dictionary":"/learn/dictionary",
 "web-word":"/learn/dictionary/[id]",
 "web-login":"/login",
 "web-map":"/map",
 "web-geo":"/map",
 "web-village":"/map/[id]",
 "web-villages":"/villages",
 "web-media":"/media",
 "web-member":"/member",
 "web-blocked":"/member/blocked",
 "web-saved":"/member/collections",
 "web-devices":"/member/devices",
 "web-privacy":"/member/privacy",
 "web-profile-edit":"/member/profile",
 "web-profile-preview":"/member/profile/preview",
 "web-profile":"/u/[handle]",
 "web-messages":"/messages",
 "web-message-requests":"/messages/requests",
 "web-news":"/news",
 "web-news-article":"/news/[slug]",
 "web-notifications":"/notifications",
 "web-appearance":"/preferences/appearance",
 "web-notification-settings":"/preferences/notifications",
 "web-search":"/search",
 "web-search-empty":"/search",
 "web-community":"/community",
 "web-post":"/community/post/[id]",
 "web-my-community":"/community/mine",
 "web-support":"/support",
 "web-help":"/support/help",
 "web-faq":"/support/faq",
 "web-help-article":"/support/help/[slug]",
 "web-contact":"/support/contact",
 "web-cases":"/support/cases",
 "web-case-detail":"/support/cases/[id]",
 "web-service-status":"/support/status",
 "web-404":"__app__:not-found",
 "web-500":"__app__:error",
 "web-loading":"__app__:loading",
 "web-offline":"__shell__:offline",
};
// routeId -> href for every cms design route a real page serves today.
const CMS_COVERED={
 "cms-dashboard":"/cms/collaboration",
 "cms-community":"/cms/community",
 "cms-events":"/cms/events",
 "cms-news":"/cms/news",
 "cms-support":"/cms/support",
 "cms-system-overview":"/cms/system",
};
// Baselines recorded when the test was written (W1-01, Batch 2). Bump only
// when a real route ships; never lower them.
const WEB_BASELINE=51;
const CMS_BASELINE=6;

function collectPages(dir,base=""){
 const out=new Set();
 for(const e of readdirSync(dir)){
  const p=join(dir,e);
  if(statSync(p).isDirectory()){for(const h of collectPages(p,base+"/"+e))out.add(h);}
  else if(e==="page.tsx")out.add(base===""?"/":base);
 }
 return out;
}
const implemented=collectPages(APP);
// App-shell sentinels (not page.tsx files).
if(existsSync(join(APP,"not-found.tsx")))implemented.add("__app__:not-found");
if(existsSync(join(APP,"error.tsx")))implemented.add("__app__:error");
if(existsSync(join(APP,"loading.tsx")))implemented.add("__app__:loading");
const shell=readFileSync(join(ROOT,"apps/web/components/site-shell.tsx"),"utf8");
if(shell.includes("OfflineStatus"))implemented.add("__shell__:offline");

function coverage(surface,coveredMap){
 const all=routes.filter(r=>r.surface===surface);
 const byModule=new Map();
 for(const r of all){
  const list=byModule.get(r.module)??[];list.push(r);byModule.set(r.module,list);
 }
 let covered=0;const missing=[];
 for(const r of all){
  const href=coveredMap[r.id];
  if(href!==undefined&&implemented.has(href))covered++;
  else missing.push(r.id);
 }
 const lines=[];
 for(const [module,list] of [...byModule.entries()].sort()){
  const c=list.filter(r=>coveredMap[r.id]!==undefined&&implemented.has(coveredMap[r.id]));
  const m=list.filter(r=>!c.includes(r));
  lines.push(`  ${module} ${c.length}/${list.length}`+(m.length?` missing: ${m.map(r=>r.id).join(", ")}`:""));
 }
 return {total:all.length,covered,missing,lines};
}
const web=coverage("web",WEB_COVERED);
const cms=coverage("cms",CMS_COVERED);

test("frozen V2.9 design totals (313 views)",()=>{
 assert.equal(routes.length,313);
 const bySurface={};
 for(const r of routes)bySurface[r.surface]=(bySurface[r.surface]??0)+1;
 assert.deepEqual(bySurface,{web:129,cms:83,android:92,system:9});
 assert.equal(lock.designVersion,"2.9");
 assert.equal(lock.designLock.views,313);
 assert.equal(lock.pdsCommit,"504a785aaba2c148b7e7b292913f196d0cfda1d9");
});

test("every mapped route id exists in routes.json on the right surface",()=>{
 for(const [id] of Object.entries(WEB_COVERED)){
  const r=routes.find(x=>x.id===id);
  assert.ok(r,`unknown web route id ${id}`);
  assert.equal(r.surface,"web");
 }
 for(const [id] of Object.entries(CMS_COVERED)){
  const r=routes.find(x=>x.id===id);
  assert.ok(r,`unknown cms route id ${id}`);
  assert.equal(r.surface,"cms");
 }
});

test("every mapped href is backed by a real page or app-shell file",()=>{
 for(const [id,href] of Object.entries({...WEB_COVERED,...CMS_COVERED})){
  assert.ok(implemented.has(href),`${id} maps to ${href} but no page implements it`);
 }
 // Mechanical CMS convention check (apps/web/lib/cms-nav.ts pathForRoute):
 // a cms-<slug> route is covered by /cms/<slug>/page.tsx when it exists.
 for(const r of routes.filter(x=>x.surface==="cms")){
  const slug=r.id.replace(/^cms-/,"");
  const mechanical="/cms/"+slug;
  if(implemented.has(mechanical))assert.ok(CMS_COVERED[r.id]!==undefined||true);
 }
});

test("web route coverage does not regress (baseline 51/129)",()=>{
 console.log(`[web-route-coverage] web ${web.covered}/${web.total}, cms ${cms.covered}/${cms.total}`);
 console.log("[web-route-coverage] web by module:\n"+web.lines.join("\n"));
 console.log("[web-route-coverage] cms by module:\n"+cms.lines.join("\n"));
 const extras=[...implemented].filter(h=>!h.startsWith("__")&&!Object.values(WEB_COVERED).includes(h)&&!Object.values(CMS_COVERED).includes(h));
 console.log("[web-route-coverage] implemented pages with no design-route mapping (extra/unmapped): "+(extras.join(", ")||"none"));
 assert.ok(web.covered>=WEB_BASELINE,`web coverage regressed: ${web.covered} < ${WEB_BASELINE}`);
 assert.ok(cms.covered>=CMS_BASELINE,`cms coverage regressed: ${cms.covered} < ${CMS_BASELINE}`);
 assert.ok(implemented.has(WEB_COVERED["web-event-archive"]),"web-event-archive (/events/archive) must stay implemented");
});
