import {KnowledgeListPage} from "../../../components/knowledge-pages";
import "../../editorial.css";
import "../../knowledge.css";
export const dynamic="force-dynamic";
export const metadata={title:"使用說明中心｜卑南族文化綜合平台"};
export default async function Page({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){return <KnowledgeListPage params={await searchParams}/>;}
