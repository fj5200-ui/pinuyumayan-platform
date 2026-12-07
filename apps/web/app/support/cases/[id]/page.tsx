import {notFound,redirect} from "next/navigation";
import {sessionToken} from "../../../../lib/identity-upstream";
import {MemberWorkspace} from "../../../../components/member-workspace";
import {SupportDetail} from "../../../../components/support-workspace";
import {isUuid} from "../../../../../../packages/platform-contract/identity.ts";
export const dynamic="force-dynamic";export const metadata={title:"支援案件詳情",robots:{index:false,follow:false}};
export default async function Page({params}:{params:Promise<{id:string}>}){if(!await sessionToken())redirect("/login?next=/support/cases");const {id}=await params;if(!isUuid(id))notFound();return <MemberWorkspace title="支援案件詳情" active="/support/cases"><SupportDetail key={id} view="mine" id={id}/></MemberWorkspace>;}
