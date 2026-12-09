#!/usr/bin/env python3
"""Full empty-schema queue validation in an owned, isolated Docker network."""
import argparse,datetime,hashlib,json,os,pathlib,re,secrets,shutil,subprocess,tempfile,time
repo=pathlib.Path(__file__).resolve().parents[3]
ap=argparse.ArgumentParser(description=__doc__)
ap.add_argument("--stage",type=pathlib.Path,required=True)
ap.add_argument("--dependencies",type=pathlib.Path,required=True)
ap.add_argument("--database-image",required=True)
ap.add_argument("--tool-image",required=True)
args=ap.parse_args()
for image in [args.database_image,args.tool_image]:
 if not re.fullmatch(r"sha256:[a-f0-9]{64}",image):raise SystemExit("images must be exact cached IDs")
 subprocess.run(["docker","image","inspect",image],stdout=subprocess.DEVNULL,check=True)
if subprocess.check_output(["git","-C",str(repo),"status","--porcelain"]).strip():raise SystemExit("test a clean committed source tree")
stage=args.stage.resolve()
if stage.is_relative_to(repo):raise SystemExit("evidence stage must be outside the source tree")
stage.mkdir(parents=True,exist_ok=True);stage.chmod(0o700)
deps=args.dependencies.resolve()
pg_version=json.loads((deps/"pg/package.json").read_text())["version"]
expected_pg=json.loads((repo/"apps/api/package.json").read_text())["dependencies"]["pg"]
if pg_version!=expected_pg:raise SystemExit("pg dependency version differs from platform")
link=repo/"node_modules"
if link.exists() or link.is_symlink():raise SystemExit("refusing to replace existing dependencies")
node=pathlib.Path(shutil.which("node")).resolve()
paths=subprocess.check_output(["git","-C",str(repo),"ls-files","apps/storage-pipeline","apps/api/migrations",
 "tests/storage-queue.test.mjs","tests/storage-pipeline.test.mjs","tests/storage-revocation-boundaries.test.mjs",
 "tests/storage-transcode-boundaries.test.mjs","tests/geo-search-jobs-database.sql"],text=True).splitlines()
hashes={p:hashlib.sha256((repo/p).read_bytes()).hexdigest() for p in paths}
migration_paths=sorted((repo/"apps/api/migrations").glob("*.sql"))
if [int(p.name[:3]) for p in migration_paths]!=[*range(1,42),45,46]:raise SystemExit("unexpected migration chain; explicitly review before running")
fixture=pathlib.Path(tempfile.mkdtemp(prefix="full-schema-",dir=stage));fixture.chmod(0o700)
secret_dir=fixture/"secrets";secret_dir.mkdir(mode=0o700)
for key in ["owner","status","identity"]:
 (secret_dir/key).write_text(secrets.token_hex(32));(secret_dir/key).chmod(0o600)
name="pinu-full-queue-"+secrets.token_hex(5)
network=name+"-net";db=name+"-db";tool=name+"-tool"
passwords={k:secrets.token_hex(32) for k in ["producer","worker","identity","unknown"]}
network_created=False;db_created=False;link_created=False;tool_created=False
def stamp():return datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).isoformat()
def run(command,**kwargs):return subprocess.run(command,check=True,**kwargs)
def sql(text,database="pinu_status",label="sql"):
 command=["docker","exec","-i","--user","root",db,"sh","-c",
  'export PINU_STATUS_ROLE_PASSWORD="$(cat /run/secrets/status)"; export PINU_IDENTITY_DB_PASSWORD="$(cat /run/secrets/identity)"; exec psql -X -q -At -v ON_ERROR_STOP=1 -U pinu_owner -d "$1"',
  "fixture",database]
 result=subprocess.run(command,input=text,text=True,capture_output=True)
 with (fixture/"migrations.log").open("a") as log:
  log.write(label+"\n");log.write(result.stdout);log.write(result.stderr)
 if result.returncode:raise RuntimeError("full schema SQL failed at "+label+": "+result.stderr[-1600:])
 return result.stdout
def json_sql(text):return json.loads(sql("SELECT "+text+";\n",label="catalog-observation").strip())
def owned_container(container):
 result=subprocess.run(["docker","inspect",container],capture_output=True,text=True)
 if result.returncode:return False
 return json.loads(result.stdout)[0]["Config"]["Labels"].get("pinu.fixture")==name
record={"schema":1,"fullSchema":True,"fixtureOnly":True,"startedAt":stamp(),
 "sourceCommit":subprocess.check_output(["git","-C",str(repo),"rev-parse","HEAD"],text=True).strip(),
 "databaseImageId":args.database_image,"toolImageId":args.tool_image,"nodeVersion":subprocess.check_output([str(node),"--version"],text=True).strip(),
 "nodeBinarySha256":hashlib.sha256(node.read_bytes()).hexdigest(),"pgVersion":pg_version,"sourceFiles":hashes,"migrations":[]}
