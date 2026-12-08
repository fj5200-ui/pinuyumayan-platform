import Link from "next/link";
import type {EventVillageResult} from "../../../packages/platform-contract/content.ts";

export function eventVillagePage(value:unknown):number{
 return typeof value==="string"&&/^[1-9]\d{0,3}$/.test(value)&&Number(value)<=2000?Number(value):1;
}

export function eventVillagePageHref(href:string,page:number):string{
 return href+(page>1?(href.includes("?")?"&":"?")+"villagePage="+page:"")+"#event-village-filter";
}

export function EventVillageField({selected,result,href}:{selected?:string;result:EventVillageResult|null;href:string}){
 const last=result?Math.min(2000,Math.ceil(result.total/result.limit)):0;
 const options=result?.items??[];
 const visible=selected&&!options.some(item=>item.label===selected)?[{label:selected,count:null},...options]:options;
 return <div id="event-village-filter" className="event-village-field">
  <label>部落<select key={`${selected??""}:${result?.page??0}`} name="village" defaultValue={selected??""}>
   <option value="">全部部落</option>
   {visible.map(({label,count})=><option key={label} value={label}>{label}{count===null?"":`（${count}）`}</option>)}
  </select></label>
  {!result?<small role="status">暫時無法取得部落選項。</small>:
   (last>1||result.page>1)&&<nav aria-label="部落選項分頁">
    {result.page>1&&<Link href={eventVillagePageHref(href,Math.min(result.page-1,Math.max(1,last)))} prefetch={false}>上一頁</Link>}
    {last>0&&result.page<=last&&<small>第 {result.page}／{last} 頁</small>}
    {result.page<last&&<Link href={eventVillagePageHref(href,result.page+1)} prefetch={false}>下一頁</Link>}
   </nav>}
 </div>;
}
