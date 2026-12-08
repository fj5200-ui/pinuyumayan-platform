// 撤權即時快取失效（eng-30-04）：filer 事件 → edge 清除計畫。策略 ban 全域 path；WAV 衍生檔一併列入。
export function purgePlanForEvent(ev){
 if(typeof ev!=="object"||ev===null)return null;
 const path=ev.FullPath??ev.fullPath??ev.file_path;
 const action=ev.action??ev.Action??"update";
 if(typeof path!=="string"||!path.startsWith("/buckets/"))return null;
 const rest=path.slice("/buckets/".length);const i=rest.indexOf("/");
 if(i<=0)return null;
 const bucket=rest.slice(0,i),key=rest.slice(i+1);
 if(key.length===0)return null;
 const urls=[`https://media.pinuyumayan.tw/${bucket}/${key}`];
 if(key.toLowerCase().endsWith(".wav")){
  const stem=key.slice(0,-4);
  urls.push(`https://media.pinuyumayan.tw/${bucket}/${stem}.m4a`);
  urls.push(`https://media.pinuyumayan.tw/${bucket}/${stem}.opus`);
 }
 return{bucket,key,action,edgeUrls:urls,strategy:"ban"};
}
export function revokePlan(bucket,keys){
 return keys.filter(k=>typeof k==="string"&&k.length>0).map(k=>({bucket,key:k,action:"delete",edgeUrls:[`https://media.pinuyumayan.tw/${bucket}/${k}`],strategy:"ban"}));
}
