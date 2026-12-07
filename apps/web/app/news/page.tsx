import type {Metadata} from "next";
import {ContentList} from "../../components/content-pages";
import {newsFeedOrigin} from "../../lib/news-feed";
import "../editorial.css";

export const dynamic="force-dynamic";

export function generateMetadata():Metadata{
 const origin=newsFeedOrigin();
 return {
  title:"最新消息",
  ...(origin?{alternates:{types:{
   "application/rss+xml":origin+"/news/rss.xml",
   "application/atom+xml":origin+"/news/atom.xml",
  }}}:{}),
 };
}

export default async function Page({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
 return <ContentList kind="news" searchParams={await searchParams}/>;
}
