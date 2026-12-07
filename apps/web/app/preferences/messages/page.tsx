import {redirect} from "next/navigation";import {sessionToken} from "../../../lib/identity-upstream";import {MemberWorkspace} from "../../../components/member-workspace";import {CommunicationPreferences} from "../../../components/communication-people";
export const dynamic="force-dynamic";export const metadata={title:"訊息隱私",robots:{index:false,follow:false}};
export default async function Page(){if(!await sessionToken())redirect("/login?next=/preferences/messages");return <MemberWorkspace title="訊息與聯絡隱私" active="/preferences/messages"><CommunicationPreferences/></MemberWorkspace>;}
