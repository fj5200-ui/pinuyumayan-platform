import {ContentAdmin} from "../../../components/content-admin";
import "../../content-admin.css";
import "../../editorial.css";
import "../../knowledge.css";
export const dynamic="force-dynamic";
export const metadata={title:"知識內容管理｜卑南族文化綜合平台"};
export default async function Page({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){return <ContentAdmin kind="knowledge" params={await searchParams}/>;}
