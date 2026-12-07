import {calendarExportQuery} from "../../../../../../packages/platform-contract/event-calendar-export.ts";
import {calendarExportError,calendarPeriodDownload} from "../../../../lib/calendar-download";

export const dynamic="force-dynamic";
export function GET(request:Request){
 const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
 const query=calendarExportQuery(new URL(request.url).searchParams,today);
 if(!query)return calendarExportError(400,"行事曆日期或篩選條件無效。");
 return calendarPeriodDownload(query);
}
