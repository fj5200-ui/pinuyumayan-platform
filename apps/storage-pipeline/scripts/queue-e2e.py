#!/usr/bin/env python3
"""Disposable S3 queue integration checks. Never attaches to an existing database."""
import datetime,hashlib,json,os,pathlib,secrets,subprocess,sys,tempfile,time
repo=pathlib.Path(__file__).resolve().parents[3]
stage=pathlib.Path(sys.argv[1]).resolve() if len(sys.argv)==2 else None
if stage is None or not stage.is_dir():raise SystemExit("usage: queue-e2e.py /existing/private/evidence-stage")
deps=stage/"node_modules"
if not (deps/"pg").is_dir():raise SystemExit("stage must contain exact pg dependency installed from platform package version")
link=repo/"node_modules"
if link.exists() or link.is_symlink():raise SystemExit("refusing to replace existing dependency location")
if subprocess.check_output(["git","-C",str(repo),"status","--porcelain"]).strip():raise SystemExit("test a clean committed source tree")
input_paths=subprocess.check_output(["git","-C",str(repo),"ls-files","apps/storage-pipeline","apps/api/migrations/030-geo-search-jobs.sql","apps/api/migrations/046-private-transcode-queue.sql","tests/storage-queue.test.mjs","tests/storage-pipeline.test.mjs","tests/storage-revocation-boundaries.test.mjs","tests/storage-transcode-boundaries.test.mjs"],text=True).splitlines()
input_hashes={path:hashlib.sha256((repo/path).read_bytes()).hexdigest() for path in input_paths}
image=os.environ.get("PINU_QUEUE_POSTGIS_IMAGE","postgis-verify:local")
subprocess.run(["docker","image","inspect",image],stdout=subprocess.DEVNULL,check=True)
fixture=pathlib.Path(tempfile.mkdtemp(prefix="queue-fixture-",dir=stage));fixture.chmod(0o700)
name="pinu-s3-queue-"+secrets.token_hex(5)
cid=None;created_link=False
password=secrets.token_hex(32)
passwords={x:secrets.token_hex(32) for x in ["producer","worker","identity","unknown"]}
envfile=fixture/"postgres.env"
envfile.write_text("POSTGRES_PASSWORD="+password+"\nPOSTGRES_DB=pinu_queue_e2e\n")
envfile.chmod(0o600)
def sql(text):
 result=subprocess.run(["docker","exec","-i",cid,"psql","-X","-q","-v","ON_ERROR_STOP=1","-U","postgres","-d","pinu_queue_e2e"],input=text,text=True,capture_output=True)
 if result.returncode:raise RuntimeError("fixture SQL failed: "+result.stderr[-1800:])
