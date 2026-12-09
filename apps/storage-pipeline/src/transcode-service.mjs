import {constants} from "node:fs";
import {open,lstat,realpath,rename,unlink,readFile} from "node:fs/promises";
import {resolve,isAbsolute,join,sep,dirname} from "node:path";
import {randomUUID} from "node:crypto";
import {setTimeout as delay} from "node:timers/promises";
import {runTranscodeQueueOnce,transcodeQueue} from "./transcode-queue.mjs";

const fail=code=>{throw new Error(code);};
const safePath=value=>typeof value==="string"&&isAbsolute(value)&&resolve(value)===value&&!/[\u0000-\u001f\u007f]/.test(value);
export const safeError=error=>typeof error?.message==="string"&&/^[a-z][a-z0-9-]{0,79}$/.test(error.message)?error.message:"worker-operation-failed";

export function serviceConfig(raw){
 const keys=["sourceRoot","outputRoot","stateRoot","workerId","idleDelayMs","failureDelayMs","leaseSeconds"];
 if(!raw||typeof raw!=="object"||Array.isArray(raw)||Object.keys(raw).some(k=>!keys.includes(k)))fail("invalid-service-configuration");
 for(const key of ["sourceRoot","outputRoot","stateRoot"])if(!safePath(raw[key]))fail("invalid-service-directory");
 const roots=[raw.sourceRoot,raw.outputRoot,raw.stateRoot];
 if(roots.some((a,i)=>roots.some((b,j)=>i!==j&&(a===b||a.startsWith(b+sep)))))fail("service-directories-overlap");
 if(typeof raw.workerId!=="string"||!/^[A-Za-z0-9._:-]{1,80}$/.test(raw.workerId))fail("invalid-worker-identity");
 const config={...raw,idleDelayMs:raw.idleDelayMs??5000,failureDelayMs:raw.failureDelayMs??10000,leaseSeconds:raw.leaseSeconds??120};
 for(const [key,min,max]of [["idleDelayMs",1000,60000],["failureDelayMs",1000,300000],["leaseSeconds",30,3600]]){
  if(!Number.isInteger(config[key])||config[key]<min||config[key]>max)fail("invalid-service-interval");
 }
 return Object.freeze(config);
}
export async function verifyServiceDirectories(config){
 for(const key of ["sourceRoot","outputRoot","stateRoot"]){
  const path=config[key],info=await lstat(path);
  if(!info.isDirectory()||info.isSymbolicLink()||info.uid!==process.geteuid()||(info.mode&0o077)!==0||await realpath(path)!==path)fail("private-service-directory-required");
 }
}
async function systemdCredentialMount(path,info){
 const directory=dirname(path);
 if(!/^\/run\/credentials\/[A-Za-z0-9_.@:-]+$/.test(directory)||info.uid!==0||(info.mode&0o337)!==0||info.nlink!==1||await realpath(directory)!==directory)return false;
 const mounts=await readFile("/proc/self/mountinfo","utf8");
 return mounts.split("\n").some(line=>{
  const [mount,filesystem]=line.split(" - "),fields=mount.split(" ");
  return fields[4]===directory&&fields[5]?.split(",").includes("ro")&&["tmpfs","ramfs"].includes(filesystem?.split(" ")[0]);
 });
}
export async function readPrivateCredential(path){
 if(!safePath(path))fail("absolute-credential-path-required");
 const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{
  const info=await file.stat();
  // systemd 255 exposes root-owned 0440 files using a per-service ACL on a
  // read-only credential mount. Ordinary group-readable files remain rejected.
  const privateOwned=info.uid===process.geteuid()&&(info.mode&0o077)===0;
  if(!info.isFile()||info.size<1||info.size>8192||(!privateOwned&&!await systemdCredentialMount(path,info)))fail("private-credential-file-required");
  const bytes=Buffer.alloc(8193),read=await file.read(bytes,0,bytes.length,0);
  if(read.bytesRead!==info.size||read.bytesRead>8192)fail("credential-file-changed");
  const value=bytes.subarray(0,read.bytesRead).toString("utf8").trim();
  let url;try{url=new URL(value);}catch{fail("invalid-database-credential");}
  if(/[\u0000-\u001f\u007f]/.test(value)||!["postgresql:","postgres:"].includes(url.protocol)||!url.hostname||!url.username||!url.password||url.hash)fail("invalid-database-credential");
  return value;
 }finally{await file.close();}
}
export async function verifyWorkerRole(client){
 const result=await client.query(`SELECT
  pg_has_role(current_user,'pinu_media_worker','MEMBER') AS worker,
  pg_has_role(current_user,'pinu_media_producer','MEMBER') AS producer,
  pg_has_role(current_user,'pinu_identity_runtime','MEMBER') AS identity,
  EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)) AS elevated,
  has_table_privilege(current_user,'platform_jobs.queue','SELECT,INSERT,UPDATE,DELETE') AS direct_queue`);
 const row=result.rows[0];
 if(result.rows.length!==1||row.worker!==true||row.producer!==false||row.identity!==false||row.elevated!==false||row.direct_queue!==false)fail("unsafe-worker-database-role");
}
export async function writeHealth(stateRoot,value){
 const target=join(stateRoot,"health.json"),temporary=join(stateRoot,".health-"+randomUUID());
 const file=await open(temporary,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
 try{await file.writeFile(JSON.stringify(value)+"\n");await file.sync();}
 finally{await file.close();}
 try{await rename(temporary,target);}catch(error){await unlink(temporary).catch(()=>{});throw error;}
}
export async function readServiceHealth(stateRoot,{now=Date.now(),maxAgeMs=20000}={}){
 if(!safePath(stateRoot))fail("invalid-service-directory");
 const file=await open(join(stateRoot,"health.json"),constants.O_RDONLY|constants.O_NOFOLLOW);
 let value;
 try{
  const info=await file.stat();
  if(!info.isFile()||info.uid!==process.geteuid()||(info.mode&0o077)!==0||info.size<1||info.size>8192)fail("invalid-worker-health");
  value=JSON.parse(await file.readFile("utf8"));
 }finally{await file.close();}
 const age=now-Date.parse(value.heartbeatAt);
 const alive=value.schema===1&&Number.isFinite(age)&&age>=-1000&&age<=maxAgeMs;
 const ready=alive&&["idle","working"].includes(value.state)&&value.connected===true;
 return {alive,ready,state:value.state,workerId:value.workerId,heartbeatAt:value.heartbeatAt,completed:value.completed??0,failed:value.failed??0};
}
const sleep=async(ms,signal)=>{try{await delay(ms,undefined,{signal});}catch(error){if(error.name!=="AbortError")throw error;}};
function publicResult(result){
 const safe={state:result.state};
 for(const key of ["jobId","attempt","receiptSha256","failureRecorded"])if(result[key]!==undefined)safe[key]=result[key];
 if(result.error)safe.error=safeError({message:result.error});
 return safe;
}
/** One sequential consumer. SQL leases remain authoritative across service restarts.
 * connect() returns a dedicated pg Client; no database URL is logged or persisted.
 */
export async function runTranscodeService({config,connect,signal,report=()=>{}}){
 await verifyServiceDirectories(config);
 const startedAt=new Date().toISOString();
 const state={schema:1,workerId:config.workerId,pid:process.pid,startedAt,heartbeatAt:startedAt,state:"starting",connected:false,completed:0,failed:0};
 let healthPromise=Promise.resolve(),healthBusy=false,healthError,sessionAbort,client;
 const publish=async()=>{
  if(healthBusy)return healthPromise;
  healthBusy=true;
  healthPromise=writeHealth(config.stateRoot,{...state,heartbeatAt:new Date().toISOString()})
   .catch(error=>{healthError=error;sessionAbort?.abort();})
   .finally(()=>{healthBusy=false;});
  await healthPromise;
 };
 await publish();if(healthError)throw healthError;
 const timer=setInterval(()=>{void publish();},5000);
 const stop=()=>sessionAbort?.abort();
 signal?.addEventListener("abort",stop);
 const close=async()=>{
  const previous=client;client=undefined;
  if(previous){
   let deadline;
   const closing=previous.end().catch(()=>{});
   const timedOut=await Promise.race([closing.then(()=>false),new Promise(done=>{deadline=setTimeout(()=>done(true),5000);})]);
   clearTimeout(deadline);
   if(timedOut)previous.connection?.stream?.destroy();
  }
 };
 try{
  while(!signal?.aborted){
   if(healthError)throw healthError;
   sessionAbort=new AbortController();
   if(signal?.aborted)break;
   try{
    state.state="connecting";state.connected=false;await publish();
    client=await connect();
    const activeSession=sessionAbort;
    client.on("error",()=>activeSession.abort());
    await verifyWorkerRole(client);
    state.connected=true;
    report({event:"connected",workerId:config.workerId});
    const queue=transcodeQueue(client);
    while(!signal?.aborted&&!sessionAbort.signal.aborted){
     if(healthError)throw healthError;
     state.state="working";await publish();
     const result=await runTranscodeQueueOnce({...config,queue,signal:sessionAbort.signal});
     if(result.state==="done")state.completed++;
     else if(!["idle","cancelled"].includes(result.state))state.failed++;
     state.lastResult=publicResult(result);
     state.lastPollAt=new Date().toISOString();
     state.state=result.state==="idle"?"idle":"working";
     if(result.state!=="idle")report({event:"job",...publicResult(result)});
     await publish();
     if(signal?.aborted||sessionAbort.signal.aborted)break;
     if(result.state==="idle")await sleep(config.idleDelayMs,sessionAbort.signal);
     else if(result.state!=="done")await sleep(config.failureDelayMs,sessionAbort.signal);
    }
   }catch(error){
    if(safeError(error)==="unsafe-worker-database-role")throw error;
    if(!signal?.aborted)report({event:"connection-failed",error:safeError(error)});
   }finally{
    state.connected=false;await close();
   }
   if(healthError)throw healthError;
   if(!signal?.aborted){
    state.state="backoff";await publish();
    await sleep(config.failureDelayMs,signal);
   }
  }
 }finally{
  clearInterval(timer);signal?.removeEventListener("abort",stop);
  sessionAbort?.abort();await close();await healthPromise;
  state.connected=false;state.state="stopped";await publish();
 }
 return {state:"stopped",completed:state.completed,failed:state.failed};
}
