import {redirect} from "next/navigation";
import {sessionToken} from "../../lib/identity-upstream";
import {MemberWorkspace} from "../../components/member-workspace";
import {NotificationCenter} from "../../components/notifications";
import {parseNotificationQuery} from "../../../../packages/platform-contract/notifications.ts";
export const dynamic="force-dynamic";
export const metadata={title:"通知中心",robots:{index:false,follow:false}};
export default async function Page({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
 const params=await searchParams;
 const validKeys=Object.keys(params).every(key=>["filter","cursor"].includes(key)&&typeof params[key]==="string");
 const query=validKeys?parseNotificationQuery({...params,limit:"20"}):null;
 if(!query)redirect("/notifications");
 const suffix=new URLSearchParams({...(query.filter!=="all"?{filter:query.filter}:{}),...(query.cursor?{cursor:query.cursor}:{})}).toString();
 const destination="/notifications"+(suffix?"?"+suffix:"");
 if(!await sessionToken())redirect("/login?next="+encodeURIComponent(destination));
 return <MemberWorkspace title="通知中心" active="/notifications"><NotificationCenter initialQuery={query}/></MemberWorkspace>;
}
