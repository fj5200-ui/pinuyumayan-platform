import {redirect} from "next/navigation";
import {safeReturnTo} from "../../../../packages/platform-contract/identity.ts";
import {readIdentity} from "../../lib/identity-upstream";
import {LoginForm} from "./view";
export const dynamic="force-dynamic";
export default async function LoginPage({searchParams}:{searchParams:Promise<{next?:string}>}){
 const next=safeReturnTo((await searchParams).next);
 const r=await readIdentity();if(r.identity)redirect(next);
 return <main id="main" className="auth-main"><section className="auth-card"><div className="eyebrow">單一會員身分</div><h1>登入卑南族文化綜合平台</h1><p>網站會員與管理後台共用登入。此為隔離驗證環境，尚未開放真人註冊。</p><LoginForm next={next}/><p className="auth-note">本輪驗證帳號密碼及管理者 TOTP；真人 Email 驗證與 Passkey 註冊尚未啟用。</p></section></main>;
}
