// Bound upstream JSON while reading, rather than after Response.text() allocates it.
// Preserve the existing UTF-16 code-unit budgets for Chinese and indigenous text.
export async function discardResponse(response:Response):Promise<void>{
 if(response.body&&!response.body.locked)await response.body.cancel().catch(()=>{});
}
export async function readBoundedJson(response:Response,maxCodeUnits:number):Promise<unknown>{
 const reader=response.body?.getReader();
 if(!reader)throw Error("empty result");
 const decoder=new TextDecoder("utf-8",{fatal:true});
 // A valid UTF-8 string uses at most three bytes per UTF-16 code unit (+ optional BOM).
 const maxBytes=maxCodeUnits*3+3;
 let bytes=0,units=0;
 const parts:string[]=[];
 try{
  if(!Number.isSafeInteger(maxCodeUnits)||maxCodeUnits<1||!Number.isSafeInteger(maxBytes))throw Error("invalid response budget");
  const length=response.headers.get("content-length"),encoding=response.headers.get("content-encoding");
  if((!encoding||encoding.toLowerCase()==="identity")&&length!==null&&/^\d+$/.test(length)&&Number(length)>maxBytes)throw Error("oversized result");
  for(;;){
   const {done,value}=await reader.read();
   if(done)break;
   bytes+=value.byteLength;
   if(bytes>maxBytes)throw Error("oversized result");
   const part=decoder.decode(value,{stream:true});
   units+=part.length;
   if(units>maxCodeUnits)throw Error("oversized result");
   if(part)parts.push(part);
  }
  const final=decoder.decode();
  if(units+final.length>maxCodeUnits)throw Error("oversized result");
  parts.push(final);
  return JSON.parse(parts.join("")) as unknown;
 }finally{
  try{await reader.cancel().catch(()=>{});}finally{reader.releaseLock();}
 }
}
