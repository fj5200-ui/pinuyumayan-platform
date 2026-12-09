import pathlib,subprocess,json,time,hashlib,fcntl,os,datetime,urllib.request,urllib.error
r=pathlib.Path("/srv/pinuyumayan-runtime/rebuild-20261206-1820/web-beta-20261209-1428")
config=pathlib.Path("/srv/pinuyumayan-next-20261204/infra/next-beta/Caddyfile.w1")
caddy="pinuyumayan-next-beta-w1-caddy-1"
before=(r/"Caddyfile.before").read_bytes();after=(r/"Caddyfile.candidate").read_bytes()
assert after==before.replace(b"reverse_proxy web:3100",b"reverse_proxy rebuild-web-beta:3281")
assert json.loads((r/"private-switch-rollback.json").read_text())["passed"] is True
def stamp():return datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).isoformat()
def request(url,expected,body=None,headers=None):
 q=urllib.request.Request(url,data=body,headers={"User-Agent":"MAIN-Integration-Verify",**(headers or {})})
 try:
  with urllib.request.urlopen(q,timeout=15) as x:status=x.status;data=x.read(2097152);h=dict(x.headers)
 except urllib.error.HTTPError as e:status=e.code;data=e.read(2097152);h=dict(e.headers)
 assert status==expected,(url,status,expected)
 return {"url":url,"status":status,"sha256":hashlib.sha256(data).hexdigest(),"bytes":len(data),"cache":h.get("Cache-Control")},data
def replace_inplace(data):
 fd=os.open(config,os.O_RDWR|os.O_NOFOLLOW)
 try:
  written=os.pwrite(fd,data,0);assert written==len(data)
  os.ftruncate(fd,len(data));os.fsync(fd)
 finally:os.close(fd)
def live():return json.loads(subprocess.check_output(["docker","exec",caddy,"wget","-qO-","http://127.0.0.1:2019/config/"]))
def reload():
 p=subprocess.run(["docker","exec",caddy,"caddy","reload","--config","/etc/caddy/Caddyfile","--adapter","caddyfile"],capture_output=True,text=True)
 with (r/"reload.log").open("a") as f:f.write(p.stdout+p.stderr)
 assert p.returncode==0,"Caddy reload failed"
checks=[]
with open("/run/lock/pinu-beta-web-deploy.lock","w") as lock:
 fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
 assert config.read_bytes()==before,"Caddy changed since preflight"
 oldlive=live();assert oldlive==json.loads((r/"caddy.live.before.private.json").read_text()),"Live Caddy changed"
 info=json.loads(subprocess.check_output(["docker","inspect","pinu-rebuild-web-beta-20261209"],text=True))[0]
 assert info["Image"]=="sha256:eceb0126eaf268c9f1356f45005c7fc1e5570d03b42f65bac40002e5f0c733f9"
 assert info["Config"]["Labels"]["org.opencontainers.image.revision"]=="a494cfe40d18b8e652999e2bf2973da7f42c91f5"
 assert "STATUS_API_ORIGIN=http://10.77.64.12:4283" in info["Config"]["Env"]
 assert info["HostConfig"]["ReadonlyRootfs"] and info["Config"]["User"]=="node"
 formal=json.loads(subprocess.check_output(["docker","inspect","pinuyumayan-next-production-w1-production-web-1"],text=True))[0]
 formal_before={"Id":formal["Id"],"Image":formal["Image"],"StartedAt":formal["State"]["StartedAt"],"Status":formal["State"]["Status"]}
 for path,code in [("/api/healthz",200),("/api/v1/service-status",200),("/api/identity/me",401),("/api/communication",401),("/api/validation/media/anything",404)]:
  row,data=request("http://127.0.0.1:3281"+path,code);checks.append(row)
 # The real BFF must reach the gated API but cannot authenticate a validation account.
 row,data=request("http://127.0.0.1:3281/api/identity/login",401,b'{"identifier":"reader@validation.invalid","password":"not-a-real-password"}',{"Content-Type":"application/json","Origin":"https://beta.pinuyumayan.tw"})
 assert json.loads(data)["code"]=="INVALID_CREDENTIALS";checks.append(row)
 expected=json.loads(json.dumps(oldlive).replace('"web:3100"','"rebuild-web-beta:3281"'))
 assert expected!=oldlive
 changed=False
 try:
  replace_inplace(after);changed=True
  reload()
  newlive=live();assert newlive==expected,"unexpected Caddy runtime difference"
  for path,code in [("/api/healthz",200),("/",200),("/login",200),("/api/v1/service-status",200),("/api/identity/me",401),("/api/communication",401)]:
   row,data=request("https://beta.pinuyumayan.tw"+path,code);checks.append(row)
  form_after=json.loads(subprocess.check_output(["docker","inspect","pinuyumayan-next-production-w1-production-web-1"],text=True))[0]
  assert form_after["Id"]==formal_before["Id"] and form_after["Image"]==formal_before["Image"] and form_after["State"]["StartedAt"]==formal_before["StartedAt"] and form_after["State"]["Status"]==formal_before["Status"],"formal container changed"
  # Preserve only non-sensitive before/after routing and already-sanitized artifacts.
  result={"passed":True,"completedAt":stamp(),"source":"a494cfe40d18b8e652999e2bf2973da7f42c91f5","webImage":info["Image"],"apiOrigin":"http://10.77.64.12:4283","checks":checks,"caddyBeforeSha256":hashlib.sha256(before).hexdigest(),"caddyAfterSha256":hashlib.sha256(after).hexdigest(),"exactLiveDifference":"single upstream web:3100 to rebuild-web-beta:3281","formalContainerUnchanged":True,"rollback":{"file":str(r/"Caddyfile.before"),"priorContainer":"pinuyumayan-next-beta-w1-web-1","priorRunning":True},"validationRoutesEnabled":False}
  (r/"deployment-receipt.json").write_text(json.dumps(result,indent=2)+"\n")
  print(json.dumps(result))
 except Exception:
  if changed:
   replace_inplace(before);reload()
   (r/"automatic-rollback.json").write_text(json.dumps({"time":stamp(),"originalFileRestored":config.read_bytes()==before,"originalLiveRestored":live()==oldlive})+"\n")
  raise
