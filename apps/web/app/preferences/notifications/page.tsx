import {redirect} from "next/navigation";
import {sessionToken} from "../../../lib/identity-upstream";
import {MemberWorkspace} from "../../../components/member-workspace";
import {NotificationPreferences} from "../../../components/notification-preferences";
export const dynamic="force-dynamic";
export const metadata={title:"通知偏好",robots:{index:false,follow:false}};
export default async function Page(){if(!await sessionToken())redirect("/login?next=/preferences/notifications");return <MemberWorkspace title="通知偏好" active="/preferences/notifications"><NotificationPreferences/></MemberWorkspace>;}
