import Link from "next/link";
import {redirect} from "next/navigation";
import {readIdentity} from "../../../../lib/identity-upstream";
import {ReportWorkspace} from "../../../../components/moderation-workspace";
import {allows} from "../../../../../../packages/platform-contract/identity.ts";
export const dynamic="force-dynamic";export const metadata={title:"社群檢舉工作台",robots:{index:false,follow:false}};
export default async function Page(){const r=await readIdentity();if(r.status===401)redirect("/login?next=/cms/community/reports");return <main id="main" className="content"><nav className="crumb" aria-label="目前位置"><Link href="/cms/community">社群內容審查</Link> / 檢舉工作台</nav><h1>社群檢舉工作台</h1>{r.identity&&allows(r.identity.grants,r.identity.level,"cms.collaboration.read","social")?<ReportWorkspace review/>:<p role="status">尚未取得社群審查角色及強驗證工作階段。</p>}</main>;}
