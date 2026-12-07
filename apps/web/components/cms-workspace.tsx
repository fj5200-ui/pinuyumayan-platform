import Link from "next/link";
import {redirect} from "next/navigation";
import {readCms} from "../lib/identity-upstream";
import {allows} from "../../../packages/platform-contract/identity.ts";
import {LogoutButton} from "./member-actions";
export async function CmsWorkspace({space}:{space:"collaboration"|"system"}){
 const r=await readCms(space);if(r.status===401)redirect("/login?next=/cms/"+space);
 const x=r.overview;
 if(!x)return <main id="main" className="content"><section className="auth-card"><h1>{r.status===403?"權限不足":"管理服務暫時無法使用"}</h1><p>{r.status===403?"目前會員的驗證強度、角色或資源範圍不足以進入此工作區。":"未取得有效管理資料。"}</p><Link href="/member">返回會員中心</Link></section></main>;
 const collab=["home","news","events","social"].some(scope=>allows(x.identity.grants,x.identity.level,"cms.collaboration.read",scope)),system=allows(x.identity.grants,x.identity.level,"cms.system.read","system");
 const title=space==="collaboration"?"內容協作後台":"系統管理後台";
 return <main id="main" className="admin-frame"><aside className="admin-sidebar"><p className="eyebrow">共用管理框架</p><h2>{title}</h2><nav aria-label="管理工作區">{collab&&<Link href="/cms/collaboration" aria-current={space==="collaboration"?"page":undefined}>協作工作台</Link>}{system&&<Link href="/cms/system" aria-current={space==="system"?"page":undefined}>營運總覽</Link>}{x.identity.grants.some(g=>g.scope==="home"&&["content-editor","content-reviewer","content-publisher"].includes(g.role))&&<Link href="/cms/home-config">首頁配置與審核</Link>}{(["news","events"] as const).map(kind=>allows(x.identity.grants,x.identity.level,"cms.collaboration.read",kind)?<Link key={kind} href={"/cms/"+kind}>{kind==="news"?"最新消息管理":"活動消息管理"}</Link>:null)}{allows(x.identity.grants,x.identity.level,"cms.collaboration.read","social")&&<Link href="/cms/community">社群內容審查</Link>}<Link href="/member">會員中心</Link></nav></aside><section className="admin-content"><div className="heading"><div><p className="eyebrow">Z1 即時授權 · 隔離驗證</p><h1>{space==="collaboration"?"協作工作台":"營運總覽"}</h1><p>{x.identity.displayName} · 已驗證工作區權限</p></div><LogoutButton/></div><div className="admin-metrics"><article className="auth-card"><h3>網站配置版本</h3><strong>{x.configurationRevision}</strong></article><article className="auth-card"><h3>首頁配置版本</h3><strong>{x.homeRevision}</strong></article>{x.records.map(v=><article className="auth-card" key={v.name}><h3>{v.name}</h3><strong>{v.value}</strong></article>)}</div><section className="auth-card"><h2>管理範圍</h2><p>{space==="collaboration"?"目前已接入首頁配置與公開素材摘要。首頁配置的草稿、審核及發布已接入，其他內容治理仍待接線。":"目前已接入配置版本及監測紀錄摘要。會員授權、金鑰及敏感維運操作尚未開放。"}</p></section></section></main>;
}
