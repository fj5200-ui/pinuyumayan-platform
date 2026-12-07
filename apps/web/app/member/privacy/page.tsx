import {redirect} from "next/navigation";
import {readMemberProfile} from "../../../lib/member-upstream";
import {MemberWorkspace} from "../../../components/member-workspace";
import {ProfileEditor} from "../../../components/profile-editor";
export const dynamic="force-dynamic";
export default async function Page(){const r=await readMemberProfile();if(r.status===401)redirect("/login?next=/member/privacy");return <MemberWorkspace title="隱私與公開範圍" active="/member/privacy" displayName={r.profile?.displayName}>{r.profile?<ProfileEditor initial={r.profile} mode="privacy"/>:<p role="status">目前無法取得隱私設定。</p>}</MemberWorkspace>;}