import Link from "next/link";
import {redirect} from "next/navigation";
import {readMemberPreview} from "../../../../lib/member-upstream";
import {ProfileHeader} from "../../../../components/profile-header";
import {MemberWorkspace} from "../../../../components/member-workspace";
export const dynamic="force-dynamic";
export default async function Page(){const r=await readMemberPreview();if(r.status===401)redirect("/login?next=/member/profile/preview");return <MemberWorkspace title="訪客視角預覽" active="/member/profile"><p className="auth-note">由 Z1 依已儲存隱私設定產生隔離訪客投影；驗證帳號不會出現在正式公開路徑。</p>{!r.preview?<p role="status">無法取得訪客視角。</p>:r.preview.profile?<ProfileHeader profile={r.preview.profile} preview/>:<section className="auth-card"><h2>沒有可供訪客查看的個人資料</h2><p>目前未設定公開檔案，或整體設定為私人。</p></section>}<Link href="/member/profile">返回編輯</Link></MemberWorkspace>;}