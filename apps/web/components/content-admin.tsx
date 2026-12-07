import Link from "next/link";
import {redirect} from "next/navigation";
import {identityRequest,sessionToken} from "../lib/identity-upstream";
import {isWorkflowResult,parseWorkflowQuery,type Kind} from "../../../packages/platform-contract/content.ts";
import {ContentEditor} from "./content-editor";
export async function ContentAdmin({kind,params}:{kind:Kind;params:Record<string,string|string[]|undefined>}){
 const token=await sessionToken();if(!token)redirect("/login?next=/cms/"+kind);
 const q=parseWorkflowQuery(Object.fromEntries(Object.entries(params).filter(([,v])=>v!==undefined)));
 const name=kind==="news"?"最新消息管理":kind==="events"?"活動消息管理":"知識內容管理";
 if(!q)return <main id="main" className="content"><h1>{name}</h1><p>查詢條件無效。</p><Link href={"/cms/"+kind}>返回清單</Link></main>;
 let r;try{r=await identityRequest(kind==="news"?"newsContent":kind==="events"?"eventsContent":"knowledgeContent",token,undefined,q);}catch{return <main id="main" className="content"><h1>內容服務暫時無法使用</h1><Link href="/member">返回會員中心</Link></main>;}
 if(r.status===401)redirect("/login?next=/cms/"+kind);
 if(r.status!==200||!isWorkflowResult(r.value))return <main id="main" className="content"><h1>{r.status===403?"權限不足":"內容服務暫時無法使用"}</h1><p>未取得有效的範圍授權或內容資料。</p><Link href="/member">返回會員中心</Link></main>;
 return <ContentEditor key={r.value.identity.id+":"+(r.value.context??"")+":"+(r.value.detail?.id??"list")+":"+(r.value.detail?.version??0)+":"+r.value.page} initial={r.value}/>;
}
