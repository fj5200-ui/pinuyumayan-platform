#!/usr/bin/env python3
"""Actual systemd/non-root/PG/FFmpeg lifecycle test; only synthetic private audio.
Uses an owned disposable DB and unit. Does not connect to the product database.
"""
import argparse,datetime,hashlib,json,os,pathlib,pwd,secrets,shutil,subprocess,sys,tempfile,time,wave
parser=argparse.ArgumentParser()
parser.add_argument("--stage",required=True)
parser.add_argument("--dependencies",required=True)
parser.add_argument("--database-image",required=True)
args=parser.parse_args()
repo=pathlib.Path(__file__).resolve().parents[3]
stage=pathlib.Path(args.stage).resolve()
if stage.exists():raise SystemExit("new-stage-required")
if not args.database_image.startswith("sha256:") or len(args.database_image)!=71:raise SystemExit("pinned-database-image-required")
if subprocess.check_output(["git","-C",str(repo),"status","--porcelain"]).strip():raise SystemExit("clean-source-required")
source=subprocess.check_output(["git","-C",str(repo),"rev-parse","HEAD"],text=True).strip()
subprocess.run(["docker","image","inspect",args.database_image],stdout=subprocess.DEVNULL,check=True)
stage.mkdir(mode=0o711)
account="pinuyumayan-media"
try:user=pwd.getpwnam(account)
except KeyError:
 subprocess.run(["useradd","--system","--no-create-home","--home-dir","/nonexistent","--shell","/usr/sbin/nologin",account],check=True)
 user=pwd.getpwnam(account)
if user.pw_uid==0 or user.pw_shell not in ["/usr/sbin/nologin","/sbin/nologin"]:raise SystemExit("dedicated-nologin-user-required")
tag=secrets.token_hex(6)
unit="pinu-media-lifecycle-"+tag
badunit=unit+"-unsafe"
container="pinu-media-lifecycle-"+tag
cid=None;paused=False
credentials=[];units=[]
def stamp():return datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).isoformat()
record={"schema":1,"startedAt":stamp(),"sourceCommit":source,"fixtureOnly":True,"databaseImage":args.database_image,"serviceUser":account,"serviceUid":user.pw_uid,"checks":[]}
def check(name,value,detail=None):
 if not value:raise RuntimeError("check-failed:"+name)
 record["checks"].append({"name":name,"passed":True,**({"detail":detail} if detail is not None else {})})
 print(json.dumps({"check":name,"passed":True}),flush=True)
def run(command,**kw):
 p=subprocess.run(command,capture_output=True,text=True,**kw)
 if p.returncode:raise RuntimeError("command-failed:"+command[0]+":"+str(p.returncode))
 return p.stdout
def wait(fn,seconds=30):
 end=time.monotonic()+seconds
 while time.monotonic()<end:
  try:
   value=fn()
   if value:return value
  except (FileNotFoundError,ValueError,json.JSONDecodeError):pass
  time.sleep(.15)
 raise RuntimeError("condition-timeout")
def sql(text):
 p=subprocess.run(["docker","exec","-i",cid,"psql","-X","-q","-A","-t","-v","ON_ERROR_STOP=1","-U","postgres","-d","pinu_service_fixture"],input=text,capture_output=True,text=True)
 if p.returncode:raise RuntimeError("fixture-sql-failed")
 return p.stdout.strip()
def private_dir(path):
 path.mkdir(mode=0o700);os.chown(path,user.pw_uid,user.pw_gid);return path
def health():
 return json.loads((state/"health.json").read_text())
def dbstatus(job):
 return json.loads(sql("SELECT platform_jobs.transcode_status("+str(job)+");"))
def enqueue(key):
 job={"bucket":"private-media","key":key,"sourcePath":str(audio),"sourceSha256":audio_sha}
 literal=json.dumps(job).replace("'","''")
 return json.loads(sql("SELECT platform_jobs.enqueue_transcode('"+literal+"'::jsonb,5);"))["id"]
