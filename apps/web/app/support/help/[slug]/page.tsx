import {KnowledgeArticlePage} from "../../../../components/knowledge-pages";
import "../../../editorial.css";
import "../../../knowledge.css";
export const dynamic="force-dynamic";
export const metadata={title:"使用說明｜卑南族文化綜合平台"};
export default async function Page({params}:{params:Promise<{slug:string}>}){return <KnowledgeArticlePage slug={(await params).slug}/>;}
