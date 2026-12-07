import Link from "next/link";
import {redirect} from "next/navigation";
import {readIdentity} from "../../../lib/identity-upstream";
import {SupportList} from "../../../components/support-workspace";
import {allows} from "../../../../../packages/platform-contract/identity.ts";
export const dynamic="force-dynamic";export const metadata={title:"客服與文化回饋",robots:{index:false,follow:false}};
export default async function Page(){const r=await readIdentity();if(r.status===401)redirect("/login?next=/cms/support");return <main id="main" className="content support-workspace"><nav className="crumb" aria-label="目前位置"><Link href="/cms/collaboration">內容協作後台</Link> / 客服與文化回饋</nav><h1>客服與文化回饋</h1>{r.identity&&allows(r.identity.grants,r.identity.level,"cms.collaboration.read","knowledge")&&<Link className="auth-secondary" href="/cms/knowledge">知識內容管理</Link>}{r.identity&&allows(r.identity.grants,r.identity.level,"cms.collaboration.read","support")?<SupportList view="queue"/>:<p role="status">此工作區需要專屬支援角色及強驗證工作階段。</p>}</main>;}
