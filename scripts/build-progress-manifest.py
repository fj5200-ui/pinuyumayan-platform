#!/usr/bin/env python3
"""Existing manager progress schema; no deployment or scheduling side effects."""
import json,pathlib,datetime,subprocess,re,hashlib,sys,collections
from progress_receipts import load_unique_json,read_git_receipts
ROOT=pathlib.Path(__file__).resolve().parents[1]
BASE=load_unique_json((ROOT/'docs/progress/rebuild-scope-v1.json').read_text())
G='rebuild-20261206-1820'
RESET='2026-12-06T18:20:00+08:00'
def read(p):return json.loads(p.read_text())
def fail(msg):raise ValueError(msg)
def git(*args):return subprocess.check_output(['git','-C',str(ROOT),*args],text=True).strip()
head=git('rev-parse','HEAD')
assert not git('status','--porcelain'),'uncommitted source must not be counted'
now=datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).isoformat()
source=pathlib.Path('/srv/pinuyumayan-integration-handoff')
git_receipts=read_git_receipts(ROOT,head,datetime.datetime.fromisoformat(now))
git_receipt_work_items=collections.defaultdict(set)
for receipt_id in git_receipts:
 if (source/(receipt_id+'.json')).exists():raise ValueError(f'receipt exists in both sources: {receipt_id}')
modules={i+1:{'id':i+1,'name':name,'items':[]} for i,name in enumerate(BASE['names'])}
assert len(modules)==30
assert sum(n for _,_,groups in BASE['sourceRows'] for _,n in groups)==634
for mid,sha,groups in BASE['sourceRows']:
 for j,(label,n) in enumerate(groups,1):
  modules[mid]['items'].append({'id':f'plan-{mid:02}-{j:02}','title':f'正式規劃檢核：{label}（{n} 項）','weight':n,'status':'pending'})
web={'首頁':5,'文化探索':6,'部落地圖':7,'影音典藏':11,'族語學習':8,'活動消息':9,'最新消息':10,'全站搜尋':12,'內容發現':13,'會員認證':14,'會員中心':15,'會員設定':4,'會員隱私':25,'會員安全':14,'社群交流':16,'通知與訊息':17,'服務與支援':18,'系統狀態':18,'關於平台':18,'共用導航':2,'原生App':29,'PAI V2 新增':28}
cms={'內容協作':20,'系統管理':21,'品質與發布':26,'全站配置':22,'CMS 重要狀態':19,'PAI V2 新增':28}
routes=read(ROOT/'docs/design-v29/routes.json')
assert len(routes)==313 and len({r['id'] for r in routes})==313
assert collections.Counter(r['surface'] for r in routes)=={'web':129,'cms':83,'android':92,'system':9}
for r in routes:
 mid=web[r['module']] if r['surface']=='web' else cms[r['module']] if r['surface']=='cms' else 29 if r['surface']=='android' else 1
 # A design reference, build or partial mapping alone never completes a product view.
 state='in_progress' if r.get('evidence') and r.get('apiOperation') not in (None,'','NOT VERIFIED','BLOCKED') else 'pending'
 modules[mid]['items'].append({'id':'view-'+r['id'],'title':r['surface'].upper()+'｜'+r['title']+'：實際接線及驗收','weight':1,'status':state})
for i,title in enumerate(BASE['pai'],1):modules[28]['items'].append({'id':f'PAI-V2-{i:02}','title':'PAI 規劃保留｜'+title,'weight':1,'status':'pending'})
assert len(BASE['pai'])==34

def complete_with_git(item,receipt_id):
 if not isinstance(receipt_id,str) or receipt_id not in git_receipts:
  raise ValueError(f'item {item["id"]} requires a committed Git receipt')
 git_receipt=git_receipts[receipt_id]
 if item['id'] not in git_receipt['completed_work_items']:
  raise ValueError(f'Git receipt {receipt_id} does not cover {item["id"]}')
 git_receipt_work_items[receipt_id].add(item['id'])
 item.update(status='completed',completedAt=git_receipt['activity']['verifiedAt'],evidence=[receipt_id])

# An explicit source approval can complete only an existing non-engineering row.
# A plan group's pre-existing weight represents the entire group, so its approval
# and exact evidence must cover the whole group rather than an individual check.
approval_by_scope_id=BASE.get('acceptedScopeItems',{})
if not isinstance(approval_by_scope_id,dict):raise ValueError('scope approvals must be an object')
scope_rows=[row for module in modules.values() for row in module['items']]
scope_by_id={row['id']:row for row in scope_rows}
if len(scope_by_id)!=len(scope_rows):raise ValueError('duplicate existing scope item ID')
for scope_id,receipt_id in approval_by_scope_id.items():
 if scope_id not in scope_by_id:raise ValueError(f'unknown non-engineering scope item: {scope_id}')
 complete_with_git(scope_by_id[scope_id],receipt_id)

