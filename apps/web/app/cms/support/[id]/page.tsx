import Link from "next/link";
import {notFound,redirect} from "next/navigation";
import {readIdentity} from "../../../../lib/identity-upstream";
import {SupportDetail} from "../../../../components/support-workspace";
import {allows,isUuid} from "../../../../../../packages/platform-contract/identity.ts";
export const dynamic="force-dynamic";export const metadata={title:"支援案件處理",robots:{index:false,follow:false}};
export default async function Page({params}:{params:Promise<{id:string}>}){const r=await readIdentity();if(r.status===401)redirect("/login?next=/cms/support");const {id}=await params;if(!isUuid(id))notFound();return <main id="main" className="content support-workspace"><nav className="crumb" aria-label="目前位置"><Link href="/cms/support">客服與文化回饋</Link> / 案件處理</nav><h1>支援案件處理</h1>{r.identity&&allows(r.identity.grants,r.identity.level,"cms.collaboration.read","support")?<SupportDetail key={id} view="queue" id={id}/>:<p role="status">尚未取得支援工作區權限。</p>}</main>;}
