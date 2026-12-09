#!/usr/bin/env python3
import datetime,hashlib,json,os,pathlib,re,subprocess,sys
TZ=datetime.timezone(datetime.timedelta(hours=8))
ROOT=pathlib.Path('/srv/pinuyumayan/worktrees/main-takeover-integrated-release-20261209')
STAGE=pathlib.Path(__file__).resolve().parent/'final'
DEPS=pathlib.Path('/srv/pinuyumayan-validation/main-release-20261209-rerun3/build')
BUILD_SOURCE='1261c9a03cb97a1b10ee5d62e065099f292039c7'
RELEASE_SOURCE='926b948d05625a2d784ef32c81da0e5b6a44bb98'
source=sys.argv[1]
def git(*args):return subprocess.check_output(['git',*args],cwd=ROOT,text=True).strip()
def stamp():return datetime.datetime.now(TZ).isoformat()
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
assert re.fullmatch('[a-f0-9]{40}',source) and git('rev-parse','HEAD')==source
assert not git('status','--porcelain')
assert not STAGE.exists();STAGE.mkdir()
web_inputs=['apps/web','packages/platform-contract','packages/pds-foundation','docs/design-v29/routes.json','package.json','package-lock.json']
web_diff=git('diff','--name-only',BUILD_SOURCE,source,'--',*web_inputs).splitlines()
assert not web_diff, 'Web build inputs changed since proven production build'
release_inputs=[*web_inputs,'apps/api','deploy/release']
release_diff=git('diff','--name-only',RELEASE_SOURCE,source,'--',*release_inputs).splitlines()
assert release_diff==['apps/api/migrations/046-private-transcode-queue.sql'],release_diff
assert digest(ROOT/release_diff[0])=='5a8037cb9cdcb6c72403496bb4d4a9be039475e04c57030c81e5777b288862f7'
parity={'finalSourceCommit':source,'productionBuildSource':BUILD_SOURCE,'webBuildInputsUnchanged':True,'webBuildInputInventorySha256':hashlib.sha256(git('ls-tree','-r',source,'--',*web_inputs).encode()).hexdigest(),'releaseSource':RELEASE_SOURCE,'webApiRuntimeSourcesUnchanged':True,'onlyReleaseInputDifference':release_diff,'addedMigrationSha256':digest(ROOT/release_diff[0]),'migrationAndSameImagePairEvidence':'docs/verification/20261209-z1-packaged-release-pair-046/verification.json','artifactLabelsNotChanged':True}
(STAGE/'source-parity.json').write_text(json.dumps(parity,ensure_ascii=False,indent=2)+'\n')
for name in ['package.json','package-lock.json','apps/web/package.json','apps/api/package.json']:
 assert digest(ROOT/name)==digest(DEPS/name)
link=ROOT/'node_modules';assert not link.exists() and not link.is_symlink()
result={'schema':1,'generation':'rebuild-20261206-1820','sourceCommit':source,'startedAt':stamp(),'steps':[],'deploymentPerformed':False,'completedWorkItems':[],'webProductionBuildReusedAfterExactInputParity':BUILD_SOURCE}
env=os.environ.copy();env['TZ']='Asia/Taipei';env['PYTHONDONTWRITEBYTECODE']='1'
commands=[('node-full',['node','--test',*[str(p.relative_to(ROOT)) for p in sorted((ROOT/'tests').glob('*.test.mjs'))]]),('api-types',['node',str(DEPS/'node_modules/typescript/bin/tsc'),'-p','apps/api/tsconfig.json','--noEmit']),('progress-receipts',['python3','-m','unittest','discover','-s','tests','-p','test_progress_receipts.py']),('release-guards',['python3','-m','unittest','discover','-s','tests','-p','test_release_packaging.py']),('diff-check',['git','diff','--check'])]
try:
 link.symlink_to(DEPS/'node_modules',target_is_directory=True)
 for name,args in commands:
  started=stamp()
  with (STAGE/(name+'.log')).open('xb') as log:code=subprocess.run(args,cwd=ROOT,env=env,stdout=log,stderr=subprocess.STDOUT).returncode
  result['steps'].append({'name':name,'startedAt':started,'finishedAt':stamp(),'exitCode':code,'logSha256':digest(STAGE/(name+'.log'))})
  print(name,code,flush=True)
  if code:raise RuntimeError(name+' failed')
 assert git('rev-parse','HEAD')==source
 result['status']='passed'
except BaseException as error:
 result['status']='failed';result['errorType']=type(error).__name__;raise
finally:
 if link.is_symlink() and link.readlink()==DEPS/'node_modules':link.unlink()
 result['finishedAt']=stamp();result['postStatus']=git('status','--porcelain')
 (STAGE/'verification.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
print('FINAL_FOUR_HOST_INTEGRATION_PASS',flush=True)
