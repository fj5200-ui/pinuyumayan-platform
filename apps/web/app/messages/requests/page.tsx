import {redirect} from "next/navigation";import {sessionToken} from "../../../lib/identity-upstream";import {MessagesWorkspace} from "../../../components/messages-workspace";
export const dynamic="force-dynamic";export const metadata={title:"訊息邀請",robots:{index:false,follow:false}};
export default async function Page(){if(!await sessionToken())redirect("/login?next=/messages/requests");return <main id="main" className="content communication-page"><h1>訊息邀請</h1><MessagesWorkspace initialId={null} requests/></main>;}
