import Link from "next/link";
import {notFound} from "next/navigation";
import {mediaEnabled,readMediaCatalog} from "../../lib/media-upstream";
import {MediaPlayback} from "./view";
import "./media.css";
export const dynamic="force-dynamic";
export const metadata={title:"影音典藏｜媒體交付驗證",robots:{index:false,follow:false}};
export default async function Page(){
 if(!mediaEnabled())notFound();
 const catalog=await readMediaCatalog();
 return <main id="main" className="content media-page"><div className="heading"><div><nav className="crumb" aria-label="目前位置"><Link href="/">首頁</Link> / 影音典藏</nav><p className="eyebrow">S3 實際交付 · 私有驗證</p><h1>影音典藏</h1><p>既有真人族語音訊交付樣本。波紋由實際 PCM 音訊取樣，點擊波紋播放或暫停。</p></div></div>
 {!catalog?<section className="auth-card" role="status"><h2>媒體服務暫時無法取得</h2><p>未取得有效 S3 驗證清冊，不提供備用假音檔。</p><Link href="/media">重新載入</Link></section>:<><MediaPlayback catalog={catalog}/><section className="auth-card media-source"><h2>來源與權利</h2><p>FormosanBank · {catalog.source.releaseId}</p><p>固定來源版本：<code>{catalog.source.commit}</code></p><p>既有來源樣本僅供本隔離環境的交付與播放器驗證。混合來源語料必須逐項核對上游權利、引用及文化限制；本輪未新增公開發布，也未加入私人 TTS。</p><a href={"https://github.com/FormosanBank/FormosanBank/blob/"+catalog.source.commit+"/LICENSE.md"} rel="noreferrer">檢視固定版本授權說明</a></section></>}
 </main>;
}
