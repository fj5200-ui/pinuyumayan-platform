// A plan identifies object keys; the worker resolves only verified local snapshots.
import {validBucket,validObjectKey} from "./object-path.mjs";
import {isQuarantined} from "./quarantine.mjs";
export function transcodePlan(bucket,key){
 const result={bucket,key,keepOriginal:true,outputs:[]};
 if(!validBucket(bucket)||!validObjectKey(key)||isQuarantined(key)||!key.toLowerCase().endsWith(".wav"))return result;
 const base=key.slice(0,-4);
 result.outputs=[
  {key:base+".m4a",codec:"aac",bitrate:"256k",contentType:"audio/mp4",format:"ipod"},
  {key:base+".opus",codec:"libopus",bitrate:"96k",contentType:"audio/ogg",format:"opus"}
 ];
 return result;
}
const localPath=p=>typeof p==="string"&&p.length>0&&!/[\u0000-\u001f\u007f]/.test(p)&&!p.startsWith("-")&&!/^[a-z][a-z0-9+.-]*:/i.test(p);
export function ffmpegArgs(plan,srcPath,destPath,codec){
 if(!plan||plan.keepOriginal!==true||!localPath(srcPath)||!localPath(destPath)||srcPath===destPath)return null;
 const expected=transcodePlan(plan.bucket,plan.key);
 const output=expected.outputs.find(o=>o.codec===codec);
 if(!output)return null;
 return ["-nostdin","-hide_banner","-loglevel","error","-protocol_whitelist","file,pipe","-threads","1","-f","wav","-i",srcPath,"-map","0:a:0","-vn","-sn","-dn","-map_metadata","-1","-map_chapters","-1","-c:a",output.codec,"-b:a",output.bitrate,"-threads","1","-f",output.format,"-n",destPath];
}
