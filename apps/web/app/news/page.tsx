import type {Metadata} from "next";
import {ContentList} from "../../components/content-pages";
import {newsFeedLinks} from "../../lib/news-feed";
import "../editorial.css";

export const dynamic="force-dynamic";

export function generateMetadata():Metadata{
 const feeds=newsFeedLinks();
 return {
  title:"最新消息",
  ...(feeds?{alternates:{types:{
   "application/rss+xml":feeds.rss,
   "application/atom+xml":feeds.atom,
  }}}:{}),
 };
}

export default async function Page({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
 return <ContentList kind="news" searchParams={await searchParams} subscriptions={newsFeedLinks()}/>;
}
