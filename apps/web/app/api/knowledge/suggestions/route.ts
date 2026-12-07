import {NextResponse} from "next/server";
import {parseKnowledgeQuery} from "../../../../../../packages/platform-contract/knowledge.ts";
import {readKnowledgeSuggestions} from "../../../../lib/knowledge-upstream";
export const dynamic="force-dynamic";
const headers={"cache-control":"no-store","x-content-type-options":"nosniff"};
export async function GET(req:Request){
 const search=new URL(req.url).searchParams;
 if([...search.keys()].some(k=>!["q","limit"].includes(k)||search.getAll(k).length!==1))return NextResponse.json({code:"INVALID_QUERY"},{status:400,headers});
 const query=parseKnowledgeQuery({q:search.get("q")??""}),limit=search.get("limit")??"8";
 if(!query||!/^[1-8]$/.test(limit))return NextResponse.json({code:"INVALID_QUERY"},{status:400,headers});
 const result=await readKnowledgeSuggestions(query.q,Number(limit));
 return result?NextResponse.json(result,{headers}):NextResponse.json({code:"KNOWLEDGE_UNAVAILABLE"},{status:503,headers});
}
