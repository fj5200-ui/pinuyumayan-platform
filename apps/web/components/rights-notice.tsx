import {isRightsNotice,mayPublish,markerPath,labelText,LICENSES,type RightsNotice} from "../../../packages/platform-contract/rights.ts";
export function RightsNoticeView({notice}:{notice:RightsNotice}){
 if(!isRightsNotice(notice))return <section aria-label="來源及權利"><p>來源權利資料尚無法確認。</p></section>;
 const path=markerPath(notice,["by-nc","by-nc-sa"]),cleared=mayPublish(notice);
 const policy=notice.code==="UNKNOWN"?null:LICENSES[notice.code];
 return <section className="rights-notice" aria-label="來源及授權">
 <h2>來源及授權</h2><p><a href={notice.sourceUri} rel="noopener noreferrer">{notice.sourceTitle}</a></p><p>{notice.provider}</p>
 {notice.creator&&<p>作者／創作者：{notice.creator}</p>}{notice.rightsHolder&&<p>權利人：{notice.rightsHolder}</p>}
 {notice.sourceVersion&&<p>來源版本：{notice.sourceVersion}</p>}{notice.attribution&&<p>署名：{notice.attribution}</p>}
 <div className="rights-license">{path&&notice.officialUri&&<a href={notice.officialUri} rel="license noopener noreferrer"><img src={path} alt={notice.rawLabel+" 官方授權標章"} width={88} height={31}/></a>}{notice.officialUri?<a href={notice.officialUri} rel="license noopener noreferrer">{labelText(notice)}{notice.version?" · "+notice.version:""}</a>:<span>{labelText(notice)}</span>}</div>
 {policy&&<p className="rights-conditions">{[policy.nc?"非商業性":null,policy.sa?"相同方式分享":null,policy.nd?"禁止散布改作":null].filter(Boolean).join(" · ")}</p>}
 {notice.modificationNote&&<p>改作／整理：{notice.modificationNote}</p>}{notice.code==="ODbL-1.0"&&<p><a href="https://www.openstreetmap.org/copyright" rel="noopener noreferrer">OpenStreetMap 資料與署名說明</a>；圖磚及資料庫義務須另行遵守。</p>}
 {!cleared&&<p role="status">僅為來源與授權核對資訊，尚不代表可公開或重用；原始來源及文化條件須各自核定。</p>}
 </section>;
}