def stamp():return datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).isoformat()
record={"schema":1,"startedAt":stamp(),"sourceCommit":subprocess.check_output(["git","-C",str(repo),"rev-parse","HEAD"],text=True).strip(),"image":image,"fixtureOnly":True,"migrations":[],"sourceFiles":input_hashes,"nodeVersion":subprocess.check_output(["node","--version"],text=True).strip(),"ffmpegVersion":subprocess.check_output(["ffmpeg","-version"],text=True).splitlines()[0],"pgVersion":json.loads((stage/"package.json").read_text())["dependencies"]["pg"]}
try:
 cid=subprocess.check_output(["docker","run","-d","--name",name,"--label","pinu.fixture=transcode-queue","--cpus","0.75","--memory","512m","--pids-limit","128","--env-file",str(envfile),"-p","127.0.0.1::5432",image],text=True).strip()
 for _ in range(100):
  ready=subprocess.run(["docker","exec",cid,"sh","-c",'PGPASSWORD="$POSTGRES_PASSWORD" psql -h 127.0.0.1 -U postgres -d pinu_queue_e2e -Atqc "SELECT 1"'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
  if ready.returncode==0:break
  time.sleep(0.1)
 else:raise RuntimeError("fixture database unavailable")
 port=subprocess.check_output(["docker","port",cid,"5432/tcp"],text=True).strip().split(":")[-1]
 sql("""CREATE EXTENSION IF NOT EXISTS postgis;
CREATE ROLE pinu_identity_runtime NOLOGIN;
CREATE SCHEMA identity;
CREATE TABLE identity.accounts(id uuid PRIMARY KEY);
CREATE SCHEMA platform_content;
CREATE TABLE platform_content.documents(slug text);
""")
 for relative in ["apps/api/migrations/030-geo-search-jobs.sql","apps/api/migrations/046-private-transcode-queue.sql"]:
  raw=(repo/relative).read_bytes();sql(raw.decode())
  record["migrations"].append({"path":relative,"sha256":hashlib.sha256(raw).hexdigest()})
 for role,target in [("producer","pinu_media_producer"),("worker","pinu_media_worker"),("identity","pinu_identity_runtime"),("unknown",None)]:
  # Generated alphanumeric fixture values never leave this process or private config.
  sql("CREATE ROLE fixture_"+role+" LOGIN PASSWORD '"+passwords[role]+"';"+("GRANT "+target+" TO fixture_"+role+";" if target else ""))
 def uri(role,pw):return "postgresql://"+role+":"+pw+"@127.0.0.1:"+port+"/pinu_queue_e2e"
 config={"onlyFixture":True,"admin":uri("postgres",password),**{x:uri("fixture_"+x,pw) for x,pw in passwords.items()}}
 configfile=fixture/"client.json";configfile.write_text(json.dumps(config));configfile.chmod(0o600)
 link.symlink_to(deps);created_link=True
 env={**os.environ,"PINU_QUEUE_FIXTURE_CONFIG":str(configfile)}
 commands=[
  ["node","--test","tests/storage-queue.test.mjs","tests/storage-pipeline.test.mjs","tests/storage-revocation-boundaries.test.mjs","tests/storage-transcode-boundaries.test.mjs","apps/storage-pipeline/tests/storage-pipeline.test.mjs"],
  ["nice","-n","10","ionice","-c3","node","--test","--test-concurrency=1","apps/storage-pipeline/tests/transcode-worker.e2e.mjs","apps/storage-pipeline/tests/transcode-queue.e2e.mjs"]
 ]
 for index,command in enumerate(commands):
  log=fixture/("unit.log" if index==0 else "e2e.log")
  with log.open("w") as output:result=subprocess.run(command,cwd=repo,env=env,stdout=output,stderr=subprocess.STDOUT)
  record["unit" if index==0 else "e2e"]={"exitCode":result.returncode,"log":str(log),"sha256":hashlib.sha256(log.read_bytes()).hexdigest()}
  print(log.read_text(),flush=True)
  if result.returncode:raise RuntimeError("queue verification failed with exit "+str(result.returncode))
 if subprocess.check_output(["git","-C",str(repo),"rev-parse","HEAD"],text=True).strip()!=record["sourceCommit"]:raise RuntimeError("source HEAD changed during test")
 if any(hashlib.sha256((repo/path).read_bytes()).hexdigest()!=digest for path,digest in input_hashes.items()):raise RuntimeError("source inputs changed during test")
 record["sourceInputsUnchanged"]=True
 record["passed"]=True
finally:
 if created_link and link.is_symlink() and link.readlink()==deps:link.unlink()
 if cid:
  labels=json.loads(subprocess.check_output(["docker","inspect",cid],text=True))[0]["Config"]["Labels"]
  if labels.get("pinu.fixture")!="transcode-queue":raise RuntimeError("fixture cleanup ownership mismatch")
  subprocess.run(["docker","rm","-f","-v",cid],stdout=subprocess.DEVNULL,check=True)
 for secret in [envfile,fixture/"client.json"]:
  if secret.exists():secret.unlink()
 record["finishedAt"]=stamp();record["fixtureRemoved"]=cid is not None
 record["secretFilesRemoved"]=not envfile.exists() and not (fixture/"client.json").exists()
 (fixture/"verification.json").write_text(json.dumps(record,ensure_ascii=False,indent=2)+"\n")
 print(json.dumps({"evidence":str(fixture/"verification.json"),"passed":record.get("passed",False),"fixtureRemoved":record["fixtureRemoved"],"secretFilesRemoved":record["secretFilesRemoved"]}),flush=True)
