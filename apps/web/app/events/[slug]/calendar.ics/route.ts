import {isSlug} from "../../../../../../packages/platform-contract/content.ts";
import {calendarEvent} from "../../../../../../packages/platform-contract/event-calendar-export.ts";
import {calendarDownload,calendarExportError} from "../../../../lib/calendar-download";
import {readContentDetail} from "../../../../lib/content-upstream";

export const dynamic="force-dynamic";
export async function GET(_request:Request,{params}:{params:Promise<{slug:string}>}){
 const {slug}=await params;
 if(!isSlug(slug))return calendarExportError(404,"活動行事曆不可下載。");
 const result=await readContentDetail("events",slug);
 if(result.status===404)return calendarExportError(404,"活動行事曆不可下載。");
 if(!result.item)return calendarExportError(503,"暫時無法取得公開活動。");
 if(!calendarEvent(result.item))return calendarExportError(404,"活動行事曆不可下載。");
 return calendarDownload([result.item],"puyuma-"+slug+".ics");
}
