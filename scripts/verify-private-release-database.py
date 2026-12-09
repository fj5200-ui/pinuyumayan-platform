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

def main():
 ap=argparse.ArgumentParser(description=__doc__)
 ap.add_argument('--schema-verification',type=Path,required=True)
 ap.add_argument('--release-dir',type=Path,required=True)
 ap.add_argument('--output-parent',type=Path,required=True)
 args=ap.parse_args();os.umask(0o077)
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
  record={'schema':1,'generation':mod.GENERATION,'sourceCommit':source,'releaseSourceCommit':release['sourceCommit'],'schemaSourceCommit':verification['sourceCommit'],'startedAt':started,'finishedAt':mod.stamp(),'schemaThrough':'045','schemaSha256':catalog_hash,'privateDumpSha256':expected,'images':{k:release['roles'][k]['imageId'] for k in ['api','web']},'runtimeTcp':runtime,'http':result,'networkInternal':True,'publishedPorts':False,'hostSourceCodeMountedIntoApplications':False,'originalInputDumpUnchanged':True,'productionDatabaseModified':False,'publicRoutingModified':False,'completedWorkItems':[]}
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
