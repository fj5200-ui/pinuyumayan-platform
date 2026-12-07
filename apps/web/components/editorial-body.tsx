import type {DocumentPayload} from "../../../packages/platform-contract/content.ts";
export function EditorialBody({blocks}:{blocks:DocumentPayload["blocks"]}){return <div className="editorial-body">{blocks.map((b,i)=>b.type==="heading"?<h2 key={i}>{b.text}</h2>:<p key={i}>{b.text}</p>)}</div>;}
