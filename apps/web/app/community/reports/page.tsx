import {redirect} from "next/navigation";
import {sessionToken} from "../../../lib/identity-upstream";
import {MemberWorkspace} from "../../../components/member-workspace";
import {ReportWorkspace} from "../../../components/moderation-workspace";
export const dynamic="force-dynamic";export const metadata={title:"社群案件",robots:{index:false,follow:false}};
export default async function Page(){if(!await sessionToken())redirect("/login?next=/community/reports");return <MemberWorkspace title="社群檢舉與申訴" active="/community/reports"><ReportWorkspace/></MemberWorkspace>;}
