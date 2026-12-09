#!/usr/bin/env python3
"""Apply only the reviewed Beta public read edge, preserving the formal API site."""
import argparse,datetime,fcntl,hashlib,json,os,subprocess,urllib.request,urllib.error
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
LIVE="pinuyumayan-next-beta-z1-caddy-1"
EXPECTED="6e127d22fd82def9190a9df1d6a1b2627e29c6bb9686f465d9f8b47c69091447"
IMAGE="sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0"
API="pinu-rebuild-beta-20261209t1414-api"
PROOF="pinu-beta-edge-proof-20261209t1414"
def sha(b):return hashlib.sha256(b).hexdigest()
def run(args,data=None):
 p=subprocess.run(args,input=data,capture_output=True)
 if p.returncode:raise RuntimeError("command failed: "+args[0]+", exit "+str(p.returncode))
 return p.stdout
def adapt(container,data):return json.loads(run(["docker","exec","-i",container,"caddy","adapt","--config","/dev/stdin","--adapter","caddyfile"],data))
def reload(container,data):return run(["docker","exec","-i",container,"caddy","reload","--config","/dev/stdin","--adapter","caddyfile"],data)
def proof_status():
 return int(run(["docker","exec",API,"node","--input-type=module","-e","const r=await fetch('http://beta-proof-edge:8080/healthz',{signal:AbortSignal.timeout(4000)});console.log(r.status)"]).decode())
def public(url,method="GET"):
 req=urllib.request.Request(url,method=method,headers={"User-Agent":"MAIN-Integration-Verify","Accept":"application/json"})
 try:
  with urllib.request.urlopen(req,timeout=15) as r:return {"url":url,"method":method,"status":r.status,"body":r.read(65536).decode(),"headers":{k.lower():v for k,v in r.headers.items()}}
 except urllib.error.HTTPError as e:return {"url":url,"method":method,"status":e.code,"body":e.read(65536).decode(),"headers":{k.lower():v for k,v in e.headers.items()}}
def site_routes(obj,host):
 return [route for srv in obj["apps"]["http"]["servers"].values() for route in srv.get("routes",[]) if any(host in match.get("host",[]) for match in route.get("match",[]))]
