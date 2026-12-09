// V3.2 Batch 2 (W1-03): web-event-archive — 歷史活動紀錄.
// Reuses the shared ContentList (kind="events") with state fixed to "ended":
// the design requires 年度、部落、類型、活動紀錄 with shared search + list,
// all of which the existing published-events upstream already provides
// (category, village, date range, keyword, sort, pagination). No new data
// source, no fake content: only already-published, ended events are shown.
import {ContentList} from "../../../components/content-pages";
import "../../editorial.css";
export const dynamic="force-dynamic";
export const metadata={title:"歷史活動紀錄"};
export default async function Page({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
 return <ContentList kind="events" searchParams={await searchParams} baseHref="/events/archive" fixedState="ended" heading={{title:"歷史活動紀錄",description:"已結束的活動紀錄。依年度、部落、類型、日期與關鍵字篩選；僅呈現已核定且可公開的內容。",parentHref:"/events",parentLabel:"活動消息"}}/>;
}
