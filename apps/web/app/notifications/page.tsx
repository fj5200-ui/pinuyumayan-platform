import {redirect} from "next/navigation";
import {sessionToken} from "../../lib/identity-upstream";
import {MemberWorkspace} from "../../components/member-workspace";
import {NotificationCenter} from "../../components/notifications";
export const dynamic="force-dynamic";
export const metadata={title:"通知中心",robots:{index:false,follow:false}};
export default async function Page(){
 if(!await sessionToken())redirect("/login?next=/notifications");
 return <MemberWorkspace title="通知中心" active="/notifications"><NotificationCenter/></MemberWorkspace>;
}
