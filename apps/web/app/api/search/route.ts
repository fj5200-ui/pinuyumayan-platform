import {NextResponse} from "next/server";
import {parseSearchQuery} from "../../../../../packages/platform-contract/search.ts";
import {readSearch} from "../../../lib/search-upstream";
export const dynamic="force-dynamic";
export async function GET(req:Request){
 const search=new URL(req.url).searchParams,headers={"cache-control":"no-store","x-content-type-options":"nosniff"};
 if([...search.keys()].some(k=>search.getAll(k).length!==1))return NextResponse.json({code:"INVALID_QUERY"},{status:400,headers});
 const q=parseSearchQuery(Object.fromEntries(search));if(!q)return NextResponse.json({code:"INVALID_QUERY"},{status:400,headers});
 const r=await readSearch(q,req.signal);
 return r?NextResponse.json(r,{headers}):NextResponse.json({code:"SEARCH_UNAVAILABLE"},{status:503,headers});
}
