import "server-only";
import {calendarEvent,calendarFile} from "../../../packages/platform-contract/event-calendar-export.ts";
import type {PublicItem,PublicQuery} from "../../../packages/platform-contract/content.ts";
import {readContent} from "./content-upstream";

const privateHeaders={"cache-control":"no-store","x-content-type-options":"nosniff"};
export const calendarExportError=(status:number,message:string)=>new Response(message,{status,headers:privateHeaders});

export function calendarDownload(items:readonly PublicItem[],filename:string):Response{
 const events=items.map(calendarEvent).filter(event=>event!==null);
 return new Response(calendarFile(events),{headers:{...privateHeaders,"content-type":"text/calendar; charset=utf-8",
  "content-disposition":'attachment; filename="'+filename+'"'}});
}

export async function calendarPeriodDownload(q:PublicQuery):Promise<Response>{
 const first=await readContent(q);
 if(!first)return calendarExportError(503,"暫時無法取得公開活動。");
 const pages=Math.ceil(first.total/q.limit);
 if(pages>5)return calendarExportError(422,"活動數量過多，請縮小日期範圍或套用篩選後再下載。");
 const items=[...first.items];
 for(let page=2;page<=pages;page++){
  const result=await readContent({...q,page});
  if(!result||result.total!==first.total)return calendarExportError(503,"公開活動已更新，請重新下載。");
  items.push(...result.items);
 }
 if(new Set(items.map(item=>item.id)).size!==items.length)return calendarExportError(503,"公開活動已更新，請重新下載。");
 return calendarDownload(items,"puyuma-events.ics");
}
