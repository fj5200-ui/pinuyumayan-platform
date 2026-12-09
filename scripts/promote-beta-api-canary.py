#!/usr/bin/env python3
"""Promote the proven same-source API by changing only its Beta upstream."""
import argparse,datetime,fcntl,hashlib,importlib.util,json,os,subprocess
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location("edge",ROOT/"scripts/publish-beta-public-edge.py")
edge=importlib.util.module_from_spec(spec);spec.loader.exec_module(edge)
def main():
 ap=argparse.ArgumentParser(description=__doc__);ap.add_argument("--stage",type=Path,required=True);args=ap.parse_args()
 stage=args.stage;os.umask(0o077)
 canary=json.loads((stage/"same-source-api-canary.json").read_text())
 assert canary["sourceCommit"]=="a494cfe40d18b8e652999e2bf2973da7f42c91f5"
 assert canary["nativeFlagAbsent"] and canary["nativeLoginStatus"]==404
 assert json.loads((stage/"edge-proof-a494cfe.json").read_text())["passed"]==46
 assert json.loads((stage/"inactive-identity-a494cfe.json").read_text())["passed"]==5
 info=json.loads(edge.run(["docker","inspect",canary["container"]]))[0]
 assert info["Image"]==canary["image"] and info["State"]["Running"]
 assert "IDENTITY_NATIVE_LOGIN_GENERATION" not in {v.split("=",1)[0] for v in info["Config"]["Env"]}
 path=Path("/srv/pinuyumayan-next-beta-infra/Caddyfile.z1")
 prior=path.read_bytes()
 assert edge.sha(prior)==json.loads((stage/"edge-publication.json").read_text())["afterConfigSha256"]
 old_name=b"pinu-beta-read-api:4281";new_name=(canary["alias"]+":4281").encode()
 assert prior.count(old_name)==2 and new_name not in prior
 candidate=prior.replace(old_name,new_name)
 original=edge.adapt(edge.LIVE,prior);adapted=edge.adapt(edge.LIVE,candidate)
 # This comparison deliberately excludes no arbitrary objects: recursively
 # substitute the exact upstream string in the prior JSON and require equality.
 assert json.loads(json.dumps(original).replace(old_name.decode(),new_name.decode()))==adapted
 assert json.loads(edge.run(["docker","exec",edge.LIVE,"wget","-qO-","http://127.0.0.1:2019/config/"]))==original
 (stage/"caddy-before-same-source.private").write_bytes(prior)
 (stage/"caddy-same-source.private").write_bytes(candidate)
 formal_before=edge.public("https://api.pinuyumayan.tw/healthz")
 lock=Path("/run/lock/pinu-beta-api-edge.lock").open("a");fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
 changed=False
 try:
  assert path.read_bytes()==prior
  with path.open("r+b") as f:f.write(candidate);f.truncate();f.flush();os.fsync(f.fileno())
  changed=True;edge.reload(edge.LIVE,candidate)
  assert edge.run(["docker","exec",edge.LIVE,"cat","/etc/caddy/Caddyfile"])==candidate
  assert json.loads(edge.run(["docker","exec",edge.LIVE,"wget","-qO-","http://127.0.0.1:2019/config/"]))==adapted
  checks=[]
  for route,status in [("/",200),("/healthz",200),("/api/v1/config/public",200),("/api/v1/language/public",200),("/api/v1/identity/me",404),("/api/v1/native/member/communication",404),("/api/v1/language/validation",404)]:
   r=edge.public("https://beta-api.pinuyumayan.tw"+route);assert r["status"]==status
   if route in ["/","/healthz"]:assert json.loads(r["body"])["ready"] is True
   checks.append({"path":route,"status":r["status"]})
  formal_after=edge.public("https://api.pinuyumayan.tw/healthz");assert formal_after["status"]==formal_before["status"]
  result={"schema":1,"sourceCommit":edge.run(["git","-C",str(ROOT),"rev-parse","HEAD"]).decode().strip(),"releaseSourceCommit":canary["sourceCommit"],"apiImage":canary["image"],"apiContainer":canary["container"],"privateApiOrigin":canary["privateApiOrigin"],"at":datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).isoformat(),"beforeConfigSha256":edge.sha(prior),"afterConfigSha256":edge.sha(candidate),"onlyTwoUpstreamAddressesChanged":True,"publicReadAllowlistUnchanged":True,"formalApiAndTlsUnchanged":True,"oldApiContainerPreserved":canary["oldContainerPreserved"],"publicChecks":checks,"formalStatusBefore":formal_before["status"],"formalStatusAfter":formal_after["status"],"nativePublicAccess":False}
  (stage/"same-source-publication.json").write_text(json.dumps(result,indent=2)+"\n");print(json.dumps(result,indent=2))
 except Exception:
  if changed:
   with path.open("r+b") as f:f.write(prior);f.truncate();f.flush();os.fsync(f.fileno())
   edge.reload(edge.LIVE,prior)
   (stage/"same-source-automatic-rollback.json").write_text(json.dumps({"at":datetime.datetime.now().isoformat(),"restoredConfigSha256":edge.sha(prior)},indent=2)+"\n")
  raise
 finally:fcntl.flock(lock,fcntl.LOCK_UN);lock.close()
if __name__=="__main__":main()
