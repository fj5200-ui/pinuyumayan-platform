import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,mkdir,writeFile,chmod,symlink,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {serviceConfig,readPrivateCredential,verifyServiceDirectories,writeHealth,readServiceHealth,safeError} from "../apps/storage-pipeline/src/transcode-service.mjs";
const fixture=async fn=>{
 const root=await mkdtemp(join(tmpdir(),"pinu-service-"));
 try{await fn(root);}finally{await rm(root,{recursive:true,force:true});}
};
test("service rejects overlapping roots, unknown keys and aggressive polling",()=>{
 const base={sourceRoot:"/private/source",outputRoot:"/private/output",stateRoot:"/private/state",workerId:"s3-1"};
 assert.equal(serviceConfig(base).idleDelayMs,5000);
 for(const changed of [{outputRoot:"/private/source/nested"},{sourceRoot:"/private/state"},{databaseUrl:"secret"},{idleDelayMs:1},{leaseSeconds:29},{workerId:"bad\nline"}]){
  assert.throws(()=>serviceConfig({...base,...changed}));
 }
});
test("credential file must belong to worker, stay private and never follow symlinks",()=>fixture(async root=>{
 const file=join(root,"database-url"),link=join(root,"link"),dsn="postgresql://worker:fixture-password@127.0.0.1/fixture";
 await writeFile(file,dsn+"\n",{mode:0o600});
 assert.equal(await readPrivateCredential(file),dsn);
 await chmod(file,0o644);await assert.rejects(readPrivateCredential(file),/private-credential-file-required/);
 await chmod(file,0o440);await assert.rejects(readPrivateCredential(file),/private-credential-file-required/);
 await chmod(file,0o600);await symlink(file,link);await assert.rejects(readPrivateCredential(link));
 await writeFile(file,"postgresql://worker:fixture-\npassword@127.0.0.1/fixture");await assert.rejects(readPrivateCredential(file),/invalid-database-credential/);
 assert.equal(safeError(new Error(dsn)),"worker-operation-failed");
}));
test("service refuses publicly readable and symlinked private roots",()=>fixture(async root=>{
 const config=serviceConfig({sourceRoot:join(root,"source"),outputRoot:join(root,"output"),stateRoot:join(root,"state"),workerId:"s3-1"});
 for(const path of [config.sourceRoot,config.outputRoot,config.stateRoot])await mkdir(path,{mode:0o700});
 await verifyServiceDirectories(config);
 await chmod(config.sourceRoot,0o755);await assert.rejects(verifyServiceDirectories(config),/private-service-directory-required/);
 await chmod(config.sourceRoot,0o700);
 const path=join(root,"alias");await symlink(config.sourceRoot,path);
 await assert.rejects(verifyServiceDirectories({...config,sourceRoot:path}),/private-service-directory-required/);
}));
test("health distinguishes a recent ready process from stale, disconnected and stopped processes",()=>fixture(async root=>{
 const base={schema:1,state:"idle",workerId:"s3-1",connected:true,heartbeatAt:"2026-12-09T06:00:00.000Z"};
 await writeHealth(root,base);
 assert.equal((await readServiceHealth(root,{now:Date.parse(base.heartbeatAt)+10000})).ready,true);
 assert.equal((await readServiceHealth(root,{now:Date.parse(base.heartbeatAt)+21000})).ready,false);
 for(const changed of [{state:"stopped"},{connected:false},{state:"backoff"}]){
  await writeHealth(root,{...base,...changed});
  assert.equal((await readServiceHealth(root,{now:Date.parse(base.heartbeatAt)})).ready,false);
 }
 assert.equal(JSON.parse(await readFile(join(root,"health.json"))).state,"backoff");
}));