def main():
 ap=argparse.ArgumentParser(description=__doc__);ap.add_argument("--stage",type=Path,required=True);args=ap.parse_args()
 os.umask(0o077);stage=args.stage
 caddy=Path("/srv/pinuyumayan-next-beta-infra/Caddyfile.z1");old=caddy.read_bytes()
 if sha(old)!=EXPECTED:raise RuntimeError("live edge file changed; re-review required")
 assert json.loads((stage/"edge-proof-01.log").read_text())["passed"]==46
 text=old.decode();start=text.index("beta-api.pinuyumayan.tw {");end=text.index("\napi.pinuyumayan.tw {",start)
 old_beta=text[start:end].strip()
 fragment=(ROOT/"deploy/release/beta-public-api.caddy").read_text()
 new=(text[:start]+fragment.strip()+"\n"+text[end:]).encode()
 old_config=adapt(LIVE,old);new_config=adapt(LIVE,new)
 observed=json.loads(run(["docker","exec",LIVE,"wget","-qO-","http://127.0.0.1:2019/config/"]))
 if observed!=old_config:raise RuntimeError("active Caddy config differs from disk")
 if site_routes(old_config,"api.pinuyumayan.tw")!=site_routes(new_config,"api.pinuyumayan.tw"):raise RuntimeError("formal API route changed")
 if old_config["apps"]["tls"]!=new_config["apps"]["tls"] or old_config.get("admin")!=new_config.get("admin"):raise RuntimeError("TLS or administration changed")
 (stage/"caddy-before.private").write_bytes(old);(stage/"caddy-candidate.private").write_bytes(new)
 (stage/"caddy-adapt-before.json").write_text(json.dumps(old_config,indent=2)+"\n")
 (stage/"caddy-adapt-candidate.json").write_text(json.dumps(new_config,indent=2)+"\n")
 # Full config includes existing origin-certificate paths; validate using the same
 # readonly volume data in an unpublished, isolated container.
 validation=subprocess.run(["docker","run","--rm","--network","none","--read-only","--cap-drop","ALL","--security-opt","no-new-privileges","--volumes-from",LIVE+":ro","--mount","type=bind,src="+str(stage/"caddy-candidate.private")+",dst=/candidate.Caddyfile,readonly",IMAGE,"caddy","validate","--config","/candidate.Caddyfile","--adapter","caddyfile"],capture_output=True)
 (stage/"caddy-full-validation.log").write_bytes(validation.stdout+validation.stderr)
 if validation.returncode:raise RuntimeError("full Caddy candidate validation failed")
 # The owned proof instance has no public ports. Exercise actual graceful reload
 # in both directions before touching the live site.
 proof_file=stage/"edge-proof.Caddyfile"
 proof_new=("{\n admin 127.0.0.1:2019\n}\n"+fragment.replace("beta-api.pinuyumayan.tw {",":8080 {")).encode()
 proof_old=("{\n admin 127.0.0.1:2019\n}\n"+old_beta.replace("beta-api.pinuyumayan.tw {",":8080 {")+"\n").encode()
 proof_file.write_bytes(proof_new);proof_file.chmod(0o644)
 run(["docker","restart",PROOF])
 transitions=[]
 for label,data,expected in [("prior",proof_old,502),("candidate",proof_new,200),("rollback",proof_old,502),("candidate-again",proof_new,200)]:
  reload(PROOF,data);actual=proof_status();transitions.append({"transition":label,"expected":expected,"actual":actual});assert actual==expected
 (stage/"edge-rollback-proof.json").write_text(json.dumps({"transitions":transitions,"publicPorts":False},indent=2)+"\n")
 formal_before=public("https://api.pinuyumayan.tw/healthz")
 beta_before=public("https://beta-api.pinuyumayan.tw/healthz")
 if beta_before["status"]!=502:raise RuntimeError("observed Beta failure changed; re-review before activation")
 lock=Path("/run/lock/pinu-beta-api-edge.lock").open("a")
 fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
 changed=False
 try:
  if caddy.read_bytes()!=old:raise RuntimeError("edge file changed before applying")
  if json.loads(run(["docker","exec",LIVE,"wget","-qO-","http://127.0.0.1:2019/config/"]))!=old_config:raise RuntimeError("active config changed before applying")
  # Retain the inode used by the existing read-only Docker bind mount.
  with caddy.open("r+b") as f:f.write(new);f.truncate();f.flush();os.fsync(f.fileno())
  changed=True;reload(LIVE,new)
  if run(["docker","exec",LIVE,"cat","/etc/caddy/Caddyfile"])!=new:raise RuntimeError("container config and host file differ")
  if json.loads(run(["docker","exec",LIVE,"wget","-qO-","http://127.0.0.1:2019/config/"]))!=new_config:raise RuntimeError("active Caddy readback differs")
  public_checks=[]
  for path,expected,method in [("/",200,"GET"),("/healthz",200,"GET"),("/api/v1/language/public",200,"GET"),("/api/v1/identity/login",404,"POST"),("/api/v1/native/member/communication",404,"GET"),("/api/v1/language/validation",404,"GET"),("/api/v1/config/public",404,"POST")]:
   checked=public("https://beta-api.pinuyumayan.tw"+path,method)
   if checked["status"]!=expected:raise RuntimeError("public Beta verification failed at "+path)
   if path in ["/","/healthz"]:
    value=json.loads(checked["body"]);assert value["ready"] is True and value["generation"]=="rebuild-20261206-1820"
   if path=="/api/v1/language/public":assert json.loads(checked["body"])["total"]==0
   public_checks.append({k:checked[k] for k in ["url","method","status"]})
  formal_after=public("https://api.pinuyumayan.tw/healthz")
  if formal_before["status"]!=formal_after["status"]:raise RuntimeError("formal API probe changed during Beta activation")
  result={"schema":1,"sourceCommit":run(["git","-C",str(ROOT),"rev-parse","HEAD"]).decode().strip(),"at":datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).isoformat(),"beforeConfigSha256":sha(old),"afterConfigSha256":sha(new),"formalApiRouteExactlyPreserved":True,"tlsAndAdminExactlyPreserved":True,"rollbackProof":transitions,"betaBeforeStatus":beta_before["status"],"publicChecks":public_checks,"formalProbeBeforeStatus":formal_before["status"],"formalProbeAfterStatus":formal_after["status"],"backupPath":str(stage/"caddy-before.private"),"liveCaddyContainer":LIVE,"privateApiContainer":API,"publicIdentityEnabled":False,"sourceDatabaseWritten":False}
  (stage/"edge-publication.json").write_text(json.dumps(result,indent=2)+"\n");print(json.dumps(result,indent=2))
 except Exception:
  if changed:
   with caddy.open("r+b") as f:f.write(old);f.truncate();f.flush();os.fsync(f.fileno())
   reload(LIVE,old)
   (stage/"edge-automatic-rollback.json").write_text(json.dumps({"restoredSha256":sha(old),"activeMatches":json.loads(run(["docker","exec",LIVE,"wget","-qO-","http://127.0.0.1:2019/config/"]))==old_config},indent=2)+"\n")
  raise
 finally:
  fcntl.flock(lock,fcntl.LOCK_UN);lock.close()
if __name__=="__main__":main()
