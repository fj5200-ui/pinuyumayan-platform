import {redirect} from "next/navigation";
import {sessionToken} from "../../../lib/identity-upstream";
import {MemberWorkspace} from "../../../components/member-workspace";
import {SupportList} from "../../../components/support-workspace";
export const dynamic="force-dynamic";export const metadata={title:"我的支援案件",robots:{index:false,follow:false}};
export default async function Page(){if(!await sessionToken())redirect("/login?next=/support/cases");return <MemberWorkspace title="我的支援案件" active="/support/cases"><SupportList view="mine"/></MemberWorkspace>;}