def properties(u):
 text=run(["systemctl","show",u,"--property=MainPID,ExecMainStatus,NRestarts,ActiveState,SubState,User,CPUQuotaPerSecUSec,MemoryMax,NoNewPrivileges,ProtectSystem,KillMode"])
 return dict(x.split("=",1) for x in text.splitlines() if "=" in x)
def start_unit(name,config_path,credential_path,unsafe=False):
 command=["systemd-run","--quiet","--unit="+name,
  "--property=User="+account,"--property=Group="+account,
  "--property=WorkingDirectory="+str(code),
  "--property=LoadCredential=database-url:"+str(credential_path),
  "--property=UMask=0077","--property=ProtectSystem=strict","--property=ProtectHome=yes",
  "--property=NoNewPrivileges=yes","--property=PrivateTmp=yes","--property=PrivateDevices=yes",
  "--property=ReadOnlyPaths="+str(incoming),
  "--property=ReadWritePaths="+str(derived)+" "+str(state)+" "+str(badstate),
  "--property=CPUQuota=35%","--property=MemoryMax=512M","--property=TasksMax=64",
  "--property=Nice=15","--property=IOSchedulingClass=idle",
  "--property=KillMode=mixed","--property=TimeoutStopSec=3",
  "--property=Restart=on-failure","--property=RestartPreventExitStatus=78","--property=RestartSec=1",
  "--setenv=PATH="+str(wrappers)+":/usr/local/bin:/usr/bin:/bin",
  "/usr/bin/flock","--nonblock","--no-fork",str((badstate if unsafe else state)/"worker.lock"),
  "/usr/local/bin/node","apps/storage-pipeline/scripts/transcode-service.mjs","run",str(config_path)]
 run(command);units.append(name)
