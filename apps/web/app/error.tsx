"use client";
import Link from "next/link";

/** 路由層錯誤邊界：不顯示內部錯誤訊息，僅提供淨化的錯誤代碼與重試／回首頁動作。 */
export default function RouteError({error,reset}:{error:Error&{digest?:string};reset:()=>void}){
 return <div className="state-panel" role="alert">
  <h1>無法顯示此頁面</h1>
  <p>連線或伺服器發生問題。可以重試，或回首頁繼續瀏覽。</p>
  <div className="state-actions">
   <button type="button" onClick={reset}>重試</button>
   <Link href="/">回首頁</Link>
  </div>
  {error.digest&&<small>錯誤代碼 {error.digest}</small>}
 </div>;
}
