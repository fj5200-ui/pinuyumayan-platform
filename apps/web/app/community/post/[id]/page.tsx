import {redirect,notFound} from "next/navigation";
import {sessionToken} from "../../../../lib/identity-upstream";
import {SocialWorkspace} from "../../../../components/social-workspace";
import {isUuid} from "../../../../../../packages/platform-contract/identity.ts";
export const dynamic="force-dynamic";export const metadata={title:"貼文與討論",robots:{index:false,follow:false}};
export default async function Page({params}:{params:Promise<{id:string}>}){const {id}=await params;if(!isUuid(id))notFound();if(!await sessionToken())redirect("/login?next=/community");return <main id="main" className="content social-detail"><h1>貼文與完整討論</h1><SocialWorkspace key={id} id={id}/></main>;}
