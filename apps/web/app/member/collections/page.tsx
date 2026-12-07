import Link from "next/link";
import {redirect} from "next/navigation";
import {readBookmarks} from "../../../lib/member-upstream";
import {sessionToken} from "../../../lib/identity-upstream";
import {MemberWorkspace} from "../../../components/member-workspace";
import {CollectionList} from "../../../components/bookmark-actions";
import {parseBookmarkQuery,bookmarkQueryString} from "../../../../../packages/platform-contract/member.ts";
import {SEARCH_TYPES} from "../../../../../packages/platform-contract/search.ts";
export const dynamic="force-dynamic";
export default async function Page({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
 if(!await sessionToken())redirect("/login?next=/member/collections");
 const raw=Object.fromEntries(Object.entries(await searchParams).filter(([,v])=>v!==undefined)),q=parseBookmarkQuery(raw),f=q??parseBookmarkQuery({})!,r=q?await readBookmarks(q):null;
 if(r?.status===401)redirect("/login?next=/member/collections");
 return <MemberWorkspace title="我的收藏" active="/member/collections"><p>私人收藏不對其他會員或訪客公開；下架內容只保留可移除的引用。</p><form className="collection-filter" action="/member/collections" method="get"><label>搜尋收藏<input name="q" type="search" maxLength={100} defaultValue={f.q}/></label><label>分類<select name="kind" defaultValue={f.kind}><option value="all">全部</option>{Object.entries(SEARCH_TYPES).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label><label>排序<select name="sort" defaultValue={f.sort}><option value="newest">最近收藏</option><option value="oldest">最早收藏</option></select></label><button className="auth-primary" type="submit">查詢</button></form>{!q?<p>查詢條件無效。<Link href="/member/collections">清除篩選</Link></p>:!r?.data?<p role="status">無法取得收藏資料。<Link href={"/member/collections?"+bookmarkQueryString(f)}>重新整理</Link></p>:<CollectionList data={r.data}/>}<p className="auth-note">目前接入五種公開內容來源；完整影音、自訂收藏清單與 Android 同步待接線。</p></MemberWorkspace>;
}