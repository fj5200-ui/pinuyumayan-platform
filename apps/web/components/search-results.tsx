import Link from "next/link";
import {hitHref,highlightParts,SEARCH_TYPES,type SearchHit,type SearchKind} from "../../../packages/platform-contract/search.ts";
import {DIALECT_NAMES} from "../../../packages/platform-contract/language.ts";
import {CATEGORIES} from "../../../packages/platform-contract/content.ts";
import {CULTURE_CATEGORIES,PLACE_CATEGORIES} from "../../../packages/platform-contract/heritage.ts";
import {readRelated} from "../lib/search-upstream";
export function Highlight({value,terms}:{value:string;terms:readonly string[]}){return <>{highlightParts(value,terms).map((x,i)=>x.matched?<mark key={i}>{x.text}</mark>:<span key={i}>{x.text}</span>)}</>;}
function category(item:SearchHit){const k=item.kind;const map=k==="culture"?CULTURE_CATEGORIES:k==="places"?PLACE_CATEGORIES:k==="language"?{ilrdf:"ILRDF 辭典",epark:"族語 E 樂園"}:CATEGORIES[k];return (map as Record<string,string>)[item.category]??item.category;}
export function SearchResultItem({item,terms=[]}:{item:SearchHit;terms?:readonly string[]}){
 return <article className="search-result-row"><div><p className="eyebrow">{SEARCH_TYPES[item.kind]} · {category(item)}{item.dialect?" · "+DIALECT_NAMES[item.dialect]+"方言":""}</p><h2><Link href={hitHref(item)}><Highlight value={item.title} terms={terms}/></Link></h2>{item.excerpt&&<p><Highlight value={item.excerpt} terms={terms}/></p>}</div>{item.publishedAt&&<time dateTime={item.publishedAt}>{new Intl.DateTimeFormat("zh-TW",{timeZone:"Asia/Taipei",dateStyle:"medium"}).format(new Date(item.publishedAt))}</time>}</article>;
}
export async function RelatedContent({kind,id}:{kind:SearchKind;id:string}){
 const result=await readRelated(kind,id);if(!result?.items.length)return null;
 return <section className="search-related"><h2>相關內容</h2>{result.items.map(r=><div key={r.item.kind+":"+r.item.id}><p className="search-reason">{r.reason==="editorial-event"?"消息與活動的已發布關聯":"已核定內容關聯"}</p><SearchResultItem item={r.item}/></div>)}</section>;
}
