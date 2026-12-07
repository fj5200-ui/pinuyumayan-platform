// Format from numeric parts rather than ICU-specific separators. SSR and browser must hydrate identically.
export function formatMonitoringTime(value:string|null):string{
 if(value===null||!Number.isFinite(Date.parse(value)))return "尚無有效紀錄";
 const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Taipei",calendar:"gregory",numberingSystem:"latn",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(new Date(value));
 const map=new Map(parts.map(p=>[p.type,p.value]));
 return map.get("year")+"/"+map.get("month")+"/"+map.get("day")+" "+map.get("hour")+":"+map.get("minute")+":"+map.get("second");
}