receipts={}
def receipt(e):
 if e in receipts:return receipts[e]
 p=source/(e+'.json');d=read(p)
 assert d.get('generation')==G,(e,'generation')
 assert d.get('receiptId',e)==e
 stamp=d.get('verifiedAt') or d.get('observedAt') or d.get('createdAt') or d.get('checkedAt')
 assert stamp and datetime.datetime.fromisoformat(RESET)<=datetime.datetime.fromisoformat(stamp.replace('Z','+00:00'))<=datetime.datetime.fromisoformat(now)
 # Verify exact committed evidence where provided; never count an old receipt merely by filename.
 commit=d.get('evidenceCommit') or d.get('sourceCommit') or d.get('commit') or d.get('candidateCommit')
 assert isinstance(commit,str) and re.fullmatch('[a-f0-9]{40}',commit),(e,'commit')
 subprocess.run(['git','-C',str(ROOT),'merge-base','--is-ancestor',commit,head],check=True)
 if e=='MAIN-V29-INTAKE-20261207-R01':
  def committed(rel):return subprocess.check_output(['git','-C',str(ROOT),'show',commit+':'+rel])
  lock=json.loads(committed('docs/design-v29/source-lock.json'))
  assert lock['generation']==G and lock['zipSha256']==d['sourceZipSha256']
  assert lock['registryCount']==461 and lock['designLock']['views']==313
  assert lock['designLock']['svg_hash_matches']==2105
  assert len(json.loads(committed('docs/design-v29/routes.json')))==313
  assert len(json.loads(committed('docs/design-v29/components.json')))==461
  assert d['evidence']['foundationUnitTestsPassed']==d['evidence']['foundationUnitTestsTotal']==5
  assert hashlib.sha256(committed('docs/design-v29/foundation-unit-test.txt')).hexdigest()==d['evidence']['testLogSha256']
  receipts[e]=stamp
  return stamp
 files=d.get('evidenceFiles',{})
 dirs=list((ROOT/'docs/verification').glob('*'))
 if files:
  matches=[folder for folder in dirs if all((folder/name).is_file() and hashlib.sha256((folder/name).read_bytes()).hexdigest()==digest for name,digest in files.items())]
  assert len(matches)==1,(e,'evidence file hash mismatch')
  for name,digest in files.items():
   path=(matches[0]/name).relative_to(ROOT).as_posix()
   raw=subprocess.check_output(['git','-C',str(ROOT),'show',commit+':'+path])
   assert hashlib.sha256(raw).hexdigest()==digest,(e,name,'committed evidence hash mismatch')
 receipts[e]=stamp
 return stamp
for mid,rows in BASE['work'].items():
 for i,row in enumerate(rows,1):
  title=row[0];ev=row[1] if len(row)>1 else None
  item={'id':f'eng-{int(mid):02}-{i:02}','title':title,'weight':1,'status':'pending'}
  if ev=='in_progress':item['status']='in_progress'
  elif ev in git_receipts:complete_with_git(item,ev)
  elif ev:
   try:stamp=receipt(ev)
   except Exception as exc:
    print('Receipt not scored:',ev,str(exc),file=sys.stderr)
    item['status']='in_progress'
   else:item.update(status='completed',completedAt=stamp,evidence=[ev])
  modules[int(mid)]['items'].append(item)
for receipt_id,git_receipt in git_receipts.items():
 if git_receipt['completed_work_items']!=git_receipt_work_items[receipt_id]:
  raise ValueError(f'Git receipt {receipt_id} contains work without the matching approved scope entry')
# R08 adopts a complete baseline accounting scope only, not a formal release decision.
result={'schema':2,'project':'pinuyumayan-next','generation':G,'resetAt':RESET,'updatedAt':now,'sourceAvailable':True,'scopeConfirmed':True,'sourceCommit':head,'modules':list(modules.values())}
items=[x for m in result['modules'] for x in m['items']]
assert len({(m['id'],i['id']) for m in result['modules'] for i in m['items']})==len(items)
for i in items:
 assert 0<len(i['title'])<=160 and not re.search(r'(?i)(https?://|-----BEGIN |(?:token|password|secret)\s*[:=]|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,})',i['title'])
 assert i['weight']>0
 if i['status']=='completed':assert i['evidence'] and i['completedAt']
print(json.dumps(result,ensure_ascii=False,separators=(',',':')))
