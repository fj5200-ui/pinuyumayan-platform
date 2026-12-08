// 轉檔計畫（eng-30-04）：WAV 一律轉出 AAC 256k 與 Opus 96k 兩支衍生檔，原始 WAV 保留不動。
export function transcodePlan(bucket,key){
 if(typeof bucket!=="string"||bucket.length===0||typeof key!=="string"||!key.toLowerCase().endsWith(".wav"))return{bucket,key,keepOriginal:true,outputs:[]};
 const base=key.slice(0,-4);
 const out=(suffix,ext,br)=>({key:base+"."+ext,codec:suffix,args:["-i",`s3://${bucket}/${key}`,"-c:a",suffix,"-b:a",br,"-y",ext==="opus"?"out.opus":"out.m4a"]});
 return{bucket,key,keepOriginal:true,outputs:[out("aac","m4a","256k"),out("libopus","opus","96k")]};
}
export function ffmpegArgs(plan,srcPath,destPath,codec){
 if(!plan||!plan.keepOriginal)return null;
 return["-i",srcPath,"-c:a",codec,"-y",destPath];
}
