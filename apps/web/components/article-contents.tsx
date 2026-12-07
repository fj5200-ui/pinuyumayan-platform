import type {DocumentPayload} from "../../../packages/platform-contract/content.ts";
import {articleSections} from "../lib/knowledge-reading";

export function ArticleContents({blocks,sectionIds}:{blocks:DocumentPayload["blocks"];sectionIds?:readonly string[]}) {
 const sections=articleSections(blocks,sectionIds);
 if(sections.length===0)return null;
 return <nav className="article-contents" aria-label="文章目錄"><h2>本頁內容</h2><ol>{sections.map(section=><li key={section.id}><a href={"#"+encodeURIComponent(section.id)}>{section.title}</a></li>)}</ol></nav>;
}
