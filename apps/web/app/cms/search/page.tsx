import Link from "next/link";
import {redirect} from "next/navigation";
import {identityRequest,sessionToken} from "../../../lib/identity-upstream";
import {SEARCH_TYPES} from "../../../../../packages/platform-contract/search.ts";
import {isSearchGovernance} from "../../../../../packages/platform-contract/search-governance.ts";
export const dynamic="force-dynamic";
export const metadata={title:"搜尋索引治理",robots:{index:false,follow:false}};
export default async function Page(){
 const token=await sessionToken();if(!token)redirect("/login?next=/cms/search");
 let result;try{result=await identityRequest("searchGovernance",token);}catch{}
 if(result?.status===401)redirect("/login?next=/cms/search");
 if(result?.status!==200||!isSearchGovernance(result.value))return <main id="main" className="content"><section className="auth-card"><h1>{result?.status===403?"權限不足":"搜尋管理服務暫時無法使用"}</h1><p>未取得有效的搜尋索引資料。</p><Link href="/member">返回會員中心</Link></section></main>;
 return <main id="main" className="content"><div className="heading"><div><p className="eyebrow">系統管理 · 即時公開索引</p><h1>搜尋索引治理</h1><p>依目前公開搜尋資料及別名審核狀態計算，不顯示私人記錄、未核定文字或授權證據。此頁為唯讀檢視。</p></div><Link href="/cms/system">返回營運總覽</Link></div><section className="auth-card"><h2>已接線來源與別名統計</h2><div style={{overflowX:"auto"}}><table><caption>目前公開索引及別名治理狀態</caption><thead><tr><th scope="col">來源</th><th scope="col">公開索引</th><th scope="col">待核別名</th><th scope="col">有效別名</th><th scope="col">拒絕／撤權別名</th></tr></thead><tbody>{result.value.kinds.map(k=><tr key={k.kind}><th scope="row">{SEARCH_TYPES[k.kind]}</th><td>{k.publicCount}</td><td>{k.pendingAliases}</td><td>{k.effectiveAliases}</td><td>{k.deniedOrRevokedAliases}</td></tr>)}</tbody></table></div><p>未接線的影音典藏不列入統計；已核定但尚未生效或來源非公開的別名不計入有效別名。</p></section></main>;
}
