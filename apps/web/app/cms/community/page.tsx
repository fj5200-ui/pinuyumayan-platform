import Link from "next/link";
import {redirect} from "next/navigation";
import {readIdentity} from "../../../lib/identity-upstream";
import {SocialWorkspace} from "../../../components/social-workspace";
import {allows} from "../../../../../packages/platform-contract/identity.ts";
export const dynamic="force-dynamic";export const metadata={title:"社群內容審查",robots:{index:false,follow:false}};
export default async function Page(){const r=await readIdentity();if(r.status===401)redirect("/login?next=/cms/community");return <main id="main" className="content"><nav className="crumb" aria-label="目前位置"><Link href="/cms/collaboration">內容協作後台</Link> / 社群內容審查</nav><h1>社群內容審查</h1>{r.identity&&allows(r.identity.grants,r.identity.level,"cms.collaboration.read","social")?<><Link className="auth-secondary" href="/cms/community/reports">檢舉工作台</Link><SocialWorkspace review/></>:<p role="status">尚未取得有效社群審查範圍與強驗證工作階段。</p>}</main>;}
