#!/usr/bin/env python3
"""Stage the existing rebuilt API on a persistent rollback-preserving DB copy.

This never writes the source database or changes public routing. The API can
contain validation identities; callers MUST keep them behind the public edge
allowlist. Neither a successful health check nor a copy is production identity
migration. Credentials stay in owner-controlled files, never stdout/argv.
"""
import argparse, hashlib, importlib.util, json, os, re, secrets, subprocess, sys, time
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
sys.dont_write_bytecode=True
def load(name,path):
 spec=importlib.util.spec_from_file_location(name,path)
 value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value);return value
pair=load('pair',ROOT/'scripts/verify-private-release-database.py')
mod=pair.mod

def same_catalog(r,db,verification):
 canonical=json.loads((verification.parent/'canonical-catalog.json').read_text())
 actual=r.catalog(db)
 absent=[x for x in canonical['acl'] if x not in actual['acl']]
 extra=[x for x in actual['acl'] if x not in canonical['acl']]
 differences=[k for k in canonical if canonical[k]!=actual[k]]
 name='platform_geo.audit_id_seq'
 expected=[{'kind':'relation','name':name,'grantee':'pinu_owner','grantor':'pinu_owner','grantable':False,'privilege':p} for p in ['SELECT','UPDATE','USAGE']]
 if differences:
  actual_acl=[x for x in actual['acl'] if x['kind']=='relation' and x['name']==name]
  canonical_acl=[x for x in canonical['acl'] if x['kind']=='relation' and x['name']==name]
  seq=[x for x in actual['relations'] if x['schema']=='platform_geo' and x['name']=='audit_id_seq']
  if differences!=['acl'] or canonical_acl!=expected or actual_acl!=expected[2:] or absent!=expected[:2] or extra or len(seq)!=1 or seq[0]['owner']!='pinu_owner':
   raise mod.Failure('restored catalog differs outside reviewed sequence owner ACL')
  r.sql(db,'GRANT SELECT,UPDATE ON SEQUENCE platform_geo.audit_id_seq TO pinu_owner;','restored-owner-sequence-acl.log')
  actual=r.catalog(db)
 if actual!=canonical:raise mod.Failure('restored full canonical catalog mismatch')
 mod.json_write(r.stage/'restored-catalog.json',actual)
 return mod.digest(json.dumps(actual,sort_keys=True,ensure_ascii=False,separators=(',',':')).encode())

