import {redirect} from "next/navigation";
import {readMemberProfile} from "../../../lib/member-upstream";
import {MemberWorkspace} from "../../../components/member-workspace";
import {ProfileEditor} from "../../../components/profile-editor";
export const dynamic="force-dynamic";
export default async function Page(){const r=await readMemberProfile();if(r.status===401)redirect("/login?next=/member/profile");return <MemberWorkspace title="編輯個人資料" active="/member/profile" displayName={r.profile?.displayName}>{r.profile?<ProfileEditor initial={r.profile}/>:<p role="status">目前無法取得會員資料，請重新整理。</p>}</MemberWorkspace>;}