try:
 run(["docker","network","create","--internal","--label","pinu.fixture="+name,network],stdout=subprocess.DEVNULL);network_created=True
 run(["docker","run","-d","--pull=never","--name",db,"--label","pinu.fixture="+name,"--network",network,"--network-alias","queue-db",
  "--memory","768m","--cpus","1","--pids-limit","256","--tmpfs","/var/lib/postgresql/data:rw,size=512m",
  "--mount","type=bind,src="+str(secret_dir)+",dst=/run/secrets,readonly",
  "-e","POSTGRES_USER=pinu_owner","-e","POSTGRES_DB=pinu_queue_bootstrap","-e","POSTGRES_PASSWORD_FILE=/run/secrets/owner",
  "--entrypoint","sh",args.database_image,"-ec",
  'export POSTGRES_PASSWORD="$(cat "$POSTGRES_PASSWORD_FILE")"; unset POSTGRES_PASSWORD_FILE; exec docker-entrypoint.sh postgres'],
  stdout=subprocess.DEVNULL);db_created=True
 for _ in range(100):
  ready=subprocess.run(["docker","exec",db,"sh","-c",
   'PGPASSWORD="$(cat /run/secrets/owner)" psql -h 127.0.0.1 -U pinu_owner -d pinu_queue_bootstrap -Atqc "SELECT 1"'],
   stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
  if ready.returncode==0:break
  time.sleep(0.2)
 else:raise RuntimeError("full schema database unavailable")
 sql("CREATE DATABASE pinu_status TEMPLATE template0;\n",database="pinu_queue_bootstrap",label="empty-database")
 sql("CREATE EXTENSION IF NOT EXISTS postgis;\n",label="postgis")
 for migration in migration_paths:
  if migration.name.startswith("046"):
   record["before046"]=json_sql("""jsonb_build_object(
    'identityQueueSelect',has_table_privilege('pinu_identity_runtime','platform_jobs.queue','SELECT'),
    'identityQueueInsert',has_table_privilege('pinu_identity_runtime','platform_jobs.queue','INSERT'),
    'publicDatabaseConnect',EXISTS(SELECT 1 FROM pg_database d CROSS JOIN LATERAL aclexplode(d.datacl) a WHERE d.datname=current_database() AND a.grantee=0 AND a.privilege_type='CONNECT'))""")
  sql(migration.read_text(),label="MIGRATION "+migration.name)
  record["migrations"].append({"path":migration.relative_to(repo).as_posix(),"sha256":hashlib.sha256(migration.read_bytes()).hexdigest()})
 record["after046"]=json_sql("""jsonb_build_object(
  'identityQueueSelect',has_table_privilege('pinu_identity_runtime','platform_jobs.queue','SELECT'),
  'identityQueueInsert',has_table_privilege('pinu_identity_runtime','platform_jobs.queue','INSERT'),
  'identityQueueUpdate',has_table_privilege('pinu_identity_runtime','platform_jobs.queue','UPDATE'),
  'identityQueueDelete',has_table_privilege('pinu_identity_runtime','platform_jobs.queue','DELETE'),
  'producerDatabaseConnect',has_database_privilege('pinu_media_producer',current_database(),'CONNECT'),
  'workerDatabaseConnect',has_database_privilege('pinu_media_worker',current_database(),'CONNECT'),
  'schemaCount',(SELECT count(*) FROM pg_namespace WHERE nspname='identity' OR nspname LIKE 'platform_%' OR nspname='monitoring'),
  'tableCount',(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','p') AND (n.nspname='identity' OR n.nspname LIKE 'platform_%' OR n.nspname='monitoring')))""")
 assert record["before046"]["publicDatabaseConnect"] is False
 assert record["before046"]["identityQueueSelect"] is True
 assert record["after046"]["producerDatabaseConnect"] and record["after046"]["workerDatabaseConnect"]
 assert all(record["after046"][k] is False for k in ["identityQueueSelect","identityQueueInsert","identityQueueUpdate","identityQueueDelete"])
 for role,target in [("producer","pinu_media_producer"),("worker","pinu_media_worker"),("identity","pinu_identity_runtime"),("unknown",None)]:
  text="CREATE ROLE fixture_"+role+" LOGIN PASSWORD '"+passwords[role]+"';"
  text+=("GRANT "+target+" TO fixture_"+role+";" if target else "GRANT CONNECT ON DATABASE pinu_status TO fixture_unknown;")
  # These are generated ephemeral credentials; psql is quiet and never echoes SQL.
  sql(text,label="ephemeral-role-"+role)
 old_test=repo/"tests/geo-search-jobs-database.sql"
 sql(old_test.read_text(),label="legacy-030-database-regression")
 migration_text=(fixture/"migrations.log").read_text()
 record["legacy030PassNotices"]=len(re.findall(r"NOTICE:\s+PASS ",migration_text))
 assert record["legacy030PassNotices"]==6
 owner=(secret_dir/"owner").read_text()
 uri=lambda role,pw:"postgresql://"+role+":"+pw+"@queue-db:5432/pinu_status"
 config={"onlyFixture":True,"databaseName":"pinu_status","admin":uri("pinu_owner",owner),
  **{x:uri("fixture_"+x,pw) for x,pw in passwords.items()}}
 configfile=fixture/"client.json";configfile.write_text(json.dumps(config));configfile.chmod(0o600);os.chown(configfile,1000,1000)
 link.symlink_to(deps);link_created=True
 run(["docker","run","-d","--pull=never","--name",tool,"--label","pinu.fixture="+name,"--network",network,
  "--cap-drop","ALL","--security-opt","no-new-privileges","--read-only","--user","1000:1000",
  "--memory","768m","--cpus","1","--pids-limit","128","--tmpfs","/tmp:rw,exec,nosuid,nodev,size=128m",
  "--mount","type=bind,src="+str(repo)+",dst="+str(repo)+",readonly",
  "--mount","type=bind,src="+str(deps)+",dst="+str(deps)+",readonly",
  "--mount","type=bind,src="+str(node)+",dst=/usr/local/bin/node,readonly",
  "--mount","type=bind,src="+str(configfile)+",dst="+str(configfile)+",readonly",
  "-e","PINU_QUEUE_FIXTURE_CONFIG="+str(configfile),"-e","HOME=/tmp","-w",str(repo),
  "--entrypoint","/usr/bin/sleep",args.tool_image,"600"],stdout=subprocess.DEVNULL);tool_created=True
 record["ffmpegVersion"]=subprocess.check_output(["docker","exec",tool,"ffmpeg","-version"],text=True).splitlines()[0]
 commands=[
  ["node","--test","tests/storage-queue.test.mjs","tests/storage-pipeline.test.mjs","tests/storage-revocation-boundaries.test.mjs","tests/storage-transcode-boundaries.test.mjs","apps/storage-pipeline/tests/storage-pipeline.test.mjs"],
  ["nice","-n","10","ionice","-c3","node","--test","--test-concurrency=1","apps/storage-pipeline/tests/transcode-worker.e2e.mjs","apps/storage-pipeline/tests/transcode-queue.e2e.mjs"]]
 for i,command in enumerate(commands):
  name_key="unit" if i==0 else "e2e";log=fixture/(name_key+".log")
  with log.open("w") as output:result=subprocess.run(["docker","exec",tool,*command],stdout=output,stderr=subprocess.STDOUT)
  record[name_key]={"exitCode":result.returncode,"log":str(log),"sha256":hashlib.sha256(log.read_bytes()).hexdigest()}
  print(log.read_text(),flush=True)
  if result.returncode:raise RuntimeError("full schema "+name_key+" verification failed")
 if subprocess.check_output(["git","-C",str(repo),"rev-parse","HEAD"],text=True).strip()!=record["sourceCommit"]:raise RuntimeError("source HEAD changed")
 if any(hashlib.sha256((repo/path).read_bytes()).hexdigest()!=digest for path,digest in hashes.items()):raise RuntimeError("source inputs changed")
 record["sourceInputsUnchanged"]=True;record["passed"]=True
finally:
 cleanup={}
 for container,created in [(tool,tool_created),(db,db_created)]:
  if created and owned_container(container):
   run(["docker","rm","-f","-v",container],stdout=subprocess.DEVNULL);cleanup[container]="removed"
 if network_created:
  info=json.loads(subprocess.check_output(["docker","network","inspect",network],text=True))[0]
  if info["Labels"].get("pinu.fixture")==name:run(["docker","network","rm",network],stdout=subprocess.DEVNULL);cleanup[network]="removed"
 if link_created and link.is_symlink() and link.readlink()==deps:link.unlink()
 for secret in [*(secret_dir.iterdir()),fixture/"client.json"]:
  if secret.is_file():secret.unlink()
 secret_dir.rmdir()
 record["finishedAt"]=stamp();record["cleanup"]=cleanup
 record["secretFilesRemoved"]=not (fixture/"client.json").exists() and not secret_dir.exists()
 record["temporaryDependencyLinkRemoved"]=not link.is_symlink()
 (fixture/"verification.json").write_text(json.dumps(record,ensure_ascii=False,indent=2)+"\n")
 print(json.dumps({"evidence":str(fixture/"verification.json"),"passed":record.get("passed",False),"migrationsApplied":len(record["migrations"]),"secretFilesRemoved":record["secretFilesRemoved"]}),flush=True)
