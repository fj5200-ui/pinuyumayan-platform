import subprocess,pathlib,json,time,hashlib,datetime,fcntl,urllib.request,urllib.error
r=pathlib.Path("/srv/pinuyumayan-runtime/rebuild-20261206-1820/web-beta-20261209-1428")
name="pinu-web-edge-proof-20261209"
image="caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0"
for label,upstream in [("before","web:3100"),("candidate","rebuild-web-beta:3281")]:
 (r/("proof."+label+".Caddyfile")).write_text("{\n admin 127.0.0.1:2019\n auto_https off\n}\n:8080 {\n reverse_proxy "+upstream+"\n}\n")
args=["docker","run","-d","--pull=never","--name",name,"--label","pinu.proof=web-edge-20261209","--network","pinu_next_beta_web_edge","--user","1000:1000","--cap-drop","ALL","--security-opt","no-new-privileges","--read-only","--tmpfs","/tmp:rw,noexec,nosuid,size=16m,uid=1000,gid=1000","--tmpfs","/data:rw,noexec,nosuid,size=16m,uid=1000,gid=1000","--tmpfs","/config:rw,noexec,nosuid,size=16m,uid=1000,gid=1000","--memory","128m","--cpus","0.3","--pids-limit","64"]
for label in ["before","candidate"]:
 args+=["--mount","type=bind,src="+str(r/("proof."+label+".Caddyfile"))+",dst=/input/"+label+",readonly"]
args += [image,"caddy","run","--adapter","caddyfile","--config","/input/before"]
steps=[]
try:
 subprocess.run(args,check=True,capture_output=True)
 for i in range(20):
  probe=subprocess.run(["docker","exec",name,"wget","-qO-","http://127.0.0.1:2019/config/"],capture_output=True)
  if probe.returncode==0:break
  time.sleep(0.25)
 else:raise RuntimeError("private proof Caddy not ready")
 for label in ["before","candidate","before","candidate"]:
  result=subprocess.run(["docker","exec",name,"caddy","reload","--adapter","caddyfile","--config","/input/"+label],capture_output=True,text=True)
  assert result.returncode==0,result.stderr[:600]
  config=json.loads(subprocess.check_output(["docker","exec",name,"wget","-qO-","http://127.0.0.1:2019/config/"]))
  target=config["apps"]["http"]["servers"]["srv0"]["routes"][0]["handle"][0]["upstreams"][0]["dial"]
  assert target==("web:3100" if label=="before" else "rebuild-web-beta:3281"),target
  body=subprocess.check_output(["docker","exec",name,"wget","-qO-","http://127.0.0.1:8080/api/healthz"])
  value=json.loads(body);assert value["ready"] is True and value["generation"]=="rebuild-20261206-1820"
  steps.append({"route":label,"target":target,"health":200,"bodySha256":hashlib.sha256(body).hexdigest()})
 (r/"private-switch-rollback.json").write_text(json.dumps({"passed":True,"steps":steps,"publicPorts":[],"time":datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).isoformat()},indent=2)+"\n")
 print(json.dumps({"passed":True,"steps":steps}))
finally:
 raw=subprocess.run(["docker","inspect",name],capture_output=True,text=True)
 if raw.returncode==0:
  x=json.loads(raw.stdout)[0]
  if x["Config"].get("Labels",{}).get("pinu.proof")=="web-edge-20261209":subprocess.run(["docker","rm","-f",name],stdout=subprocess.DEVNULL,check=True)