try:
 code=stage/"code";code.mkdir(mode=0o755)
 paths=run(["git","-C",str(repo),"ls-files","apps/storage-pipeline"]).splitlines()
 record["sourceFiles"]={}
 for rel in paths:
  target=code/rel;target.parent.mkdir(mode=0o755,parents=True,exist_ok=True)
  raw=(repo/rel).read_bytes();target.write_bytes(raw);target.chmod(0o644)
  record["sourceFiles"][rel]=hashlib.sha256(raw).hexdigest()
 deps=pathlib.Path(args.dependencies).resolve()
 if not (deps/"pg/package.json").is_file():raise RuntimeError("pg-dependencies-required")
 shutil.copytree(deps,code/"node_modules",symlinks=False)
 record["dependencyFiles"]={}
 for p in (code/"node_modules").rglob("*"):
  if p.is_file():
   p.chmod(0o644);record["dependencyFiles"][str(p.relative_to(code))]=hashlib.sha256(p.read_bytes()).hexdigest()
  elif p.is_dir():p.chmod(0o755)
 incoming=private_dir(stage/"incoming");derived=private_dir(stage/"derived");state=private_dir(stage/"state");badstate=private_dir(stage/"unsafe-state")
 wrappers=stage/"bin";wrappers.mkdir(mode=0o755)
 audio=incoming/"synthetic.wav"
 with wave.open(str(audio),"wb") as f:f.setnchannels(1);f.setsampwidth(2);f.setframerate(48000);f.writeframes(b"\x00\x00"*48000)
 audio.chmod(0o600);os.chown(audio,user.pw_uid,user.pw_gid)
 audio_sha=hashlib.sha256(audio.read_bytes()).hexdigest()
 admin=secrets.token_hex(32);worker=secrets.token_hex(32);producer=secrets.token_hex(32)
 envfile=stage/"postgres.env";envfile.write_text("POSTGRES_PASSWORD="+admin+"\nPOSTGRES_DB=pinu_service_fixture\n");envfile.chmod(0o600);credentials.append(envfile)
 cid=run(["docker","run","-d","--name",container,"--label","pinu.fixture=service-lifecycle","--cpus","0.4","--memory","384m","--pids-limit","128","--env-file",str(envfile),"-p","127.0.0.1::5432",args.database_image]).strip()
 def ready():
  return subprocess.run(["docker","exec",cid,"sh","-c",'PGPASSWORD="$POSTGRES_PASSWORD" psql -h 127.0.0.1 -U postgres -d pinu_service_fixture -Atqc "SELECT 1"'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==0
 wait(ready,90)
 port=run(["docker","port",cid,"5432/tcp"]).strip().split(":")[-1]
 sql("CREATE EXTENSION IF NOT EXISTS postgis; CREATE ROLE pinu_identity_runtime NOLOGIN; CREATE SCHEMA identity; CREATE TABLE identity.accounts(id uuid PRIMARY KEY); CREATE SCHEMA platform_content; CREATE TABLE platform_content.documents(slug text);")
 record["fixtureSchema"]="minimal 030 prerequisites; real migrations 030 and 046, not full product migration validation"
 record["migrations"]=[]
 for rel in ["apps/api/migrations/030-geo-search-jobs.sql","apps/api/migrations/046-private-transcode-queue.sql"]:
  raw=(repo/rel).read_bytes();sql(raw.decode());record["migrations"].append({"path":rel,"sha256":hashlib.sha256(raw).hexdigest()})
 sql("CREATE ROLE fixture_service_worker LOGIN PASSWORD '"+worker+"'; GRANT pinu_media_worker TO fixture_service_worker; CREATE ROLE fixture_service_producer LOGIN PASSWORD '"+producer+"'; GRANT pinu_media_producer TO fixture_service_producer;")
 def credential(name,role,password):
  p=stage/name;p.write_text("postgresql://"+role+":"+password+"@127.0.0.1:"+port+"/pinu_service_fixture\n");p.chmod(0o600);credentials.append(p);return p
 worker_file=credential("worker-url","fixture_service_worker",worker)
 producer_file=credential("producer-url","fixture_service_producer",producer)
 config={"sourceRoot":str(incoming),"outputRoot":str(derived),"stateRoot":str(state),"workerId":"fixture-s3-service","idleDelayMs":1000,"failureDelayMs":1000,"leaseSeconds":30}
 config_path=stage/"config.json";config_path.write_text(json.dumps(config));config_path.chmod(0o644)
 badconfig_path=stage/"unsafe-config.json";badconfig_path.write_text(json.dumps({**config,"stateRoot":str(badstate),"workerId":"fixture-unsafe"}));badconfig_path.chmod(0o644)
 start_unit(unit,config_path,worker_file)
 wait(lambda:health().get("state")=="idle" and health().get("connected"))
 prop=properties(unit)
 check("actual-nonroot-systemd-ready",prop["User"]==account and prop["NoNewPrivileges"]=="yes" and int(prop["MainPID"])>0,prop)
 lock=subprocess.run(["runuser","-u",account,"--","flock","--nonblock",str(state/"worker.lock"),"true"],capture_output=True)
 check("second-consumer-blocked",lock.returncode==1)
 first=enqueue("fixture/first.wav")
 result=wait(lambda:(v if (v:=dbstatus(first))["status"]=="done" else None))
 check("real-pg-ffmpeg-completes-private-delivery",result["attempts"]==1 and result["delivery"]["receipt"]["publishAllowed"] is False)
 pid=properties(unit)["MainPID"];run(["systemctl","restart",unit])
 wait(lambda:health().get("state")=="idle" and properties(unit)["MainPID"]!=pid)
 check("graceful-restart-new-process-preserves-done",dbstatus(first)["status"]=="done")
 # Delay only the first encoder invocation for this owned failure injection.
 marker=state/"slow-encoder-used"
 wrapper=wrappers/"ffmpeg"
 wrapper.write_text("#!/bin/sh\nif [ ! -f '"+str(marker)+"' ]; then\n  touch '"+str(marker)+"'\n  sleep 60\nfi\nexec /usr/bin/ffmpeg \"$@\"\n");wrapper.chmod(0o755)
 second=enqueue("fixture/restart.wav")
 wait(lambda:marker.exists())
 before=dbstatus(second)
 oldpid=properties(unit)["MainPID"]
 run(["systemctl","kill","--signal=SIGKILL","--kill-whom=main",unit])
 wait(lambda:properties(unit).get("MainPID") not in ["0",oldpid],15)
 recovered=wait(lambda:(v if (v:=dbstatus(second))["status"]=="done" else None),55)
 check("sigkill-auto-restart-recovers-expired-lease",before["status"]=="running" and recovered["attempts"]==2 and int(properties(unit)["NRestarts"])>=1)
 # Pausing only this owned database exercises bounded real query failures.
 run(["docker","pause",cid]);paused=True
 wait(lambda:health().get("state")=="backoff" and not health().get("connected"),25)
 check("database-outage-not-reported-ready",health()["connected"] is False)
 run(["docker","unpause",cid]);paused=False
 wait(lambda:health().get("state")=="idle" and health().get("connected"),25)
 check("database-return-reconnects-without-service-restart",properties(unit)["MainPID"]==str(health()["pid"]))
 start_unit(badunit,badconfig_path,producer_file,True)
 wait(lambda:properties(badunit).get("ExecMainStatus")=="78")
 check("producer-credential-refused-before-claim",properties(badunit)["NRestarts"]=="0")
 run(["systemctl","stop",unit])
 wait(lambda:health().get("state")=="stopped")
 check("graceful-stop-leaves-no-claimed-work",sql("SELECT count(*) FROM platform_jobs.queue WHERE status='running';")=="0")
 logs=run(["journalctl","--no-pager","-o","cat","-u",unit,"-u",badunit])
 (stage/"service-journal.log").write_text(logs)
 check("secrets-absent-from-health-and-journal",all(value not in logs+json.dumps(health()) for value in [admin,worker,producer]))
 check("original-source-unchanged",hashlib.sha256(audio.read_bytes()).hexdigest()==audio_sha)
 files=[]
 for p in derived.rglob("*"):
  info=p.lstat()
  if p.is_file():check_name=p.name;files.append({"relative":str(p.relative_to(derived)),"sha256":hashlib.sha256(p.read_bytes()).hexdigest(),"bytes":info.st_size,"mode":oct(info.st_mode&0o777),"uid":info.st_uid})
  if info.st_uid!=user.pw_uid or info.st_mode&0o077:raise RuntimeError("private-artifact-permission-failed")
 record["artifacts"]=files;record["jobs"]=[dbstatus(first),dbstatus(second)];record["health"]=health();record["passed"]=True
except BaseException as error:
 record["passed"]=False;record["error"]=type(error).__name__+":"+str(error)
 raise
finally:
 if cid and paused:subprocess.run(["docker","unpause",cid],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 for name in units:
  log=subprocess.run(["journalctl","--no-pager","-o","cat","-u",name],capture_output=True,text=True)
  (stage/(name+".journal.log")).write_text(log.stdout)
  subprocess.run(["systemctl","stop",name],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
  subprocess.run(["systemctl","reset-failed",name],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 if cid:
  labels=json.loads(subprocess.check_output(["docker","inspect",cid],text=True))[0]["Config"]["Labels"]
  if labels.get("pinu.fixture")!="service-lifecycle":raise RuntimeError("cleanup-ownership-mismatch")
  subprocess.run(["docker","rm","-f","-v",cid],stdout=subprocess.DEVNULL,check=True)
 for path in credentials:
  if path.exists():path.unlink()
 record["finishedAt"]=stamp();record["fixtureRemoved"]=cid is not None;record["secretFilesRemoved"]=all(not p.exists() for p in credentials)
 # All retained runtime artifacts are private. Paths are in this private evidence only.
 (stage/"verification.private.json").write_text(json.dumps(record,ensure_ascii=False,indent=2)+"\n")
 (stage/"verification.private.json").chmod(0o600)
 print(json.dumps({"evidence":str(stage/"verification.private.json"),"passed":record.get("passed",False),"checks":len(record["checks"]),"cleanup":record["secretFilesRemoved"]}),flush=True)