def main():
 ap=argparse.ArgumentParser(description=__doc__)
 ap.add_argument('--schema-verification',type=Path,required=True)
 ap.add_argument('--release-manifest',type=Path,required=True)
 ap.add_argument('--output',type=Path,required=True)
 ap.add_argument('--suffix',required=True)
 ap.add_argument('--existing-api',required=True)
 ap.add_argument('--wireguard-address',required=True)
 ap.add_argument('--private-api-port',type=int,default=4282)
 ap.add_argument('--private-db-port',type=int,default=5433)
 ap.add_argument('--web-readiness-url',required=True)
 ap.add_argument('--edge-network',required=True)
 args=ap.parse_args();os.umask(0o077)
 if not re.fullmatch(r'[a-z0-9-]{8,40}',args.suffix):ap.error('invalid suffix')
 if args.wireguard_address!='10.77.64.12':ap.error('only the observed Z1 WireGuard address is allowed')
 if args.private_api_port!=4282 or args.private_db_port!=5433:ap.error('only reviewed unused private ports allowed')
 if args.web_readiness_url!='http://10.77.64.11:3281/api/healthz':ap.error('readiness must use the existing W1 WireGuard origin')
 if args.edge_network!='pinu_next_beta_api_edge':ap.error('existing beta edge network required')
 if not args.output.is_absolute() or args.output.exists() or args.output.is_relative_to(ROOT):ap.error('new external output required')
 status=subprocess.check_output(['git','-C',str(ROOT),'status','--porcelain'],text=True)
 if status:ap.error('source worktree must be committed and clean')
 source=subprocess.check_output(['git','-C',str(ROOT),'rev-parse','HEAD'],text=True).strip()
 verification=json.loads(args.schema_verification.read_text())
 if not verification['canonicalSchemaMatches'] or verification['targetSchemaThrough']!='045':ap.error('verified through-045 copy required')
 backup=Path(verification['candidatePrivateDump']['path']);expected=verification['candidatePrivateDump']['sha256']
 if backup.is_symlink() or mod.digest(backup.read_bytes())!=expected:ap.error('private candidate dump mismatch')
 release=json.loads(args.release_manifest.read_text());image=release['roles']['api']['imageId']
 image_obj=json.loads(subprocess.check_output(['docker','image','inspect',image]))[0]
 if image_obj['Config']['Labels']['org.opencontainers.image.revision']!=release['sourceCommit']:ap.error('release image provenance mismatch')
 archive=args.release_manifest.parent/'api/image.tar.gz'
 if hashlib.file_digest(archive.open('rb'),'sha256').hexdigest()!=release['roles']['api']['archive']['sha256']:ap.error('release archive mismatch')
 old=json.loads(subprocess.check_output(['docker','inspect',args.existing_api]))[0]
 env=dict(v.split('=',1) for v in old['Config']['Env'] if '=' in v)
 if env.get('IDENTITY_VALIDATION_GENERATION')!=mod.GENERATION:ap.error('existing runtime generation differs')
 inherited={}
 for key,name in [('IDENTITY_BFF_KEY_FILE','bff'),('IDENTITY_TOTP_KEY_FILE','totp')]:
  mounts=[x for x in old['Mounts'] if x['Destination']==env.get(key)]
  if len(mounts)!=1 or mounts[0]['Type']!='bind' or mounts[0]['RW']:ap.error('existing secret must be a readonly bind')
  p=Path(mounts[0]['Source'])
  if p.is_symlink() or not p.is_file():ap.error('secret is not a regular file')
  value=p.read_text().strip()
  if not re.fullmatch(r'[a-f0-9]{64}',value):ap.error('existing secret shape invalid')
  inherited[name]=value
 # Do not start when either reserved host port already exists.
 listeners=subprocess.check_output(['ss','-ltnH'],text=True)
 if any(re.search(r':'+str(port)+r'\s',listeners) for port in [args.private_api_port,args.private_db_port]):ap.error('reserved private port already occupied')
 ip=json.loads(subprocess.check_output(['ip','-j','address','show','dev','pinu0']))
 if not any(x.get('local')==args.wireguard_address for n in ip for x in n.get('addr_info',[])):ap.error('WireGuard address not present')
 args.output.mkdir(parents=True,mode=0o700)
 r=mod.Runner(ROOT,args.output,backup,expected)
 prefix='pinu-rebuild-beta-'+args.suffix
 db=prefix+'-db';api=prefix+'-api';network=prefix+'-data';volume=prefix+'-pgdata'
 # Runner owns disposable resources only. This command owns persistent names
 # separately and preserves volumes/secrets even on failure.
 created=[];started=mod.stamp()
 try:
  for name,value in inherited.items():
   p=r.secrets/name;p.write_text(value+'\n');p.chmod(0o600)
  for x in [r.secrets,*r.secrets.iterdir()]:os.chown(x,1000,1000)
  r.phase='create-labelled-persistent-storage'
  r.run(['docker','network','create','--internal','--label','pinu.persistent='+prefix,network],log='network-create.log');created.append({'kind':'network','name':network})
  r.run(['docker','volume','create','--label','pinu.persistent='+prefix,volume],log='volume-create.log');created.append({'kind':'volume','name':volume})
  r.run(['docker','run','-d','--pull=never','--name',db,'--restart','unless-stopped','--label','pinu.persistent='+prefix,'--network',network,'--network-alias','status-db','--memory','2g','--cpus','1','--pids-limit','256','--publish',args.wireguard_address+':'+str(args.private_db_port)+':5432','--mount','type=volume,src='+volume+',dst=/var/lib/postgresql/data','--mount','type=bind,src='+str(r.secrets)+',dst=/run/secrets,readonly','--mount','type=bind,src='+str(backup)+',dst=/input.dump,readonly','-e','POSTGRES_USER=pinu_owner','-e','POSTGRES_DB=reconcile_bootstrap','-e','POSTGRES_INITDB_ARGS=--auth-local=trust --auth-host=scram-sha-256','-e','POSTGRES_PASSWORD_FILE=/run/secrets/owner','--entrypoint','sh',mod.IMAGE,'-ec','export POSTGRES_PASSWORD="$(cat "$POSTGRES_PASSWORD_FILE")"; unset POSTGRES_PASSWORD_FILE; exec docker-entrypoint.sh postgres'],log='database-start.log')
  created.append({'kind':'container','name':db})
  for _ in range(60):
   p=subprocess.run(['docker','exec',db,'pg_isready','-h','127.0.0.1','-U','pinu_owner','-d','reconcile_bootstrap'],capture_output=True)
   if p.returncode==0:break
   time.sleep(1)
  else:raise mod.Failure('persistent PostgreSQL TCP startup timeout')
  r.run(['docker','exec',db,'psql','-X','-U','pinu_owner','-d','postgres','-v','ON_ERROR_STOP=1','-c','CREATE DATABASE pinu_status TEMPLATE template0'],log='database-create.log')
  r.sql(db,mod.ROLE_SQL,'runtime-roles.log');r.provision_runtime_passwords(db)
  r.run(['docker','exec',db,'pg_restore','-U','pinu_owner','-d','pinu_status','--exit-on-error','/input.dump'],log='persistent-restore.log')
  r.sql(db,mod.DATABASE_ACL_SQL,'database-acl.log');r.correct_reviewed_legacy_drift(db)
  base_hash=same_catalog(r,db,args.schema_verification)
  if base_hash!=verification['canonicalSchemaSha256']:raise mod.Failure('base catalog checksum differs')
  applied=pair.apply_reviewed_046(r,db,pair.read_pinned_046())
  catalog=r.catalog(db);mod.json_write(r.stage/'through-046-catalog.json',catalog)
  # Child logins have only the already-reviewed scoped role. SQL goes via stdin.
  r.phase='provision-scoped-media-logins'
  media={}
  for purpose,parent in [('producer','pinu_media_producer'),('worker','pinu_media_worker')]:
   role='pinu_media_'+purpose+'_beta';password=secrets.token_hex(32)
   r.sql(db,'CREATE ROLE '+mod.identifier(role)+' LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT PASSWORD '+mod.literal(password)+'; GRANT '+mod.identifier(parent)+' TO '+mod.identifier(role)+';','media-'+purpose+'-provision.private.log')
   cfg={'host':args.wireguard_address,'port':args.private_db_port,'database':'pinu_status','user':role,'password':password,'ssl':False,'application_name':'pinuyumayan-media-'+purpose,'connectionTimeoutMillis':5000,'statement_timeout':10000}
   file=r.secrets/('media-'+purpose+'.json');mod.json_write(file,cfg)
   media[purpose]={'role':role,'parent':parent,'credentialFile':str(file)}
  role_probe=r.json_sql(db,"SELECT jsonb_agg(to_jsonb(x)) FROM (SELECT rolname,rolsuper,rolcreatedb,rolcreaterole,rolbypassrls,has_database_privilege(rolname,'pinu_status','CONNECT') AS connect,has_table_privilege(rolname,'platform_jobs.queue','SELECT') AS direct_queue_read,has_table_privilege(rolname,'identity.accounts','SELECT') AS identity_read FROM pg_roles WHERE rolname IN ('pinu_media_producer_beta','pinu_media_worker_beta') ORDER BY rolname) x")
  if len(role_probe)!=2 or any(x['rolsuper'] or x['rolcreatedb'] or x['rolcreaterole'] or x['rolbypassrls'] or not x['connect'] or x['direct_queue_read'] or x['identity_read'] for x in role_probe):raise mod.Failure('media child role boundary mismatch')
  mod.json_write(r.stage/'media-role-boundaries.json',role_probe)
  before_columns=r.original_columns(db);before=r.data_fingerprint(db,before_columns);sequences=r.sequence_values(db)
  mod.json_write(r.stage/'persistence-before.json',{'data':before,'sequences':sequences})
  r.phase='restart-persistent-database'
  r.run(['docker','restart',db],log='database-restart.log')
  for _ in range(30):
   p=subprocess.run(['docker','exec',db,'pg_isready','-h','127.0.0.1','-U','pinu_owner','-d','pinu_status'],capture_output=True)
   if p.returncode==0:break
   time.sleep(1)
  after=r.data_fingerprint(db,before_columns);seqafter=r.sequence_values(db,sequences)
  if before!=after or sequences!=seqafter:raise mod.Failure('persistent restart changed existing data/sequence')
  mod.json_write(r.stage/'persistence-after.json',{'data':after,'sequences':seqafter})
  r.phase='quarantine-validation-identity-on-copy'
  accounts=r.json_sql(db,"SELECT jsonb_build_object('count',count(*),'validation',count(*) FILTER(WHERE validation_only),'active',count(*) FILTER(WHERE active),'ids',jsonb_agg(id ORDER BY id),'sha256',encode(sha256(convert_to(string_agg(to_jsonb(a)::text,'|' ORDER BY id),'UTF8')),'hex')) FROM identity.accounts a")
  if accounts['count']!=5 or accounts['validation']!=5 or accounts['active']!=5:raise mod.Failure('reviewed five validation account precondition differs')
  guarded_columns=json.loads(json.dumps(before_columns))
  for t in guarded_columns:
   if t['schema']=='identity' and t['name']=='accounts':t['columns'].remove('active')
  unchanged_before=r.data_fingerprint(db,guarded_columns)
  expected_ids='ARRAY['+','.join(mod.literal(x)+'::uuid' for x in accounts['ids'])+']'
  quarantine_sql="BEGIN; LOCK TABLE identity.accounts IN SHARE ROW EXCLUSIVE MODE; DO $guard$ DECLARE changed integer; observed text; actual uuid[]; BEGIN SELECT encode(sha256(convert_to(string_agg(to_jsonb(a)::text,'|' ORDER BY id),'UTF8')),'hex'),array_agg(id ORDER BY id) INTO observed,actual FROM identity.accounts a; IF observed<>"+mod.literal(accounts['sha256'])+" OR actual<>"+expected_ids+" OR (SELECT count(*) FROM identity.accounts WHERE active AND validation_only)<>5 THEN RAISE EXCEPTION 'reviewed validation identity changed'; END IF; UPDATE identity.accounts SET active=false WHERE id=ANY("+expected_ids+") AND active AND validation_only; GET DIAGNOSTICS changed=ROW_COUNT; IF changed<>5 THEN RAISE EXCEPTION 'validation quarantine row count differs'; END IF; END $guard$; COMMIT;"
  r.sql(db,quarantine_sql,'quarantine-five-validation-identities.private.log')
  unchanged_after=r.data_fingerprint(db,guarded_columns)
  if unchanged_before!=unchanged_after:raise mod.Failure('quarantine changed columns other than five active flags')
  accounts_after=r.json_sql(db,"SELECT jsonb_build_object('count',count(*),'validation',count(*) FILTER(WHERE validation_only),'active',count(*) FILTER(WHERE active),'ids',jsonb_agg(id ORDER BY id),'sha256',encode(sha256(convert_to(string_agg(to_jsonb(a)::text,'|' ORDER BY id),'UTF8')),'hex')) FROM identity.accounts a")
  if accounts_after['count']!=5 or accounts_after['validation']!=5 or accounts_after['active']!=0 or accounts_after['ids']!=accounts['ids']:raise mod.Failure('validation identity quarantine postcondition differs')
  quarantine={'table':'identity.accounts','field':'active','changedRows':5,'beforeActive':5,'afterActive':0,'beforeFullRowsSha256':accounts['sha256'],'afterFullRowsSha256':accounts_after['sha256'],'exactAccountIdsMatched':True,'allOtherTableColumnsPreserved':True,'existingGrantsAndHistoryPreserved':True,'sourceDatabaseWritten':False}
  mod.json_write(r.stage/'validation-account-quarantine.json',quarantine)
  mod.json_write(r.stage/'quarantine-unchanged-columns-before.json',unchanged_before)
  mod.json_write(r.stage/'quarantine-unchanged-columns-after.json',unchanged_after)
  paired_dump=r.stage/'through-046.private.dump'
  paired_dump.write_bytes(r.run(['docker','exec',db,'pg_dump','-U','pinu_owner','-d','pinu_status','--format=custom'],timeout=120));paired_dump.chmod(0o600)
  r.phase='start-immutable-api'
  cmd=['docker','create','--pull=never','--name',api,'--restart','unless-stopped','--label','pinu.persistent='+prefix,'--network',network,'--cap-drop','ALL','--security-opt','no-new-privileges','--read-only','--tmpfs','/tmp:rw,size=128m,noexec,nosuid,nodev','--memory','1g','--cpus','1','--pids-limit','256','--user','1000:1000','--publish',args.wireguard_address+':'+str(args.private_api_port)+':4281']
  for name in ['status','identity','bff','totp']:cmd+=['--mount','type=bind,src='+str(r.secrets/name)+',dst=/run/secrets/'+name+',readonly']
  for value in ['DB_HOST=status-db','DB_PASSWORD_FILE=/run/secrets/status','IDENTITY_DB_PASSWORD_FILE=/run/secrets/identity','IDENTITY_BFF_KEY_FILE=/run/secrets/bff','IDENTITY_TOTP_KEY_FILE=/run/secrets/totp','IDENTITY_VALIDATION_GENERATION='+mod.GENERATION,'WEB_READINESS_URL='+args.web_readiness_url,'MAIL_PROVIDERS=log']:cmd+=['-e',value]
  r.run(cmd+[image],log='api-create.log');created.append({'kind':'container','name':api})
  r.run(['docker','network','connect','--alias','pinu-beta-read-api',args.edge_network,api],log='api-edge-network.log')
  r.run(['docker','start',api],log='api-start.log')
  ready=False
  probe="const r=await fetch('http://127.0.0.1:4281/healthz',{signal:AbortSignal.timeout(2000)});const j=await r.json();process.exit(r.status===200&&j.ready===true&&j.generation==='rebuild-20261206-1820'?0:1)"
  for _ in range(30):
   p=subprocess.run(['docker','exec',api,'node','--input-type=module','-e',probe],capture_output=True)
   if p.returncode==0:ready=True;break
   time.sleep(1)
  if not ready:raise mod.Failure('persistent API readiness failed')
  result={'schema':1,'generation':mod.GENERATION,'sourceCommit':source,'releaseSourceCommit':release['sourceCommit'],'apiImage':image,'databaseImage':mod.IMAGE,'startedAt':started,'finishedAt':mod.stamp(),'baseCanonicalThrough':'045','baseCanonicalSha256':base_hash,'applied046':applied,'sourceDumpSha256':expected,'through046PrivateDump':{'path':str(paired_dump),'sha256':mod.digest(paired_dump.read_bytes())},'runtime':{'apiContainer':api,'databaseContainer':db,'databaseVolume':volume,'dataNetwork':network,'edgeNetwork':args.edge_network,'edgeAlias':'pinu-beta-read-api','privateApiOrigin':'http://'+args.wireguard_address+':'+str(args.private_api_port),'privateDatabaseAddress':args.wireguard_address+':'+str(args.private_db_port),'secretsDirectory':str(r.secrets)},'mediaRoles':media,'persistentRestart':{'sameOriginalColumnValues':True,'tables':len(before),'rows':sum(x['count'] for x in before),'sequences':len(sequences)},'containsValidationAccounts':True,'validationAccountQuarantine':quarantine,'productionIdentityMapping':False,'sourceDatabaseWritten':False,'publicRoutingChanged':False,'originalServiceContainersPreserved':True,'createdResources':created,'completedWorkItems':[]}
  mod.json_write(r.stage/'persistent-stage.json',result)
  print('PERSISTENT_BETA_STAGE_PASS '+json.dumps({'sourceCommit':source,'api':api,'database':db,'privateApiOrigin':result['runtime']['privateApiOrigin'],'persistentTables':len(before)}),flush=True)
  return 0
 except Exception as error:
  mod.json_write(r.stage/'failure.json',{'at':mod.stamp(),'phase':r.phase,'type':type(error).__name__,'reason':str(error) if isinstance(error,mod.Failure) else 'private stage error; inspect owner-only files','createdResources':created})
  print('PERSISTENT_BETA_STAGE_FAILED phase='+r.phase,flush=True)
  # Stop only this command's labelled containers, preserving all storage and logs.
  for x in reversed(created):
   if x['kind']!='container':continue
   info=subprocess.run(['docker','inspect',x['name'],'--format','{{index .Config.Labels "pinu.persistent"}}'],capture_output=True,text=True)
   if info.returncode==0 and info.stdout.strip()==prefix:subprocess.run(['docker','stop',x['name']],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
  return 1

if __name__=='__main__':raise SystemExit(main())
