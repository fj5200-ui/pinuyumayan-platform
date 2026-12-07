import type {DocumentPayload} from "../../../packages/platform-contract/content.ts";
import {articleSections} from "../lib/knowledge-reading";
export function EditorialBody({blocks,permalinks=false,sectionIds}:{blocks:DocumentPayload["blocks"];permalinks?:boolean;sectionIds?:readonly string[]}){
 const ids=new Map(permalinks?articleSections(blocks,sectionIds).map(s=>[s.index,s.id]):[]);
 return <div className="editorial-body">{blocks.map((b,i)=>b.type==="heading"?<h2 key={i} id={ids.get(i)}>{b.text}{permalinks&&<a className="article-permalink" href={"#"+encodeURIComponent(ids.get(i)!)} aria-label={"連結至「"+b.text+"」"}>#</a>}</h2>:<p key={i}>{b.text}</p>)}</div>;
}
