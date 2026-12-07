import Link from "next/link";
import {redirect} from "next/navigation";
import {readIdentity} from "../../lib/identity-upstream";
import {allows} from "../../../../packages/platform-contract/identity.ts";
import {MemberWorkspace} from "../../components/member-workspace";
import {readBookmarks,readMemberProfile} from "../../lib/member-upstream";
import {parseBookmarkQuery} from "../../../../packages/platform-contract/member.ts";
import {LogoutButton} from "../../components/member-actions";
export const dynamic="force-dynamic";
export default async function MemberPage(){
 const r=await readIdentity();if(r.status===401)redirect("/login?next=/member");const x=r.identity;
 if(!x)return <main id="main" className="content"><h1>無法取得會員狀態</h1><p>請稍後重新整理。</p></main>;
 const [profile,bookmarks]=await Promise.all([readMemberProfile(),readBookmarks(parseBookmarkQuery({limit:"3"})!)]);
 return <MemberWorkspace title="我的文化空間" active="/member" displayName={x.displayName}><div className="heading"><div><p className="eyebrow">統一會員中心 · 隔離驗證</p><h2>{x.displayName}</h2><p>已透過 Z1 實際驗證工作階段。</p></div><LogoutButton/></div><section className="member-overview"><h2>個人資料</h2><p>{profile.profile?.version?("識別名稱："+profile.profile.handle):profile.profile?"尚未設定個人檔案":"暫時無法取得個人檔案"}</p><Link href="/member/profile">編輯資料</Link><Link href="/member/profile/preview">訪客預覽</Link></section><section className="member-overview"><h2>我的收藏</h2><p>{bookmarks.data?bookmarks.data.total+" 筆私人收藏":"暫時無法取得收藏"}</p><Link href="/member/collections">管理收藏</Link></section><section className="auth-card"><h2>帳號與安全</h2><p>目前驗證強度：{x.level==="totp"?"密碼與 TOTP":x.level==="passkey"?"Passkey":"密碼"}</p><div className="account-links"><Link href="/member/devices">登入裝置與工作階段</Link><Link href="/preferences/appearance">外觀與閱讀</Link>{["home","news","events","social","support"].some(scope=>allows(x.grants,x.level,"cms.collaboration.read",scope))&&<Link href="/cms/collaboration">內容協作後台</Link>}{allows(x.grants,x.level,"cms.system.read","system")&&<Link href="/cms/system">系統管理後台</Link>}</div></section></MemberWorkspace>;
}
