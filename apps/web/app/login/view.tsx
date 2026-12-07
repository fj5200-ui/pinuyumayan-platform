"use client";
import {useState,type FormEvent} from "react";
import {resetSearchHistoryForIdentityChange} from "../../lib/search-history";
export function LoginForm({next}:{next:string}){
 const [busy,setBusy]=useState(false),[message,setMessage]=useState("");
 async function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();if(busy)return;setBusy(true);setMessage("");const f=e.currentTarget,d=new FormData(f);const otp=String(d.get("otp")??"").trim();
 try{const r=await fetch("/api/identity/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({identifier:String(d.get("identifier")??"").trim(),password:String(d.get("password")??""),...(otp?{otp}:{})})});
 if(r.ok){f.reset();resetSearchHistoryForIdentityChange();location.replace(next);return;}
 setMessage(r.status===401?"登入資料或驗證碼不正確。":r.status===429?"嘗試次數過多，請稍後再試。":"暫時無法完成登入。");}
 catch{setMessage("連線失敗，請稍後再試。");}finally{setBusy(false);}
 }
 return <form className="auth-form" onSubmit={submit}><label>登入帳號<input name="identifier" type="email" autoComplete="username" maxLength={120} required/></label><label>密碼<input name="password" type="password" autoComplete="current-password" minLength={12} maxLength={128} required/></label><label>動態驗證碼（已設定者）<input name="otp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6}/></label><button className="auth-primary" type="submit" disabled={busy}>{busy?"驗證中…":"登入"}</button><p aria-live="polite" role="status" className="auth-message">{message}</p></form>;
}
