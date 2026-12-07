import {BookmarkButton} from "../../../../components/bookmark-actions";
import {RelatedContent} from "../../../../components/search-results";
import Link from "next/link";
import {notFound} from "next/navigation";
import {readLanguageEntry} from "../../../../lib/language-upstream";
import {DIALECT_NAMES,SOURCE_RIGHTS_URL} from "../../../../../../packages/platform-contract/language.ts";
import "../../language.css";
import "../../../heritage.css";
import {RightsNoticeView} from "../../../../components/rights-notice";
import {LICENSES,type RightsNotice} from "../../../../../../packages/platform-contract/rights.ts";
export const dynamic="force-dynamic";
export default async function Page({params}:{params:Promise<{id:string}>}){
 const r=await readLanguageEntry((await params).id);
 if(r.status===404)notFound();
 if(!r.entry)return <main id="main" className="content"><h1>無法取得語料</h1><Link href="/learn/dictionary">返回辭典</Link></main>;
 const x=r.entry;
 const code=x.declaredLicense==="CC BY-NC 4.0"?"CC-BY-NC-4.0":"CC-BY-NC-SA-4.0";
 const notice:RightsNotice={code,rawLabel:x.declaredLicense,version:LICENSES[code].version,officialUri:LICENSES[code].uri,labelState:"reported",sourceTitle:x.source==="ilrdf"?"ILRDF 辭典（FormosanBank XML）":"族語 E 樂園學習詞表（FormosanBank XML）",sourceUri:"https://github.com/FormosanBank/FormosanBank/blob/"+x.sourceCommit+"/"+x.sourcePath,provider:"FormosanBank 收錄之原始來源",creator:null,rightsHolder:null,attribution:x.citation,sourceVersion:x.sourceCommit,adaptation:"none",modificationNote:null,rightsState:"pending",cultureState:"pending",sourceChecked:false,conditionsChecked:false,markerVerified:false};
 return <main id="main" className="content language-page"><nav className="crumb" aria-label="目前位置"><Link href="/learn/dictionary">族語辭典</Link> / 詞彙詳細</nav><section className="auth-card language-word"><p className="eyebrow">{DIALECT_NAMES[x.dialect]}方言 · {x.source==="ilrdf"?"ILRDF 辭典":"E 樂園學習詞表"}</p><h1 lang="pyu">{x.original}</h1><h2>{x.zh.join("；")}</h2><dl><dt>來源標準拼寫</dt><dd lang="pyu">{x.standard}</dd><dt>原始音標</dt><dd>{x.originalPhonetic??"來源未提供"}</dd><dt>標準音標</dt><dd>{x.standardPhonetic??"來源未提供"}</dd>{x.en.length>0&&<><dt>英文詞義</dt><dd>{x.en.join("；")}</dd></>}<dt>真人錄音</dt><dd>{x.audioReferences?"原始資料含音訊索引；尚未核對此記錄與 S3 物件的逐筆對應及公開權利，不啟用播放。":"來源無音訊索引，不以其他方言或未核定 TTS 替代。"}</dd></dl></section>
 <section className="auth-card language-rights"><h2>來源與權利</h2><p>{x.citation}</p><RightsNoticeView notice={notice}/><p>此標示不等於本平台已取得完整轉載或文化核定。{x.sourceRights==="approved"?"權利已核定。":"來源權利待核對。"}{x.cultureState==="approved"?"文化已核定。":"文化核定待完成。"}</p>{x.source==="ilrdf"&&<p><a href={SOURCE_RIGHTS_URL} rel="noreferrer">原始 ILRDF 權利聲明</a>：須核對引用及超出合理範圍的許可。</p>}<a href={"https://github.com/FormosanBank/FormosanBank/blob/"+x.sourceCommit+"/"+x.sourcePath} rel="noreferrer">檢視固定版本原始 XML</a><p className="source-record">來源記錄：{x.sourceRecordId}</p></section>
 {x.sourceRights==="approved"&&x.cultureState==="approved"&&<><BookmarkButton key={x.id} target={{kind:"language",id:x.id}}/><RelatedContent kind="language" id={x.id}/></>}
 </main>;
}
