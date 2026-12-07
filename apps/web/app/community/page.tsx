import Link from "next/link";
import {redirect} from "next/navigation";
import {sessionToken} from "../../lib/identity-upstream";
import {SocialWorkspace} from "../../components/social-workspace";
export const dynamic="force-dynamic";export const metadata={title:"社群交流",robots:{index:false,follow:false}};
export default async function Page(){if(!await sessionToken())redirect("/login?next=/community");return <main id="main" className="content social-page"><div className="heading"><div><p className="eyebrow">卑南族文化交流</p><h1>社群動態</h1><p>部落生活、文化與族語交流。</p></div></div><div className="social-layout"><aside className="social-nav"><nav aria-label="社群導航"><Link href="/community" aria-current="page">社群動態</Link><Link href="/community/mine">我的社群</Link><Link href="/community/reports">檢舉與申訴</Link><Link href="/messages">私人訊息</Link><Link href="/member/blocked">封鎖名單</Link></nav></aside><SocialWorkspace/><aside className="social-aside"><h2>交流與公開規則</h2><p>本版為隔離會員交流；所有非私人文字內容須經審查，驗證帳號不進入正式公開站。</p><Link href="/member/privacy">管理個人隱私</Link><p>文字檢舉與申訴使用站內案件。限時動態、媒體及部落限定社群尚待接線。</p></aside></div></main>;}
