import Link from "next/link";
import {readLanguage,languageScope} from "../../lib/language-upstream";
import {LanguageSearch} from "../../components/language-search";
import {DIALECT_NAMES,parseLanguageQuery} from "../../../../packages/platform-contract/language.ts";
import "./language.css";
export const dynamic="force-dynamic";
export const metadata={title:"族語學習｜卑南族文化綜合平台"};
export default async function Page(){
 const query=parseLanguageQuery({})!,data=await readLanguage(query);
 return <main id="main" className="content language-page"><div><nav className="crumb" aria-label="目前位置"><Link href="/">首頁</Link> / 族語學習</nav><h1>族語學習</h1><p>依四方言查詢原始詞彙、詞義與來源資料。</p>{languageScope()==="validation"&&<p className="language-notice">隔離語料檢索驗證 · 未核定資料不進入正式公開範圍</p>}</div>
 <LanguageSearch query={query}/>
 {data?<><section><h2>學習方言</h2><div className="dialect-grid">{Object.entries(DIALECT_NAMES).map(([key,name])=>{const n=data.counts.filter(x=>x.dialect===key).reduce((sum,x)=>sum+x.count,0);return <Link className="auth-card dialect-card" key={key} href={"/learn/dictionary?dialect="+key}><strong>{name}方言</strong><span>{n.toLocaleString("zh-TW")} 筆來源記錄</span></Link>})}</div></section><section className="auth-card"><h2>族語辭典與語料查詢</h2><p>來源記錄不等於不重複詞彙數。不同方言、來源及詞義原樣保留；不以其他方言替代發音。</p><Link href="/learn/dictionary">進入辭典</Link></section></>:<p role="status">暫時無法取得有效語料資料。</p>}
 </main>;
}
