import Link from "next/link";

/** 全站 404：如實告知查無內容，不虛構頁面；提供回首頁與服務支援去處。 */
export default function NotFound(){
 return <div className="state-panel" role="status">
  <h1>查無此頁面</h1>
  <p>連結可能已變更，或內容尚未發布。可以回首頁，或到服務與支援尋求協助。</p>
  <div className="state-actions">
   <Link href="/">回首頁</Link>
   <Link href="/support">服務與支援</Link>
  </div>
 </div>;
}
