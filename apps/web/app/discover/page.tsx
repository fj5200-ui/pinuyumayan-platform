import Link from "next/link";
import {parseSearchQuery,searchQueryString} from "../../../../packages/platform-contract/search.ts";
import {readSearch} from "../../lib/search-upstream";
import {SearchResultItem} from "../../components/search-results";
export const dynamic="force-dynamic";
export const metadata={title:"內容發現"};
export default async function Page(){
 const q=parseSearchQuery({sort:"latest",limit:"20"})!,data=await readSearch(q);
 return <main id="main" className="content search-page"><nav className="crumb" aria-label="目前位置"><Link href="/">首頁</Link> / 內容發現</nav><h1>內容發現</h1><p>近期已發布內容，不根據個人行為或私人會員資料排序。</p>{!data?<p role="status">目前無法取得已發布內容。</p>:data.items.length?<section className="search-result-list">{data.items.map(item=><SearchResultItem item={item} key={item.kind+":"+item.id}/>)}</section>:<section className="auth-card"><h2>目前沒有已發布內容</h2><p>未核定資料不會被推薦。</p></section>}<Link href={"/search?"+searchQueryString(q)}>查看全部公開內容</Link><p className="auth-note">會員偏好、學習接續及編輯策展仍待完整接線；目前為非個人化近期內容。</p></main>;
}
