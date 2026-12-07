import Link from "next/link";
import {notFound} from "next/navigation";
import {isSlug} from "../../../packages/platform-contract/content.ts";
import {parseKnowledgeQuery,KNOWLEDGE_FUNCTIONS} from "../../../packages/platform-contract/knowledge.ts";
import {readKnowledge,readKnowledgeDetail,readKnowledgeRelated} from "../lib/knowledge-upstream";
import {sessionToken} from "../lib/identity-upstream";
import {KnowledgeSearch} from "./knowledge-search";
import {KnowledgeFeedbackControl} from "./knowledge-feedback";
import {EditorialBody} from "./editorial-body";
import {ArticleContents} from "./article-contents";
import {BookmarkButton} from "./bookmark-actions";

export async function KnowledgeListPage({params,faq=false}:{params:Record<string,string|string[]|undefined>;faq?:boolean}){
 const raw=Object.fromEntries(Object.entries(params).filter(([,value])=>value!==undefined));
 const query=parseKnowledgeQuery({...raw,...(faq?{format:"faq"}:{})}),data=query?await readKnowledge(query):null;
 const title=faq?"常見問題":"使用說明中心";
 return <main id="main" className="content knowledge-page"><nav className="crumb" aria-label="目前位置"><Link href="/">首頁</Link> / <Link href="/support">服務與支援</Link> / {title}</nav><div className="heading"><div><h1>{title}</h1><p>依功能找到操作方式、相關條件與疑難排解。</p></div><Link className="auth-secondary" href="/support/contact">提出問題回報</Link></div><nav className="knowledge-tabs" aria-label="支援知識"><Link className="auth-secondary" aria-current={!faq?"page":undefined} href="/support/help">全部使用說明</Link><Link className="auth-secondary" aria-current={faq?"page":undefined} href="/support/faq">常見問題</Link></nav>{query?<KnowledgeSearch initial={query} initialData={data} faq={faq}/>:<section className="auth-card"><h2>查詢條件無效</h2><p>請重新選擇文章分類、功能或問題類型。</p><Link href={faq?"/support/faq":"/support/help"}>清除查詢條件</Link></section>}</main>;
}

export async function KnowledgeArticlePage({slug}:{slug:string}){
 if(!isSlug(slug))notFound();
 const result=await readKnowledgeDetail(slug);if(result.status===404)notFound();
 if(!result.item)return <main id="main" className="content knowledge-page"><h1>暫時無法取得說明文章</h1><p>請稍後重試，或透過服務中心取得協助。</p><Link href="/support/help">返回使用說明</Link><Link href="/support/contact">提出問題回報</Link></main>;
 const item=result.item,p=item.payload,k=p.knowledge!;
 const [related,token]=await Promise.all([readKnowledgeRelated(slug,item.id),sessionToken()]);
 const date=(value:string)=>new Intl.DateTimeFormat("zh-TW",{timeZone:"Asia/Taipei",dateStyle:"medium"}).format(new Date(value));
 return <main id="main" className="content knowledge-page"><nav className="crumb" aria-label="目前位置"><Link href="/">首頁</Link> / <Link href="/support">服務與支援</Link> / <Link href="/support/help">使用說明</Link></nav><div className="knowledge-article-layout"><ArticleContents blocks={p.blocks} sectionIds={k.sectionIds}/><article className="editorial-article"><header><p className="eyebrow">{k.format==="faq"?"常見問題":"使用說明"}</p><h1>{p.title}</h1>{p.indigenousTitle&&<p lang="pyu">{p.indigenousTitle}</p>}<p className="editorial-meta">{p.publisher} · <time dateTime={item.updatedAt}>更新 {date(item.updatedAt)}</time> · 內容版本 {item.revision}</p><p>適用版本：{k.appliesToVersion}</p><p className="editorial-summary">{p.summary}</p>{k.functions.length>0&&<p className="auth-note">相關功能：{k.functions.map(id=>KNOWLEDGE_FUNCTIONS[id as keyof typeof KNOWLEDGE_FUNCTIONS]).join("、")}</p>}</header><EditorialBody blocks={p.blocks} permalinks sectionIds={k.sectionIds}/><section className="editorial-source"><h2>說明來源</h2><p>{p.sourceName}</p>{p.sourceUrl&&<a href={p.sourceUrl} rel="noopener noreferrer">原始來源</a>}<p>{p.license}</p></section><BookmarkButton key={item.id} target={{kind:"knowledge",id:item.id}}/><KnowledgeFeedbackControl key={item.id+":"+item.revision} id={item.id} revision={item.revision} slug={slug} hasSession={!!token}/>{related&&related.items.length>0&&<section className="knowledge-related"><h2>相關說明與疑難排解</h2><ul>{related.items.map(other=><li key={other.id}><Link href={"/support/help/"+other.slug}>{other.payload.title}</Link></li>)}</ul></section>}<Link href="/support/help">返回使用說明中心</Link></article></div></main>;
}
