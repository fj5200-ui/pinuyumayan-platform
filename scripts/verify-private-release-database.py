#!/usr/bin/env python3
"""Pair verified release images with a reconciled private database copy."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

ROOT=Path(__file__).resolve().parents[1]
sys.dont_write_bytecode=True
spec=importlib.util.spec_from_file_location('reconcile',ROOT/'scripts/reconcile-validation-database.py')
mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
MIGRATION_046={
 'sourceCommit':'d4d1e9f3a1763c93d05c6cfc07d96c4522fbed90',
 'path':'apps/api/migrations/046-private-transcode-queue.sql',
 'sha256':'5a8037cb9cdcb6c72403496bb4d4a9be039475e04c57030c81e5777b288862f7',
}

def read_pinned_046():
 payload=subprocess.check_output(['git','-C',str(ROOT),'show',MIGRATION_046['sourceCommit']+':'+MIGRATION_046['path']])
 if mod.digest(payload)!=MIGRATION_046['sha256']:
  raise mod.Failure('reviewed migration 046 SHA-256 mismatch')
 return payload

def account_rights_counts(r,db):
 return r.json_sql(db,"""SELECT jsonb_build_object(
 'accounts',(SELECT count(*) FROM identity.accounts),
 'validationAccounts',(SELECT count(*) FROM identity.accounts WHERE validation_only),
 'grants',(SELECT count(*) FROM identity.grants),
 'rightsRecords',(SELECT count(*) FROM platform_heritage.rights_records),
 'languageEntries',(SELECT count(*) FROM platform_language.entries),
 'publicLanguageEntries',(SELECT count(*) FROM platform_language.public_entries));""")

def identity_queue_privileges(r,db):
 return r.json_sql(db,"""SELECT jsonb_build_object(
 'direct',jsonb_build_object(
  'select',has_table_privilege('pinu_identity_runtime','platform_jobs.queue','SELECT'),
  'insert',has_table_privilege('pinu_identity_runtime','platform_jobs.queue','INSERT'),
  'update',has_table_privilege('pinu_identity_runtime','platform_jobs.queue','UPDATE'),
  'delete',has_table_privilege('pinu_identity_runtime','platform_jobs.queue','DELETE')),
 'sequence',jsonb_build_object(
  'usage',has_sequence_privilege('pinu_identity_runtime','platform_jobs.queue_id_seq','USAGE'),
  'select',has_sequence_privilege('pinu_identity_runtime','platform_jobs.queue_id_seq','SELECT'),
  'update',has_sequence_privilege('pinu_identity_runtime','platform_jobs.queue_id_seq','UPDATE')),
 'legacyRpc',jsonb_build_object(
  'enqueue',has_function_privilege('pinu_identity_runtime','platform_jobs.enqueue(text,jsonb)','EXECUTE'),
  'claim',has_function_privilege('pinu_identity_runtime','platform_jobs.claim(text,text,integer)','EXECUTE'),
  'complete',has_function_privilege('pinu_identity_runtime','platform_jobs.complete(bigint)','EXECUTE'),
  'fail',has_function_privilege('pinu_identity_runtime','platform_jobs.fail(bigint,text)','EXECUTE'),
  'stats',has_function_privilege('pinu_identity_runtime','platform_jobs.stats()','EXECUTE')));""")

def apply_reviewed_046(r,db,payload):
 r.phase='migration-046-preservation-before'
 absent=r.json_sql(db,"""SELECT jsonb_build_object(
 'mediaColumns',(SELECT count(*) FROM pg_attribute WHERE attrelid='platform_jobs.queue'::regclass AND attname IN ('media_identity','lease_token','lease_owner','lease_until','delivery') AND NOT attisdropped),
 'mediaFunctions',(SELECT count(*) FROM pg_proc WHERE pronamespace='platform_jobs'::regnamespace AND proname IN ('enqueue_transcode','claim_transcode','heartbeat_transcode','complete_transcode','fail_transcode','transcode_status')),
 'mediaRoles',(SELECT count(*) FROM pg_roles WHERE rolname IN ('pinu_media_producer','pinu_media_worker')));""")
 if any(absent.values()):
  raise mod.Failure('migration 046 objects already present before applying fixed extension')
 columns=r.original_columns(db);before=r.data_fingerprint(db,columns)
 sequences_before=r.sequence_values(db);counts_before=account_rights_counts(r,db)
 privileges_before=identity_queue_privileges(r,db)
 if not all(privileges_before['direct'].values()) or not all(privileges_before['legacyRpc'].values()):
  raise mod.Failure('reviewed migration 046 original queue ACL precondition differs')
 mod.json_write(r.stage/'migration-046-original-columns.json',columns)
 mod.json_write(r.stage/'migration-046-data-before.json',before)
 mod.json_write(r.stage/'migration-046-sequences-before.json',sequences_before)
 r.phase='apply-pinned-migration-046'
 if mod.digest(payload)!=MIGRATION_046['sha256']:
  raise mod.Failure('reviewed migration 046 input changed')
 r.sql(db,payload.decode(),'apply-pinned-046.log')
 applied_at=mod.stamp();r.phase='migration-046-preservation-after'
 after=r.data_fingerprint(db,columns);sequences_after=r.sequence_values(db,sequences_before)
 counts_after=account_rights_counts(r,db);privileges_after=identity_queue_privileges(r,db)
 mod.json_write(r.stage/'migration-046-data-after.json',after)
 mod.json_write(r.stage/'migration-046-sequences-after.json',sequences_after)
 if before!=after or sequences_before!=sequences_after or counts_before!=counts_after:
  raise mod.Failure('migration 046 changed existing column values, sequences, accounts or rights')
 if any(privileges_after['direct'].values()) or any(privileges_after['sequence'].values()) or privileges_before['legacyRpc']!=privileges_after['legacyRpc']:
  raise mod.Failure('migration 046 queue ACL postcondition differs')
 roles=r.json_sql(db,"""SELECT jsonb_agg(to_jsonb(x)) FROM (
 SELECT rolname name,rolcanlogin login,rolsuper superuser,rolcreatedb create_db,rolcreaterole create_role,rolreplication replication,rolbypassrls bypass_rls,
 has_database_privilege(rolname,'pinu_status','CONNECT') connect,has_schema_privilege(rolname,'platform_jobs','USAGE') schema_usage,
 jsonb_build_object('select',has_table_privilege(rolname,'platform_jobs.queue','SELECT'),'insert',has_table_privilege(rolname,'platform_jobs.queue','INSERT'),
 'update',has_table_privilege(rolname,'platform_jobs.queue','UPDATE'),'delete',has_table_privilege(rolname,'platform_jobs.queue','DELETE')) direct,
 jsonb_build_object('usage',has_sequence_privilege(rolname,'platform_jobs.queue_id_seq','USAGE'),
 'select',has_sequence_privilege(rolname,'platform_jobs.queue_id_seq','SELECT'),'update',has_sequence_privilege(rolname,'platform_jobs.queue_id_seq','UPDATE')) sequence
 FROM pg_roles WHERE rolname IN ('pinu_media_producer','pinu_media_worker') ORDER BY 1) x;""")
 if not roles or len(roles)!=2 or any(x['login'] or x['superuser'] or x['create_db'] or x['create_role'] or x['replication'] or x['bypass_rls'] or not x['connect'] or not x['schema_usage'] or any(x['direct'].values()) or any(x['sequence'].values()) for x in roles):
  raise mod.Failure('migration 046 media role boundary mismatch')
 scoped=r.json_sql(db,"""SELECT jsonb_agg(to_jsonb(x)) FROM (
 SELECT p.proname name,
 has_function_privilege('pinu_identity_runtime',p.oid,'EXECUTE') identity_execute,
 has_function_privilege('pinu_media_producer',p.oid,'EXECUTE') producer_execute,
 has_function_privilege('pinu_media_worker',p.oid,'EXECUTE') worker_execute,
 EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') public_execute
 FROM pg_proc p WHERE p.pronamespace='platform_jobs'::regnamespace AND p.proname IN ('enqueue_transcode','claim_transcode','heartbeat_transcode','complete_transcode','fail_transcode','transcode_status') ORDER BY 1) x;""")
 producers={'enqueue_transcode','transcode_status'};workers={'claim_transcode','heartbeat_transcode','complete_transcode','fail_transcode'}
 if not scoped or len(scoped)!=6 or any(x['identity_execute'] or x['public_execute'] or x['producer_execute']!=(x['name'] in producers) or x['worker_execute']!=(x['name'] in workers) for x in scoped):
  raise mod.Failure('migration 046 scoped function EXECUTE boundary mismatch')
 shape=r.json_sql(db,"""SELECT jsonb_build_object(
 'newColumns',(SELECT count(*) FROM pg_attribute WHERE attrelid='platform_jobs.queue'::regclass AND attname IN ('media_identity','lease_token','lease_owner','lease_until','delivery') AND NOT attisdropped AND NOT attnotnull AND NOT atthasdef),
 'legacyRowsWithManagedValues',(SELECT count(*) FROM platform_jobs.queue WHERE media_identity IS NOT NULL OR lease_token IS NOT NULL OR lease_owner IS NOT NULL OR lease_until IS NOT NULL OR delivery IS NOT NULL),
 'stateConstraints',(SELECT count(*) FROM pg_constraint WHERE conrelid='platform_jobs.queue'::regclass AND conname='media_job_state' AND convalidated),
 'validIndexes',(SELECT count(*) FROM pg_index WHERE indexrelid IN ('platform_jobs.media_job_identity'::regclass,'platform_jobs.media_job_ready'::regclass) AND indisvalid AND indisready));""")
 if shape!={'newColumns':5,'legacyRowsWithManagedValues':0,'stateConstraints':1,'validIndexes':2}:
  raise mod.Failure('migration 046 queue shape or legacy row defaults mismatch')
 result={**MIGRATION_046,'appliedAt':applied_at,'originalTablesPreserved':len(before),'originalRowsPreserved':sum(x['count'] for x in before),
  'originalColumnValuesPreserved':True,'originalSequenceValuesPreserved':len(sequences_before),
  'accountRightsCountsBefore':counts_before,'accountRightsCountsAfter':counts_after,
  'identityQueuePrivilegesBefore':privileges_before,'identityQueuePrivilegesAfter':privileges_after,'mediaRoles':roles,'scopedFunctionExecute':scoped,'queueShape':shape,
  'preservationMeasuredBeforeHttpFixtures':True,'baseLedgerThrough':'045','canonicalSchemaThrough046Claimed':False}
 mod.json_write(r.stage/'applied-migration-046.json',result)
 return result

# Existing Beta edge uses api:4100; the current exact release exposes 4281.
# This probe never joins the live edge network or binds a host port.
EDGE_IMAGE='sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0'

def verify_isolated_edge(r, network, api):
 r.phase='isolated-edge-route'
 config=r.stage/'Edge.Caddyfile'
 config.write_text("""{
 admin off
 auto_https off
 persist_config off
}
:8080 {
 header X-Robots-Tag "noindex, nofollow, noarchive"
 reverse_proxy api:4281
}
:8081 {
 reverse_proxy api:4100
}
:8082 {
 reverse_proxy web:3281
}
""")
 config.chmod(0o444)
 edge=r.tag+'-edge'
 r.containers.append(edge)
 r.run(['docker','run','-d','--pull=never','--name',edge,'--label','pinu.fixture='+r.tag,
  '--network',network,'--network-alias','edge','--user','1000:1000','--cap-drop','ALL',
  '--security-opt','no-new-privileges','--read-only','--memory','256m','--cpus','0.5',
  '--pids-limit','128','--tmpfs','/config:rw,uid=1000,gid=1000,size=16m',
  '--tmpfs','/data:rw,uid=1000,gid=1000,size=16m',
  '--mount',f'type=bind,src={config},dst=/etc/caddy/Caddyfile,readonly',
  '--entrypoint','caddy',EDGE_IMAGE,'run','--config','/etc/caddy/Caddyfile','--adapter','caddyfile'],log='edge-start.log')
 probe="""const assert=(x,m)=>{if(!x)throw Error(m)};
 const checks=[];
 async function check(port,path,wanted,label,headers={},predicate=()=>true){
  const response=await fetch('http://edge:'+port+path,{headers,redirect:'manual',signal:AbortSignal.timeout(12000)});
  const text=await response.text(); let body;try{body=JSON.parse(text)}catch{}
  assert(response.status===wanted,label+' status '+response.status);
  assert(predicate(response,body),label+' contract');checks.push({label,status:response.status});
 }
 await check(8081,'/healthz',502,'legacy upstream port fails');
 await check(8080,'/healthz',200,'correct candidate API port',{},(r,b)=>b?.ready===true&&b?.generation==='rebuild-20261206-1820'&&r.headers.get('x-robots-tag')==='noindex, nofollow, noarchive');
 await check(8080,'/api/v1/config/public',200,'public config through edge');
 await check(8080,'/api/v1/language/public',200,'rights-filtered public language through edge',{},(r,b)=>b?.total===0);
 await check(8080,'/api/v1/language/validation',404,'validation route closed through edge');
 await check(8080,'/api/v1/identity/me',403,'untrusted direct identity denied');
 await check(8080,'/api/v1/native/member/communication?view=settings',401,'anonymous native denied',{'x-pinu-generation':'rebuild-20261206-1820'});
 await check(8082,'/api/healthz',200,'Web health through edge');
 await check(8082,'/api/v1/service-status',200,'Web BFF reaches candidate API',{},(r,b)=>b?.generation==='rebuild-20261206-1820');
 await check(8082,'/api/identity/me',401,'anonymous Web identity denied');
 console.log(JSON.stringify({passed:checks.length,total:10,checks}));"""
 ready=False
 for _ in range(20):
  c=subprocess.run(['docker','exec',api,'node','--input-type=module','-e','const r=await fetch("http://edge:8080/healthz",{signal:AbortSignal.timeout(2000)});process.exit(r.status===200?0:1)'],capture_output=True)
  if c.returncode==0:ready=True;break
  time.sleep(1)
 if not ready:raise mod.Failure('isolated edge readiness failed')
 out=r.run(['docker','exec',api,'node','--input-type=module','-e',probe],log='edge-checks.log',timeout=60)
 result=json.loads(out.decode());assert result['passed']==result['total']==10
 mod.json_write(r.stage/'edge-verification.json',result)
 return result

def main():
 ap=argparse.ArgumentParser(description=__doc__)
 ap.add_argument('--schema-verification',type=Path,required=True)
 ap.add_argument('--release-dir',type=Path,required=True)
 ap.add_argument('--output-parent',type=Path,required=True)
 ap.add_argument('--apply-046',action='store_true',help='after exact through-045 canonical comparison, apply only the fixed reviewed d4d1e9f3 migration 046 and verify data preservation')
 ap.add_argument('--edge-only',action='store_true',help='verify isolated reverse proxy routing on the fixed through-046 pair without replaying the previous 41 HTTP operations')
 args=ap.parse_args();os.umask(0o077)
 if args.edge_only and not args.apply_046:ap.error('--edge-only requires --apply-046')
 migration_046=read_pinned_046() if args.apply_046 else None
 verification=json.loads(args.schema_verification.read_text())
 assert verification['canonicalSchemaMatches'] and verification['targetSchemaThrough']=='045'
 backup=Path(verification['candidatePrivateDump']['path']);expected=verification['candidatePrivateDump']['sha256']
 assert not backup.is_symlink() and mod.digest(backup.read_bytes())==expected
 release=json.loads((args.release_dir/'manifest.json').read_text())
 transfer=json.loads((args.release_dir/'transfer-receipt.json').read_text())
 assert release['sourceCommit']==transfer['sourceCommit']
 for role in ['api','web']:
  arc=args.release_dir/role/'image.tar.gz'
  assert hashlib.file_digest(arc.open('rb'),'sha256').hexdigest()==release['roles'][role]['archive']['sha256']==transfer['verified'][role]['sha256']
  obj=json.loads(subprocess.check_output(['docker','image','inspect',release['roles'][role]['imageId']],text=True))[0]
  assert obj['Id']==release['roles'][role]['imageId'] and obj['Config']['Labels']['org.opencontainers.image.revision']==release['sourceCommit']
 source=subprocess.check_output(['git','-C',str(ROOT),'rev-parse','HEAD'],text=True).strip()
 assert not subprocess.check_output(['git','-C',str(ROOT),'status','--porcelain'],text=True).strip()
 stage=Path(tempfile.mkdtemp(prefix='release-database.',dir=args.output_parent));print('RELEASE_DATABASE_STAGE='+str(stage),flush=True)
 r=mod.Runner(ROOT,stage,backup,expected);network=r.tag+'-network';created_network=False;started=mod.stamp()
 try:
  r.phase='private-copy-restore';db=r.start('database')
  r.sql(db,mod.ROLE_SQL,'roles.log');r.provision_runtime_passwords(db)
  r.run(['docker','exec',db,'pg_restore','-U','pinu_owner','-d','pinu_status','--exit-on-error','/input.dump'],log='restore.log')
  r.sql(db,mod.DATABASE_ACL_SQL,'database-acl.log');r.correct_reviewed_legacy_drift(db)
  r.phase='restored-catalog-comparison'
  catalog=r.catalog(db);catalog_hash=mod.digest(json.dumps(catalog,sort_keys=True,ensure_ascii=False,separators=(',',':')).encode())
  mod.json_write(stage/'restored-catalog.json',catalog)
  canonical=json.loads((args.schema_verification.parent/'canonical-catalog.json').read_text())
  assert mod.digest(json.dumps(canonical,sort_keys=True,ensure_ascii=False,separators=(',',':')).encode())==verification['canonicalSchemaSha256']
  differences={k:{'canonical':canonical[k],'actual':catalog[k]} for k in canonical if canonical[k]!=catalog[k]}
  mod.json_write(stage/'catalog-before-restore-acl-fix.json',differences)
  corrections=[]
  if differences:
   # A restored identity sequence can retain an explicit owner USAGE ACL while
   # losing owner SELECT/UPDATE. Correct only this observed, exact ACL delta.
   name='platform_geo.audit_id_seq'
   expected_acl=[{'kind':'relation','name':name,'grantee':'pinu_owner','grantor':'pinu_owner','grantable':False,'privilege':p} for p in ['SELECT','UPDATE','USAGE']]
   actual_acl=[x for x in catalog['acl'] if x['name']==name and x['kind']=='relation']
   canonical_acl=[x for x in canonical['acl'] if x['name']==name and x['kind']=='relation']
   absent=[x for x in canonical['acl'] if x not in catalog['acl']]
   extra=[x for x in catalog['acl'] if x not in canonical['acl']]
   sequence=[x for x in catalog['relations'] if x['schema']=='platform_geo' and x['name']=='audit_id_seq']
   if set(differences)=={'acl'} and canonical_acl==expected_acl and actual_acl==expected_acl[2:] and absent==expected_acl[:2] and not extra and len(sequence)==1 and sequence[0]['owner']=='pinu_owner' and sequence[0]['kind']=='S':
    r.sql(db,'GRANT SELECT,UPDATE ON SEQUENCE platform_geo.audit_id_seq TO pinu_owner;','restore-sequence-owner-acl.log')
    corrections.append({'object':name,'action':'restore-owner-select-update','before':actual_acl,'after':expected_acl})
    catalog=r.catalog(db);catalog_hash=mod.digest(json.dumps(catalog,sort_keys=True,ensure_ascii=False,separators=(',',':')).encode())
    mod.json_write(stage/'restored-catalog.json',catalog)
    differences={k:{'canonical':canonical[k],'actual':catalog[k]} for k in canonical if canonical[k]!=catalog[k]}
  mod.json_write(stage/'reviewed-restore-corrections.json',corrections)
  mod.json_write(stage/'catalog-differences.json',differences)
  if catalog_hash!=verification['canonicalSchemaSha256']:
   raise mod.Failure('restored catalog mismatch in '+','.join(differences))
  base_runtime=r.runtime_probe(db) if migration_046 is not None else None
  applied_046=apply_reviewed_046(r,db,migration_046) if migration_046 is not None else None
  paired_catalog=r.catalog(db) if applied_046 else catalog
  paired_catalog_hash=mod.digest(json.dumps(paired_catalog,sort_keys=True,ensure_ascii=False,separators=(',',':')).encode())
  mod.json_write(stage/'paired-catalog.json',paired_catalog)
  r.phase='paired-runtime-tcp-boundaries'
  runtime=r.runtime_probe(db)
  for name in ['bff','totp']:
   p=r.secrets/name;p.write_text(mod.secrets.token_hex(32)+'\n');p.chmod(0o600)
  os.chown(r.secrets,1000,1000)
  for p in r.secrets.iterdir():os.chown(p,1000,1000)
  r.phase='internal-runtime-network'
  r.run(['docker','network','create','--internal','--label','pinu.fixture='+r.tag,network],log='network-create.log');created_network=True
  r.run(['docker','network','disconnect','none',db],log='network-remove-none.log')
  r.run(['docker','network','connect','--alias','status-db',network,db])
  common=['--pull=never','--label','pinu.fixture='+r.tag,'--network',network,'--cap-drop','ALL','--security-opt','no-new-privileges','--read-only','--tmpfs','/tmp:rw,size=128m','--memory','1g','--cpus','1','--pids-limit','256','--user','1000:1000']
  web=r.tag+'-web';api=r.tag+'-api'
  r.run(['docker','run','-d','--name',web,*common,'--network-alias','web','--mount',f'type=bind,src={r.secrets}/bff,dst=/run/secrets/bff,readonly','-e','STATUS_API_ORIGIN=http://api:4281','-e','IDENTITY_BFF_KEY_FILE=/run/secrets/bff','-e','IDENTITY_ALLOWED_ORIGINS=http://web:3281',release['roles']['web']['imageId']],log='web-start.log');r.containers.append(web)
  api_args=['docker','run','-d','--name',api,*common,'--network-alias','api']
  for name in ['status','identity','bff','totp']:api_args+=['--mount',f'type=bind,src={r.secrets}/{name},dst=/run/secrets/{name},readonly']
  for value in ['DB_HOST=status-db','DB_PASSWORD_FILE=/run/secrets/status','IDENTITY_DB_PASSWORD_FILE=/run/secrets/identity','IDENTITY_BFF_KEY_FILE=/run/secrets/bff','IDENTITY_TOTP_KEY_FILE=/run/secrets/totp','IDENTITY_VALIDATION_GENERATION='+mod.GENERATION,'WEB_READINESS_URL=http://web:3281/api/healthz','MAIL_PROVIDERS=log']:api_args+=['-e',value]
  r.run(api_args+[release['roles']['api']['imageId']],log='api-start.log');r.containers.append(api)
  r.phase='paired-runtime-readiness';ready=False
  for _ in range(30):
   check=subprocess.run(['docker','exec',api,'node','--input-type=module','-e','const rs=await Promise.all([fetch("http://127.0.0.1:4281/healthz"),fetch("http://web:3281/api/healthz")]);process.exit(rs.every(r=>r.status===200)?0:1)'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
   if check.returncode==0:ready=True;break
   time.sleep(1)
  if not ready:raise mod.Failure('paired runtime readiness failed')
  if args.edge_only:
   result=verify_isolated_edge(r,network,api)
  else:
   r.phase='packaged-http-database-probe'
   probe=r.tag+'-probe'
   r.containers.append(probe)
   probe_args=['docker','run','--rm','--name',probe,*common,'--mount',f'type=bind,src={r.secrets},dst=/run/secrets,readonly','--mount',f'type=bind,src={ROOT}/tests/release-database-http.mjs,dst=/probe/probe.mjs,readonly','--entrypoint','node',release['roles']['api']['imageId'],'/probe/probe.mjs']
   raw=r.run(probe_args,log='http-private.log',timeout=180)
   result_line=next(x for x in raw.decode().splitlines() if x.startswith('RELEASE_DATABASE_HTTP_RESULT '));result=json.loads(result_line.split(' ',1)[1])
   assert result['passed']==result['total'] and result['passed']>30
  assert mod.digest(backup.read_bytes())==expected
  assert subprocess.check_output(['git','-C',str(ROOT),'rev-parse','HEAD'],text=True).strip()==source
  assert not subprocess.check_output(['git','-C',str(ROOT),'status','--porcelain'],text=True).strip()
  if migration_046 is not None and read_pinned_046()!=migration_046:
   raise mod.Failure('reviewed migration 046 source changed during validation')
  record={'schema':2,'generation':mod.GENERATION,'sourceCommit':source,'releaseSourceCommit':release['sourceCommit'],'schemaSourceCommit':verification['sourceCommit'],'startedAt':started,'finishedAt':mod.stamp(),
   'baseCanonicalThrough':'045','baseCanonicalSchemaSha256':catalog_hash,'baseCanonicalMatches':True,'baseRuntimeTcp':base_runtime,'applied046':applied_046,
   'pairedSchemaThrough':'046' if applied_046 else '045','pairedSchemaCatalogSha256':paired_catalog_hash,
   'privateDumpSha256':expected,'images':{k:release['roles'][k]['imageId'] for k in ['api','web']},'runtimeTcp':runtime,'http':result,'edgeOnly':args.edge_only,'networkInternal':True,'publishedPorts':False,'hostSourceCodeMountedIntoApplications':False,'originalInputDumpUnchanged':True,'productionDatabaseModified':False,'publicRoutingModified':False,'completedWorkItems':[]}
  mod.json_write(stage/'verification.json',record);print('RELEASE_DATABASE_PASS '+json.dumps({'checks':result['passed'],'releaseSourceCommit':release['sourceCommit'],'sourceCommit':source}),flush=True)
  return 0
 except Exception as e:
  mod.json_write(stage/'failure.json',{'at':mod.stamp(),'phase':r.phase,'type':type(e).__name__,'reason':str(e) if isinstance(e,mod.Failure) else 'private validation failure; inspect stage'})
  print('RELEASE_DATABASE_FAILED phase='+r.phase,flush=True);return 1
 finally:
  for name in r.containers:
   if name.endswith(('-web','-api')):
    p=stage/(name.rsplit('-',1)[1]+'-runtime.private.log')
    with p.open('wb') as f:subprocess.run(['docker','logs',name],stdout=f,stderr=subprocess.STDOUT)
    info=subprocess.run(['docker','inspect',name,'--format','{{index .Config.Labels "pinu.fixture"}}'],capture_output=True,text=True)
    if info.returncode==0 and info.stdout.strip()==r.tag:subprocess.run(['docker','rm','-f',name],check=True,stdout=subprocess.DEVNULL)
  for name in ['bff','totp']:(r.secrets/name).unlink(missing_ok=True)
  r.cleanup()
  if created_network:
   label=subprocess.check_output(['docker','network','inspect',network,'--format','{{index .Labels "pinu.fixture"}}'],text=True).strip()
   if label!=r.tag:raise mod.Failure('network label changed')
   subprocess.run(['docker','network','rm',network],check=True,stdout=subprocess.DEVNULL)
  mod.json_write(stage/'release-cleanup.json',{'at':mod.stamp(),'networkRemoved':created_network,'containersRemoved':True,'secretsRemoved':True})

if __name__=='__main__':raise SystemExit(main())
