#!/usr/bin/env python3
"""Create a blue/green API revision using the existing private DB and secret mounts.

This creates one new immutable API container and never changes Caddy, database
schema or account state. Existing containers remain available for rollback.
"""
import argparse,hashlib,json,os,re,subprocess,time
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
def run(args):
 p=subprocess.run(args,capture_output=True)
 if p.returncode:raise RuntimeError('revision command failed: '+args[0])
 return p.stdout
def main():
 ap=argparse.ArgumentParser(description=__doc__)
 ap.add_argument('--release-directory',type=Path,required=True)
 ap.add_argument('--existing-api',required=True)
 ap.add_argument('--private-port',type=int,required=True)
 ap.add_argument('--record',type=Path,required=True)
 args=ap.parse_args();os.umask(0o077)
 manifest=json.loads((args.release_directory/'manifest.json').read_text());source=manifest['sourceCommit']
 assert re.fullmatch('[a-f0-9]{40}',source)
 image=manifest['roles']['api']['imageId'];archive=args.release_directory/'api.tar.gz'
 assert hashlib.file_digest(archive.open('rb'),'sha256').hexdigest()==manifest['roles']['api']['archive']['sha256']
 assert archive.stat().st_size==manifest['roles']['api']['archive']['bytes']
 inspect=json.loads(run(['docker','image','inspect',image]))[0]
 assert inspect['Config']['Labels']['org.opencontainers.image.revision']==source
 assert args.private_port==4283 and not args.record.exists()
 listeners=run(['ss','-ltnH']).decode();assert not re.search(r':4283\s',listeners)
 old=json.loads(run(['docker','inspect',args.existing_api]))[0]
 assert old['Config']['User']=='1000:1000' and old['HostConfig']['ReadonlyRootfs']
 label=old['Config']['Labels']['pinu.persistent'];data=label+'-data'
 assert data in old['NetworkSettings']['Networks']
 name='pinu-rebuild-beta-'+source[:7]+'-api';alias='pinu-beta-read-api-'+source[:7]
 args_create=['docker','create','--pull=never','--name',name,'--restart','unless-stopped','--label','pinu.persistent='+label,'--label','pinu.release-source='+source,'--network',data,'--cap-drop','ALL','--security-opt','no-new-privileges','--read-only','--tmpfs','/tmp:rw,size=128m,noexec,nosuid,nodev','--memory','1g','--cpus','1','--pids-limit','256','--user','1000:1000','--publish','10.77.64.12:'+str(args.private_port)+':4281']
 for mount in old['Mounts']:
  assert mount['Type']=='bind' and not mount['RW'] and mount['Destination'] in ['/run/secrets/status','/run/secrets/identity','/run/secrets/bff','/run/secrets/totp']
  args_create+=['--mount','type=bind,src='+mount['Source']+',dst='+mount['Destination']+',readonly']
 keys={'DB_HOST','DB_PASSWORD_FILE','IDENTITY_DB_PASSWORD_FILE','IDENTITY_BFF_KEY_FILE','IDENTITY_TOTP_KEY_FILE','IDENTITY_VALIDATION_GENERATION','WEB_READINESS_URL','MAIL_PROVIDERS'}
 copied=set()
 for env in old['Config']['Env']:
  key=env.split('=',1)[0]
  if key in keys:args_create+=['-e',env];copied.add(key)
 assert copied==keys
 run(args_create+[image])
 run(['docker','network','connect','--alias',alias,'pinu_next_beta_api_edge',name])
 run(['docker','start',name])
 ready=False
 for _ in range(25):
  probe=subprocess.run(['docker','exec',name,'node','--input-type=module','-e',"const r=await fetch('http://127.0.0.1:4281/healthz');const j=await r.json();process.exit(r.status===200&&j.ready===true?0:1)"],capture_output=True)
  if probe.returncode==0:ready=True;break
  time.sleep(1)
 if not ready:raise RuntimeError('new API revision did not become ready; old API untouched')
 info=json.loads(run(['docker','inspect',name]))[0]
 assert 'IDENTITY_NATIVE_LOGIN_GENERATION' not in {x.split('=',1)[0] for x in info['Config']['Env']}
 probe=subprocess.run(['docker','exec',name,'node','--input-type=module','-e',"const r=await fetch('http://127.0.0.1:4281/api/v1/native/identity/login',{method:'POST',headers:{'content-type':'application/json','x-pinu-generation':'rebuild-20261206-1820'},body:JSON.stringify({identifier:'nobody@example.invalid',password:'not-a-real-password'})});process.exit(r.status===404?0:1)"],capture_output=True)
 assert probe.returncode==0
 result={'sourceCommit':source,'image':image,'container':name,'alias':alias,'privateApiOrigin':'http://10.77.64.12:'+str(args.private_port),'sameDatabase':data,'oldContainerPreserved':old['Name'],'nativeFlagAbsent':True,'nativeLoginStatus':404,'healthz':200,'publicRoutingChanged':False}
 args.record.write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result,indent=2))
if __name__=='__main__':main()
