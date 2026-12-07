import Link from "next/link";
import {redirect} from "next/navigation";
import {identityRequest,sessionToken} from "../../../lib/identity-upstream";
import {isWorkflowSnapshot} from "../../../../../packages/platform-contract/home-workflow.ts";
import {HomeWorkflowView} from "./view";
export const dynamic="force-dynamic";
export default async function Page(){
 const token=await sessionToken();if(!token)redirect("/login?next=/cms/home-config");
 let r;try{r=await identityRequest("homeWorkflow",token);}catch{return <main className="content" id="main"><h1>配置服務暫時無法使用</h1><Link href="/member">返回會員中心</Link></main>;}
 if(r.status===401)redirect("/login?next=/cms/home-config");
 if(r.status!==200||!isWorkflowSnapshot(r.value))return <main className="content" id="main"><h1>{r.status===403?"權限不足":"配置服務暫時無法使用"}</h1><Link href="/member">返回會員中心</Link></main>;
 return <HomeWorkflowView initial={r.value}/>;
}
