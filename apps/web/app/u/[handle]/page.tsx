import {notFound} from "next/navigation";
import {readPublicProfile} from "../../../lib/member-upstream";
import {ProfileHeader} from "../../../components/profile-header";
export const dynamic="force-dynamic";
export const metadata={title:"會員公開檔案",robots:{index:false,follow:false}};
export default async function Page({params}:{params:Promise<{handle:string}>}){const r=await readPublicProfile((await params).handle);if(r.status===404)notFound();return <main id="main" className="content">{r.profile?<ProfileHeader profile={r.profile}/>:<p role="status">目前無法取得公開檔案。</p>}</main>;}