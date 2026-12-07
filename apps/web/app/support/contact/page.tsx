import {redirect} from "next/navigation";
import {sessionToken} from "../../../lib/identity-upstream";
import {MemberWorkspace} from "../../../components/member-workspace";
import {SupportCreate} from "../../../components/support-workspace";
export const dynamic="force-dynamic";export const metadata={title:"聯絡與內容回饋",robots:{index:false,follow:false}};
export default async function Page(){if(!await sessionToken())redirect("/login?next=/support/contact");return <MemberWorkspace title="聯絡與內容回饋" active="/support/cases"><SupportCreate/></MemberWorkspace>;}
