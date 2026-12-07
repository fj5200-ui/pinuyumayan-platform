import {isKnowledgeMetadata,isSectionId,KNOWLEDGE_FUNCTIONS,KNOWLEDGE_PROBLEM_TYPES} from "./knowledge-metadata.ts";
import {CATEGORIES,isInstant,isSlug,isPayload,type Kind,type DocumentPayload,type EventInfo,type Window} from "./content.ts";
export type EditorIssue={step:number;field:string;message:string};
export const EDITOR_STEPS={news:["消息基本資料","撰寫消息","封面與延伸資料","來源與關聯","發布與預覽"],events:["活動基本資料","地點與內容","媒體與相關內容","參與及報名規則","發布與預覽"],knowledge:["知識基本資料","撰寫內容","搜尋與適用範圍","來源與授權","發布與預覽"]} as const;
const text=(v:string,max:number,min=0)=>v.length>=min&&v.length<=max&&v===v.trim()&&!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(v);
const safeUrl=(x:string|null)=>{if(x===null)return true;if(!text(x,1000,1)||!/^https:\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}(:443)?([/?#][^\s]*)?$/.test(x))return false;try{const u=new URL(x);return u.protocol==="https:"&&!u.username&&!u.password&&(!u.port||u.port==="443")&&u.hostname.includes(".")&&!u.hostname.endsWith(".invalid");}catch{return false;}};
const midnight=(x:string)=>new Date(Date.parse(x)+8*3600000).toISOString().slice(11)==="00:00:00.000Z";
function dates(e:EventInfo):EditorIssue|null{
 const issue=(field:string,message:string)=>({step:1,field,message});
 if(e.dateState==="pending")return e.startsAt===null&&e.endsAt===null&&!e.allDay?null:issue("dateState","待確認日期不得填入推測時間。");
 if(!isInstant(e.startsAt))return issue("startsAt","請填寫已確認的開始日期時間。");
 if(!isInstant(e.endsAt)||Date.parse(e.endsAt)<=Date.parse(e.startsAt))return issue("endsAt","結束時間必須晚於開始時間。");
 if(e.allDay&&!midnight(e.startsAt))return issue("startsAt","全天活動開始須為台灣時間午夜。");
 if(e.allDay&&!midnight(e.endsAt))return issue("endsAt","全天活動結束須為台灣時間午夜。");
 return null;
}
function win(w:Window|null,step:number,prefix:string):EditorIssue|null{
 if(w===null)return null;
 if(!isInstant(w.from))return {step,field:prefix+"-from",message:"請填寫有效期間的開始時間。"};
 if(!isInstant(w.until)||Date.parse(w.until)<=Date.parse(w.from))return {step,field:prefix+"-until",message:"有效期間結束必須晚於開始。"};
 if(!Number.isInteger(w.rank)||w.rank<0||w.rank>1000)return {step,field:prefix+"-rank",message:"排序優先級須為 0 至 1000 的整數。"};
 return null;
}
export function stepIssue(kind:Kind,p:DocumentPayload,slug:string,creating:boolean,step:number):EditorIssue|null{
 const issue=(field:string,message:string)=>({step,field,message});
 if(step===1){
  if(kind==="knowledge"&&(!p.knowledge||!["guide","faq"].includes(p.knowledge.format)))return issue("knowledge-format","請選擇操作說明或常見問題。");
  if(!text(p.title,160,1))return issue("title","請輸入有效標題（最多 160 字）。");
  if(!text(p.summary,500,1))return issue("summary","請填寫摘要（最多 500 字）。");
  if(!Object.hasOwn(CATEGORIES[kind],p.category))return issue("category","請選擇適用分類。");
  if(!text(p.indigenousTitle,160))return issue("indigenousTitle","族語名稱含無效字元或超過長度。");
  if(!text(p.villageLabel,120))return issue("villageLabel","部落名稱含無效字元或超過長度。");
  if(creating&&!isSlug(slug.trim()))return issue("slug","請輸入英文小寫、數字及單一連字號的網址識別碼。");
  if(kind==="events"&&p.event)return dates(p.event);
 }
 if(step===2){
  if(kind==="knowledge"&&(!p.knowledge||p.knowledge.sectionIds.length!==p.blocks.length||new Set(p.knowledge.sectionIds).size!==p.blocks.length||!p.knowledge.sectionIds.every(isSectionId)))return issue("blocks","請確認每段有獨立、固定的段落錨點。");
  if(p.blocks.length<1||p.blocks.length>30)return issue("blocks","請保留 1 至 30 個正文區塊。");
  let total=0;
  for(let i=0;i<p.blocks.length;i++){
   const b=p.blocks[i];total+=b.text.length;
   if(!["heading","paragraph"].includes(b.type)||!text(b.text,b.type==="heading"?160:2000,1)||total>10000)return issue("block-"+i,"請確認此段內容非空白且符合長度與格式限制。");
  }
  if(kind==="events"&&p.event){
   if(!text(p.event.organizer,120,1))return issue("organizer","請填寫主辦單位。");
   if(p.event.place!==null&&!text(p.event.place,200,1))return issue("place","請確認公開地點文字。");
  }
 }
 if(step===3){
  if(kind==="knowledge"){
   const m=p.knowledge;if(!m)return issue("knowledge-format","請選擇知識格式。");
   if(!text(m.appliesToVersion,80,1)||m.appliesToVersion!==m.appliesToVersion.normalize("NFC"))return issue("knowledge-appliesToVersion","請填寫適用版本，最多 80 字。");
   if(m.functions.length>17||new Set(m.functions).size!==m.functions.length||m.functions.some(x=>!Object.hasOwn(KNOWLEDGE_FUNCTIONS,x)))return issue("knowledge-functions","請確認相關功能，不得重複。");
   if(m.problemTypes.length>6||new Set(m.problemTypes).size!==m.problemTypes.length||m.problemTypes.some(x=>!Object.hasOwn(KNOWLEDGE_PROBLEM_TYPES,x)))return issue("knowledge-problemTypes","請確認問題類型，不得重複。");
   for(const key of ["keywords","synonyms"] as const)if(m[key].length>20||new Set(m[key]).size!==m[key].length||m[key].some(x=>!text(x,60,1)||x!==x.normalize("NFC")))return issue("knowledge-"+key,"搜尋詞不得重複，最多 20 個，每個最多 60 字。");
   if(!isKnowledgeMetadata(m,p.blocks.length))return issue("knowledge-relatedIds","請確認關聯文章與段落錨點。");
  }
  if(p.tags.length>12||new Set(p.tags).size!==p.tags.length||p.tags.some(t=>!text(t,40,1)))return issue("tags","標籤不得重複，最多 12 個，每個最多 40 字。");
  if(kind==="events")return win(p.featured,3,"featured");
 }
 if(step===4){
  if(!text(p.publisher,120,1))return issue("publisher","請填寫發布單位。");
  if(!text(p.sourceName,200,1))return issue("sourceName","請填寫原始來源名稱。");
  if(!safeUrl(p.sourceUrl))return issue("sourceUrl","來源網址須為有效 HTTPS 網址，且不含憑證。");
  if(!text(p.license,200,1))return issue("license","請填寫來源授權說明。");
  const e=p.event;
  if(e){
   if(!text(e.participationNotes,500,e.participation==="public"?0:1))return issue("participationNotes","限定或不開放參與須填寫參與限制。");
   if(!text(e.recordingNotes,500))return issue("recordingNotes","請確認攝影與錄音限制文字。");
   if(e.registrationMode==="external"){
    if(!e.registrationUrl||!safeUrl(e.registrationUrl))return issue("registrationUrl","請填寫主辦單位有效 HTTPS 報名網址。");
    if(!isInstant(e.registrationOpensAt))return issue("registrationOpensAt","請填寫報名開始時間。");
    if(!isInstant(e.registrationClosesAt)||Date.parse(e.registrationClosesAt)<=Date.parse(e.registrationOpensAt)||!e.endsAt||Date.parse(e.registrationClosesAt)>Date.parse(e.endsAt))return issue("registrationClosesAt","截止時間須晚於開放，且不得超過活動結束。");
   }
  }
 }
 if(step===5&&kind==="news")return win(p.featured,5,"featured")??win(p.announcement,5,"announcement");
 return null;
}
export function firstEditorIssue(kind:Kind,p:DocumentPayload,slug:string,creating:boolean):EditorIssue|null{
 for(let i=1;i<=5;i++){const e=stepIssue(kind,p,slug,creating,i);if(e)return e;}
 return isPayload(p,kind)?null:{step:5,field:"review",message:"資料仍不符合 Z1 內容契約，請核對活動限制與欄位。"};
}
export function optionalStepEmpty(kind:Kind,p:DocumentPayload){return kind!=="knowledge"&&p.tags.length===0&&(kind==="news"||p.featured===null);}

export function moveEditorBlock<T>(blocks:readonly T[],index:number,direction:-1|1):T[]{
 const next=index+direction;if(!Number.isInteger(index)||index<0||index>=blocks.length||(direction!==-1&&direction!==1)||next<0||next>=blocks.length)return [...blocks];
 const result=[...blocks];[result[index],result[next]]=[result[next],result[index]];return result;
}
