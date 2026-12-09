#!/usr/bin/env python3
import datetime,hashlib,json,os,pathlib,re,subprocess,sys
TZ=datetime.timezone(datetime.timedelta(hours=8))
ROOT=pathlib.Path('/srv/pinuyumayan/worktrees/main-takeover-persistent-integration-20261209')
STAGE=pathlib.Path(__file__).resolve().parent/'final'
DEPS=pathlib.Path('/srv/pinuyumayan-validation/main-release-20261209-rerun3/build')
RELEASE=pathlib.Path('/srv/pinuyumayan-validation/native-auth-release-20261209')
RELEASE_SOURCE='a494cfe40d18b8e652999e2bf2973da7f42c91f5'
UPSTREAM='161691e6705528eeb956eedc1436f035a7958af0'
source=sys.argv[1]
def git(*args):return subprocess.check_output(['git',*args],cwd=ROOT,text=True).strip()
def stamp():return datetime.datetime.now(TZ).isoformat()
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
assert re.fullmatch('[a-f0-9]{40}',source) and git('rev-parse','HEAD')==source
assert not git('status','--porcelain')
assert not STAGE.exists();STAGE.mkdir()
manifest=json.loads((RELEASE/'source-inputs.json').read_text())
assert len(manifest)==345
changed=[name for name,h in manifest.items() if not (ROOT/name).is_file() or digest(ROOT/name)!=h]
assert not changed,changed
runtime_paths=['apps/api','apps/web','packages/platform-contract','packages/pds-foundation','package.json','package-lock.json','docs/design-v29']
runtime_diff=git('diff','--name-only',RELEASE_SOURCE,source,'--',*runtime_paths).splitlines()
assert not runtime_diff,runtime_diff
operational_diff=git('diff','--name-only',RELEASE_SOURCE,source,'--','deploy/release').splitlines()
subprocess.run(['git','merge-base','--is-ancestor',UPSTREAM,source],cwd=ROOT,check=True)
adopted={
 'z1':{'source':'e136a8995d966d50e4fac3dc178f152f8c8d8115','paths':['scripts/stage-persistent-beta-api.py','scripts/connect-media-queue-wireguard.py','scripts/stage-beta-api-revision.py','scripts/publish-beta-public-edge.py','scripts/promote-beta-api-canary.py','deploy/release/beta-public-api.caddy','deploy/release/persistent-beta.md','tests/beta-public-edge.mjs','tests/beta-quarantine.mjs']},
 's3':{'source':'714f3bc6e86e102832325b3651e346b712720db1','paths':['apps/storage-pipeline','deploy/media-worker','tests/storage-service.test.mjs']},
 'android':{'source':'6b5814fcd1de28da39829ca0930d95e3a3327fc6','paths':['apps/android']}}
for name,row in adopted.items():
 subprocess.run(['git','merge-base','--is-ancestor',row['source'],source],cwd=ROOT,check=True)
 row['changed']=git('diff','--name-only',row['source'],source,'--',*row['paths']).splitlines()
 assert not row['changed'],row
 row['exactSourcePreserved']=True
parity={'checkedAt':stamp(),'integrationSource':source,'deployedWebApiSource':RELEASE_SOURCE,'releaseInputCount':len(manifest),'releaseInputsMatched':len(manifest),'inventorySha256':digest(RELEASE/'source-inputs.json'),'runtimePathsUnchanged':True,'additionalDeploymentFiles':operational_diff,'buildReusedAfterExactParity':True,'artifactLabelsUnchanged':True,'adoptedUpstreamMain':UPSTREAM,'specialistSources':adopted}
(STAGE/'source-parity.json').write_text(json.dumps(parity,ensure_ascii=False,indent=2)+'\n')
for name in ['package.json','package-lock.json','apps/web/package.json','apps/api/package.json']:
 assert digest(ROOT/name)==digest(DEPS/name)
link=ROOT/'node_modules';assert not link.exists() and not link.is_symlink()
env=os.environ.copy();env['TZ']='Asia/Taipei';env['PYTHONDONTWRITEBYTECODE']='1'
tests=[str(p.relative_to(ROOT)) for p in sorted((ROOT/'tests').glob('*.test.mjs'))]
result={'schema':1,'generation':'rebuild-20261206-1820','sourceCommit':source,'startedAt':stamp(),'steps':[],'completedWorkItems':[],'nodeTestFiles':len(tests),'webBuildReusedFrom':RELEASE_SOURCE,'deploymentReceipts':['docs/verification/20261209-w1-persistent-web/deployment-receipt.json','docs/verification/20261209-z1-persistent-beta/verification.json'],'androidDeviceEvidenceSeparate':True}
commands=[
 ('node-full',['node','--test',*tests]),
 ('api-types',['node',str(DEPS/'node_modules/typescript/bin/tsc'),'-p','apps/api/tsconfig.json','--noEmit']),
 ('progress-receipts',['python3','-m','unittest','discover','-s','tests','-p','test_progress_receipts.py']),
 ('release-guards',['python3','-m','unittest','discover','-s','tests','-p','test_release_packaging.py']),
 ('committed-diff-check',['git','diff','--check',UPSTREAM,source,'--','.',':(exclude)docs/verification/20261209-native-identity-api/typecheck.log',':(exclude)docs/verification/20261209-w1-persistent-web/release-web-build.log'])]
try:
 link.symlink_to(DEPS/'node_modules',target_is_directory=True)
 for name,args in commands:
  started=stamp()
  with (STAGE/(name+'.log')).open('xb') as log:code=subprocess.run(args,cwd=ROOT,env=env,stdout=log,stderr=subprocess.STDOUT).returncode
  result['steps'].append({'name':name,'command':args,'startedAt':started,'finishedAt':stamp(),'exitCode':code,'logSha256':digest(STAGE/(name+'.log'))})
  print(name,code,flush=True)
  if code:raise RuntimeError(name+' failed')
 text=(STAGE/'node-full.log').read_text()
 counts={name:int(re.findall(r'^(?:#|ℹ) '+name+r' (\d+)$',text,re.M)[-1]) for name in ['tests','pass','fail','cancelled','skipped']}
 assert counts['tests']==counts['pass'] and counts['fail']==counts['cancelled']==counts['skipped']==0
 result['node']=counts
 for field,name in [('progressReceiptTests','progress-receipts'),('releaseGuardTests','release-guards')]:
  text=(STAGE/(name+'.log')).read_text()
  n=int(re.findall(r'Ran (\d+) tests?',text)[-1]);assert '\nOK' in text
  result[field]={'passed':n,'total':n}
 assert git('rev-parse','HEAD')==source
 result['status']='passed'
except BaseException as error:
 result['status']='failed';result['errorType']=type(error).__name__;raise
finally:
 if link.is_symlink() and link.readlink()==DEPS/'node_modules':link.unlink()
 result['finishedAt']=stamp();result['postStatus']=git('status','--porcelain')
 (STAGE/'verification.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
print('FINAL_PERSISTENT_INTEGRATION_PASS',flush=True)
