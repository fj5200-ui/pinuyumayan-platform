#!/usr/bin/env python3
"""Connect a staged private queue only to its existing S3 WireGuard peer."""
import argparse,hashlib,json,os,subprocess
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
def run(args,data=None):
 p=subprocess.run(args,input=data,capture_output=True)
 if p.returncode:raise RuntimeError('private media connector command failed: '+args[0])
 return p.stdout
def main():
 ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--stage',type=Path,required=True);args=ap.parse_args()
 os.umask(0o077)
 record=json.loads((args.stage/'persistent-stage.json').read_text());runtime=record['runtime']
 db=runtime['databaseContainer'];name=runtime['dataNetwork'].removesuffix('-data')+'-media'
 inspected=json.loads(run(['docker','inspect',db]))[0];label=inspected['Config']['Labels']['pinu.persistent']
 assert db==label+'-db' and name==label+'-media'
 assert inspected['HostConfig']['PortBindings']=={'5432/tcp':[{'HostIp':'10.77.64.12','HostPort':'5433'}]}
 assert record['validationAccountQuarantine']['afterActive']==0 and record['generation']=='rebuild-20261206-1820'
 assert json.loads(run(['ip','-j','route','get','10.77.64.13']))[0]['dev']=='pinu0'
 path=run(['docker','exec',db,'psql','-X','-qAt','-U','pinu_owner','-d','pinu_status','-c','SHOW hba_file']).decode().strip()
 assert path=='/var/lib/postgresql/data/pg_hba.conf'
 original=run(['docker','exec',db,'cat',path]);before=args.stage/'media-pg-hba.before'
 assert not before.exists();before.write_bytes(original);before.chmod(0o600)
 # The only remote queue credential holder is S3. Other roles, including the
 # bootstrap owner and identity runtimes, are denied from all WireGuard peers.
 prefix=('host pinu_status pinu_media_producer_beta,pinu_media_worker_beta 10.77.64.13/32 scram-sha-256\n'
 'host all pinu_media_producer_beta,pinu_media_worker_beta 0.0.0.0/0 reject\n'
 'host all pinu_media_producer_beta,pinu_media_worker_beta ::0/0 reject\n'
 'host all all 10.77.64.0/24 reject\n')
 candidate=prefix.encode()+original
 run(['docker','exec','-i','--user','postgres',db,'sh','-c','cat > "$1"','sh',path],candidate)
 parsed=run(['docker','exec',db,'psql','-X','-qAt','-U','pinu_owner','-d','pinu_status','-c',"SELECT count(*) FROM pg_hba_file_rules WHERE error IS NOT NULL; SELECT pg_reload_conf();"]).decode().strip()
 assert parsed=='0\nt'
 run(['docker','network','create','--label','pinu.persistent='+label,name])
 run(['docker','network','connect',name,db])
 final=json.loads(run(['docker','inspect',db]))[0]
 assert final['NetworkSettings']['Ports']['5432/tcp']==[{'HostIp':'10.77.64.12','HostPort':'5433'}]
 assert run(['docker','exec',db,'cat',path])==candidate
 result={'schema':1,'sourceCommit':run(['git','-C',str(ROOT),'rev-parse','HEAD']).decode().strip(),'databaseContainer':db,'network':name,'existingWireGuardPeer':'10.77.64.13','address':'10.77.64.12:5433','beforeHbaSha256':hashlib.sha256(original).hexdigest(),'afterHbaSha256':hashlib.sha256(candidate).hexdigest(),'hbaParseErrors':0,'authentication':'SCRAM-SHA-256 inside existing WireGuard','allowedRemoteRoles':['pinu_media_producer_beta','pinu_media_worker_beta'],'allOtherWireguardRoles':'rejected','sourceDatabaseWritten':False,'publicAddressBound':False}
 (args.stage/'media-wireguard.json').write_text(json.dumps(result,indent=2)+'\n')
 print(json.dumps(result,indent=2))
if __name__=='__main__':main()
