#!/usr/bin/env python3
import datetime, hashlib, json, os, pathlib, re, subprocess, sys
TZ=datetime.timezone(datetime.timedelta(hours=8))
ROOT=pathlib.Path('/srv/pinuyumayan/worktrees/main-takeover-integrated-release-20261209')
STAGE=pathlib.Path(__file__).resolve().parent
DEPS=pathlib.Path('/srv/pinuyumayan-validation/main-release-20261209-rerun3/build')
source=sys.argv[1]
def git(*args): return subprocess.check_output(['git',*args],cwd=ROOT,text=True).strip()
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
def stamp(): return datetime.datetime.now(TZ).isoformat()
assert re.fullmatch('[0-9a-f]{40}',source) and git('rev-parse','HEAD')==source
assert not git('status','--porcelain'), 'preserve existing uncommitted work'
for name in ['package.json','package-lock.json','apps/web/package.json','apps/api/package.json']:
 assert sha(ROOT/name)==sha(DEPS/name), name+' dependency inputs changed'
link=ROOT/'node_modules'
assert not link.exists() and not link.is_symlink(), 'dependency location already occupied'
result={'schema':1,'generation':'rebuild-20261206-1820','sourceCommit':source,'sourceTree':git('rev-parse','HEAD^{tree}'),'startedAt':stamp(),'steps':[],'deploymentPerformed':False,'completedWorkItems':[]}
env=os.environ.copy(); env['TZ']='Asia/Taipei'; env['PYTHONDONTWRITEBYTECODE']='1'
commands=[('node-full',['node','--test',*[str(p.relative_to(ROOT)) for p in sorted((ROOT/'tests').glob('*.test.mjs'))]]),('api-types',['node',str(DEPS/'node_modules/typescript/bin/tsc'),'-p','apps/api/tsconfig.json','--noEmit']),('web-build',['npm','run','build:web']),('progress-receipts',['python3','-m','unittest','discover','-s','tests','-p','test_progress_receipts.py']),('release-guards',['python3','-m','unittest','discover','-s','tests','-p','test_release_packaging.py']),('diff-check',['git','diff','--check'])]
try:
 link.symlink_to(DEPS/'node_modules',target_is_directory=True)
 for name,args in commands:
  start=stamp()
  with (STAGE/(name+'.log')).open('xb') as log: code=subprocess.run(args,cwd=ROOT,env=env,stdout=log,stderr=subprocess.STDOUT).returncode
  result['steps'].append({'name':name,'startedAt':start,'finishedAt':stamp(),'exitCode':code,'logSha256':sha(STAGE/(name+'.log'))})
  print(name,code,flush=True)
  if code: raise RuntimeError(name+' failed; preserved log')
 assert git('rev-parse','HEAD')==source
 result['sourceUnchanged']=True
 result['status']='passed'
except BaseException as exc:
 result['status']='failed';result['errorType']=type(exc).__name__
 raise
finally:
 if link.is_symlink() and link.readlink()==DEPS/'node_modules':link.unlink()
 result['finishedAt']=stamp();result['postStatus']=git('status','--porcelain')
 (STAGE/'verification.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
print('INTEGRATED_RELEASE_VALIDATION_PASS',flush=True)
