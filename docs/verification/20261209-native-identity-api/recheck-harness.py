#!/usr/bin/env python3
import pathlib,subprocess,os,json,datetime,time,urllib.request,urllib.error,hashlib
ROOT=pathlib.Path('/srv/pinuyumayan/worktrees/main-takeover-native-auth-20261209')
STAGE=pathlib.Path('/srv/pinuyumayan-validation/native-auth-cleanup-recheck-20261209')
STAGE.mkdir()
def stamp():return datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).isoformat()
source=subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip()
assert source=='97b1764d88cb4570a8b4ff50972501a81db42ff8'
env=os.environ.copy();env['PINU_FIXTURE_OUTPUT_DIR']=str(STAGE);env['PINU_NATIVE_IDENTITY_INTEROP']='1'
log=(STAGE/'run.log').open('xb')
p=subprocess.Popen(['bash','scripts/native-identity-http-isolated.sh'],cwd=ROOT,env=env,stdout=log,stderr=subprocess.STDOUT)
result={'sourceCommit':source,'startedAt':stamp(),'recheckReason':'Earlier running script support edit changed the unread Bash tail; original cleanup trap removed all owned resources. This run verifies the corrected parsed-before-run harness and real interop shutdown.','countsAreRepeatNotAdditional':True}
deadline=time.monotonic()+360;ready=None;status=None
try:
 while time.monotonic()<deadline and p.poll() is None:
  paths=list(STAGE.glob('http.*/handoff/api-container.txt'))
  if len(paths)==1:
   ready=paths[0].parent.parent
   try:
    req=urllib.request.Request('http://127.0.0.1:4285/api/v1/native/identity/me',headers={'x-pinu-generation':'rebuild-20261206-1820'})
    try:r=urllib.request.urlopen(req,timeout=2)
    except urllib.error.HTTPError as e:r=e
    with r: status=r.code;r.read()
    if status==401:
     with (ready/'interop.complete').open('x') as f:f.write('bounded harness closure verification\n');f.flush();os.fsync(f.fileno())
     break
   except (OSError,urllib.error.URLError):pass
  time.sleep(1)
 assert ready is not None and status==401,'interop did not become ready'
 code=p.wait(timeout=30);log.close();assert code==0,code
 assert (ready/'cleanup.txt').read_text().strip()=='fixture_exit=0'
 assert not (ready/'secrets').exists() and not (ready/'handoff/native-fixture.json').exists()
 tag='pinu-native-identity-'+ready.name.split('.')[-1]
 containers=subprocess.check_output(['docker','ps','-a','--filter','label=pinu.fixture='+tag,'--format','{{.Names}}'],text=True).strip()
 networks=subprocess.check_output(['docker','network','ls','--filter','label=pinu.fixture='+tag,'--format','{{.Name}}'],text=True).strip()
 listener=subprocess.check_output(['ss','-ltnH','sport = :4285'],text=True).strip()
 assert not containers and not networks and not listener
 raw=(ready/'http.log').read_text();assert 'NATIVE_IDENTITY_HTTP_PASSED=23' in raw
 result.update(status='passed',exitCode=code,httpChecks=23,realLoopbackStatus=401,containersRemoved=True,networkRemoved=True,secretsRemoved=True,loopbackRemoved=True,httpLogSha256=hashlib.sha256((ready/'http.log').read_bytes()).hexdigest(),fixtureStage=str(ready))
except BaseException as error:
 result.update(status='failed',errorType=type(error).__name__)
 if ready and not (ready/'interop.complete').exists():(ready/'interop.complete').touch()
 if p.poll() is None:
  try:p.wait(timeout=20)
  except subprocess.TimeoutExpired:p.terminate()
 raise
finally:
 if not log.closed:log.close()
 result['finishedAt']=stamp()
 (STAGE/'verification.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
print(json.dumps(result),flush=True)
