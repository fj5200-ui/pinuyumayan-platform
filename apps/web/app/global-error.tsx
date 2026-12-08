"use client";

/** 根層錯誤邊界：Root Layout 本身失敗時的最後防線，自帶 html/body，不依賴任何樣式表。 */
export default function GlobalError({error,reset}:{error:Error&{digest?:string};reset:()=>void}){
 return <html lang="zh-Hant-TW"><body style={{margin:0,padding:"24px",background:"#F1F3F8",color:"#15151B",fontFamily:"system-ui,-apple-system,'Noto Sans TC',sans-serif"}}>
  <h1 style={{fontSize:"1.25rem",margin:"0 0 10px"}}>平台暫時無法啟動</h1>
  <p style={{margin:"0 0 18px",lineHeight:1.65}}>發生未預期的錯誤，請重新載入頁面。</p>
  <button type="button" onClick={reset} style={{minHeight:"44px",padding:"10px 18px",borderRadius:"10px",border:"1px solid #383740",background:"#15151B",color:"#FFFFFF",cursor:"pointer",fontSize:"1rem"}}>重新載入</button>
  {error.digest&&<small style={{display:"block",marginTop:"14px",color:"#5A5D66"}}>錯誤代碼 {error.digest}</small>}
 </body></html>;
}
