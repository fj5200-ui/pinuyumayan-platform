import {calendarExportQuery} from "../../../../../../packages/platform-contract/event-calendar-export.ts";
import {taipeiCalendarDay} from "../../../../../../packages/platform-contract/calendar.ts";
import {calendarExportError,calendarPeriodDownload} from "../../../../lib/calendar-download";

export const dynamic="force-dynamic";
export function GET(request:Request){
 const today=taipeiCalendarDay();
 const query=calendarExportQuery(new URL(request.url).searchParams,today);
 if(!query)return calendarExportError(400,"行事曆日期或篩選條件無效。");
 return calendarPeriodDownload(query);
}
