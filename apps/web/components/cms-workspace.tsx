import Link from "next/link";
import {redirect} from "next/navigation";
import "../app/cms-shell.css";
import {readCms} from "../lib/identity-upstream";
import {allows} from "../../../packages/platform-contract/identity.ts";
import {CMS_MODULES,routesByModule,workspaceForRoute,pathForRoute,existsPageForRoute,type WorkspaceSpace} from "../lib/cms-nav";
import {LogoutButton} from "./member-actions";
const TITLES:Record<WorkspaceSpace,string>={collaboration:"內容協作後台",system:"系統管理後台"};
export async function CmsWorkspace({space}:{space:"collaboration"|"system"}){
 const r=await readCms(space);if(r.status===401)redirect("/login?next=/cms/"+space);
 const x=r.overview;
 if(!x)return <main id="main" className="content"><section className="auth-card"><h1>{r.status===403?"權限不足":"管理服務暫時無法使用"}</h1><p>{r.status===403?"目前會員的驗證強度、角色或資源範圍不足以進入此工作區。":"未取得有效管理資料。"}</p><Link href="/member">返回會員中心</Link></section></main>;
 const collab=["home","news","events","knowledge","social","support"].some(scope=>allows(x.identity.grants,x.identity.level,"cms.collaboration.read",scope)),system=allows(x.identity.grants,x.identity.level,"cms.system.read","system");
 const byModule=routesByModule();
 const group=space==="collaboration"?collab:system;
 return <main id="main" className="admin-frame" data-space={space}>
 <aside className="admin-sidebar"><p className="eyebrow">共用管理框架</p><h2>{TITLES[space]}</h2>
 <nav aria-label={TITLES[space]+"選單"}>
 {space==="collaboration"&&collab&&<Link href="/cms/collaboration" aria-current={space==="collaboration"?"page":undefined}>協作工作台</Link>}{space==="system"&&system&&<Link href="/cms/system" aria-current={space==="system"?"page":undefined}>營運總覽</Link>}{space==="collaboration"&&(["news","events","knowledge"] as const).map(kind=>allows(x.identity.grants,x.identity.level,"cms.collaboration.read",kind)?<Link key={"entry-"+kind} href={"/cms/"+kind}>{kind==="news"?"最新消息管理":kind==="events"?"活動消息管理":"知識內容管理"}</Link>:null)}{group&&CMS_MODULES.filter(m=>byModule.get(m)!.some(rt=>workspaceForRoute(rt)===space)).map(m=>{
  const rt=byModule.get(m)!.filter(rt=>workspaceForRoute(rt)===space);const live=rt.filter(rt2=>existsPageForRoute(rt2.id));
  if(live.length===0)return <span key={m} className="admin-group">{m} · 規劃中 {rt.length} 視圖</span>;
  return <div key={m}><p className="admin-group">{m}</p>{live.map(rt2=><Link key={rt2.id} href={pathForRoute(rt2.id)}>{rt2.title}</Link>)}</div>;})}
 {space==="collaboration"&&x.identity.grants.some(g=>g.scope==="home"&&["content-editor","content-reviewer","content-publisher"].includes(g.role))&&<Link href="/cms/home-config">首頁配置與審核</Link>}
 {space==="collaboration"&&allows(x.identity.grants,x.identity.level,"cms.collaboration.read","support")&&<Link href="/cms/support">客服與文化回饋</Link>}
 {space==="system"&&system&&<Link href="/cms/search">搜尋索引治理</Link>}
 <Link href="/member">會員中心</Link>
 </nav></aside>
 <section className="admin-content"><div className="heading"><div><p className="eyebrow">Z1 即時授權 · 隔離驗證</p><h1>{TITLES[space]}</h1><p>{x.identity.displayName} · 已驗證工作區權限</p></div><LogoutButton/></div>
 <div className="admin-metrics"><article className="auth-card"><h3>網站配置版本</h3><strong>{x.configurationRevision}</strong></article><article className="auth-card"><h3>首頁配置版本</h3><strong>{x.homeRevision}</strong></article>{x.records.map(v=><article className="auth-card" key={v.name}><h3>{v.name}</h3><strong>{v.value}</strong></article>)}</div>
 <section className="auth-card"><h2>管理範圍</h2><p>{space==="collaboration"?"依實際授權管理首頁配置、消息、活動、知識內容、社群及支援案件。內容發布保留來源核定、審核與版本紀錄。":"目前已接入配置版本及監測紀錄摘要。選單依 routes.json 模組歸類，未上線視圖以規劃中標示。"}</p></section></section></main>;
}
