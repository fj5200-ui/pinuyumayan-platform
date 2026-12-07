import Link from "next/link";
import {redirect} from "next/navigation";
import {readIdentity} from "../../lib/identity-upstream";
import {allows} from "../../../../packages/platform-contract/identity.ts";
import {LogoutButton} from "../../components/member-actions";
export const dynamic="force-dynamic";
export default async function MemberPage(){
 const r=await readIdentity();if(r.status===401)redirect("/login?next=/member");const x=r.identity;
 if(!x)return <main id="main" className="content"><h1>無法取得會員狀態</h1><p>請稍後重新整理。</p></main>;
 return <main id="main" className="content"><div className="heading"><div><p className="eyebrow">統一會員中心 · 隔離驗證</p><h1>{x.displayName}</h1><p>已透過 Z1 實際驗證工作階段。</p></div><LogoutButton/></div><section className="auth-card"><h2>帳號與安全</h2><p>目前驗證強度：{x.level==="totp"?"密碼與 TOTP":x.level==="passkey"?"Passkey":"密碼"}</p><div className="account-links"><Link href="/member/devices">登入裝置與工作階段</Link><Link href="/preferences/appearance">外觀與閱讀</Link>{["home","news","events"].some(scope=>allows(x.grants,x.level,"cms.collaboration.read",scope))&&<Link href="/cms/collaboration">內容協作後台</Link>}{allows(x.grants,x.level,"cms.system.read","system")&&<Link href="/cms/system">系統管理後台</Link>}</div></section></main>;
}
