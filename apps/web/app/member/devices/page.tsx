import {redirect} from "next/navigation";
import Link from "next/link";
import {readIdentity} from "../../../lib/identity-upstream";
import {SessionList,LogoutButton} from "../../../components/member-actions";
export const dynamic="force-dynamic";
export default async function Page(){const r=await readIdentity();if(r.status===401)redirect("/login?next=/member/devices");if(!r.identity)return <main id="main" className="content"><h1>會員服務暫時無法使用</h1></main>;return <main id="main" className="content"><nav className="crumb" aria-label="目前位置"><Link href="/member">會員中心</Link> / 登入裝置</nav><div className="heading"><h1>帳號與安全</h1><LogoutButton/></div><SessionList/></main>;}
