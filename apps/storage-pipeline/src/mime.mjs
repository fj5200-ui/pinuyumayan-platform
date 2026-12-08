// 上傳掃描：檔頭嗅探（magic bytes）與 MIME 白名單（eng-30-04）。宣告型別必須與嗅探結果同族。
export const MIME_WHITELIST=new Set(["audio/wav","audio/x-wav","audio/aac","audio/mp4","audio/opus","audio/ogg","audio/mpeg","audio/flac","video/mp4","video/webm","image/jpeg","image/png","image/webp","image/gif"]);
const FAMILY={wav:"audio",aac:"audio",opus:"audio",ogg:"audio",mp3:"audio",flac:"audio",mp4v:"video",webmv:"video",jpg:"image",png:"image",webp:"image",gif:"image"};
export function sniff(buf){
 if(!buf||buf.length<12)return{mime:"unknown",family:"unknown"};
 const b=buf;const hex=(i,n)=>[...b.slice(i,i+n)].map(x=>x.toString(16).padStart(2,"0")).join("");
 if(hex(0,4)==="52494646"&&hex(8,4)==="57415645")return{mime:"audio/wav",family:"audio"};
 if(hex(0,4)==="4f676753")return{mime:"audio/ogg",family:"audio"};
 if(hex(0,3)==="494433"||(b[0]===0xff&&(b[1]&0xe0)===0xe0))return{mime:"audio/mpeg",family:"audio"};
 if(hex(0,4)==="664c6143")return{mime:"audio/flac",family:"audio"};
 if(hex(4,4)==="66747970"){const brand=hex(8,4);return{mime:brand==="4d344120"?"audio/mp4":"video/mp4",family:brand==="4d344120"?"audio":"video"};}
 if(hex(0,4)==="1a45dfa3")return{mime:"video/webm",family:"video"};
 if(hex(0,2)==="ffd8")return{mime:"image/jpeg",family:"image"};
 if(hex(0,8)==="89504e470d0a1a0a")return{mime:"image/png",family:"image"};
 if(hex(0,4)==="52494646"&&hex(8,4)==="57454250")return{mime:"image/webp",family:"image"};
 if(hex(0,3)==="474946")return{mime:"image/gif",family:"image"};
 return{mime:"unknown",family:"unknown"};
}
export function declaredFamily(m){const k=Object.keys(FAMILY).find(k=>m.includes(k)||k==="mp3"&&m==="audio/mpeg"||k==="wav"&&m.includes("wav"));return k?FAMILY[k]:m.startsWith("audio/")?"audio":m.startsWith("video/")?"video":m.startsWith("image/")?"image":"unknown";}
export function isAllowed(sniffed,declared){if(!MIME_WHITELIST.has(declared))return false;const f=declaredFamily(declared);return sniffed.family!=="unknown"&&sniffed.family===f;}
