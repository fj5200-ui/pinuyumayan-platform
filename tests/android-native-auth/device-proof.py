#!/usr/bin/env python3
"""Operate the existing API-36 emulator against an explicit private TLS API fixture."""
from pathlib import Path
import argparse, subprocess, json, hashlib, datetime, os, fcntl, sys
p=argparse.ArgumentParser()
p.add_argument("--repo",required=True);p.add_argument("--stage",required=True)
p.add_argument("--fixture-file",required=True);p.add_argument("--ca-file",required=True)
p.add_argument("--api-source",required=True)
args=p.parse_args()
repo=Path(args.repo);stage=Path(args.stage);stage.mkdir(mode=0o700,parents=True,exist_ok=False)
adb="/opt/pinuyumayan-emulator/sdk/platform-tools/adb"
package="tw.pinuyumayan.platform.debug"
base=[adb,"-s","emulator-5554"]
locks=[]
for name in ["/run/lock/pinu-main-r23-android.lock","/run/lock/pinu-android-rd-smoke.lock"]:
    f=open(name,"w");fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB);locks.append(f)
def run(cmd,*,data=None,allowed=(0,)):
    result=subprocess.run(cmd,input=data,capture_output=True)
    if result.returncode not in allowed:raise RuntimeError("command failed: "+cmd[0]+" exit "+str(result.returncode))
    return result.stdout
def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
apk=repo/"apps/android/app/build/outputs/apk/debug/app-debug.apk"
source=run(["git","-C",str(repo),"rev-parse","HEAD"]).decode().strip()
if run(["git","-C",str(repo),"status","--porcelain"]).strip():raise RuntimeError("source must be committed")
fixture=Path(args.fixture_file)
if fixture.stat().st_mode & 0o077:raise RuntimeError("fixture must be private")
fixture_data=json.loads(fixture.read_text())
if fixture_data.get("validationOnly") is not True:raise RuntimeError("only explicit validation fixture permitted")
meta={"sourceCommit":source,"apiSourceCommit":args.api_source,"apkSha256":sha(apk),
 "startedAt":datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).isoformat(),
 "device":"emulator-5554","fixture":"private validation account; real API/PG",
 "transport":"debug-only loopback TLS with explicit CA and default hostname verification",
 "phases":[]}
(stage/"provenance.json").write_text(json.dumps(meta,indent=2)+"\n")
try:
    installed=run(base+["shell","pm","path",package],allowed=(0,1)).decode().strip()
    (stage/"installed-before.txt").write_text(installed+"\n")
    if installed:
        previous=run(base+["exec-out","run-as",package,"cat","files/native-auth-fixture.json"])
        if previous!=fixture.read_bytes():raise RuntimeError("existing debug app belongs to another fixture")
    run(base+["install","-r",str(apk)])
    run(base+["shell","am","force-stop",package])
    run(base+["shell","run-as",package,"mkdir","-p","files"])
    for name,data in [("native-auth-fixture.json",fixture.read_bytes()),("native-auth-ca.pem",Path(args.ca_file).read_bytes())]:
        command="run-as "+package+" sh -c 'umask 077; cat > files/"+name+"'"
        run(base+["shell",command],data=data)
    mappings=run(base+["reverse","--list"]).decode()
    if "tcp:28443" in mappings and "tcp:28443 tcp:28443" not in mappings:raise RuntimeError("reverse port already owned")
    run(base+["reverse","tcp:28443","tcp:28443"])
    if installed:
        # Only clean a previous run of this same explicit fixture, never an arbitrary app install.
        previous=run(base+["exec-out","run-as",package,"cat","files/native-auth-fixture.json"])
        if previous!=fixture.read_bytes():raise RuntimeError("existing debug app belongs to another fixture")
        log=run(base+["shell","am","instrument","-w","-r","-e","phase","cleanup",
            package+"/tw.pinuyumayan.app.NativeAuthProofRunner"])
        (stage/"cleanup-before-instrumentation.log").write_bytes(log)
        result=json.loads(run(base+["exec-out","run-as",package,"cat","files/native-auth-cleanup.json"]))
        (stage/"cleanup-before.json").write_text(json.dumps(result,indent=2)+"\n")
        if result["status"]!="PASS":raise RuntimeError("previous owned fixture cleanup failed")
    for phase in ["login","restore","revoke","intent","recover"]:
        run(base+["shell","am","force-stop",package])
        log=run(base+["shell","am","instrument","-w","-r","-e","phase",phase,
            package+"/tw.pinuyumayan.app.NativeAuthProofRunner"])
        (stage/(phase+"-instrumentation.log")).write_bytes(log)
        raw=run(base+["exec-out","run-as",package,"cat","files/native-auth-"+phase+".json"])
        result=json.loads(raw)
        (stage/(phase+".json")).write_bytes(raw+b"\n")
        meta["phases"].append({"phase":phase,"status":result["status"],"checkCount":result["checkCount"],"pid":result["pid"]})
        (stage/"provenance.json").write_text(json.dumps(meta,indent=2)+"\n")
        if result["status"]!="PASS":raise RuntimeError("device phase "+phase+" failed at "+str(result.get("phase")))
    meta["status"]="PASS";meta["checkCount"]=sum(x["checkCount"] for x in meta["phases"])
    if len({x["pid"] for x in meta["phases"]})!=5:raise RuntimeError("process restart was not genuine")
    run(base+["shell","am","force-stop",package])
    run(base+["uninstall",package])
    run(base+["reverse","--remove","tcp:28443"])
    meta["cleanup"]={"debugPackageUninstalled":True,"ownedReverseRemoved":True,"existingEmulatorPreserved":True}
except Exception as error:
    meta["status"]="FAIL";meta["failure"]=str(error)
    meta["cleanup"]={"retainedForDiagnosis":True}
    raise
finally:
    meta["finishedAt"]=datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).isoformat()
    (stage/"provenance.json").write_text(json.dumps(meta,ensure_ascii=False,indent=2)+"\n")
    print(json.dumps({k:v for k,v in meta.items() if k not in ["phases"]},ensure_ascii=False))
