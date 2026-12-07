import json,subprocess,uuid,time,concurrent.futures
# Run only against the explicitly labelled disposable validation container.
DB='pinu-r24-notify-db'
label=subprocess.check_output(['docker','inspect',DB,'--format','{{index .Config.Labels "pinu.test"}}'],text=True).strip()
assert label=='r24-notifications','refuse non-fixture database'
def cmd(): return ['docker','exec','-i',DB,'psql','-X','-A','-t','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-U','pinu_owner','-d','pinu_status']
def sql(s): return subprocess.run(cmd(),input=s,text=True,capture_output=True,timeout=25)
def ok(s):
    r=sql(s)
    if r.returncode: raise AssertionError('fixture SQL failed: '+r.stderr[:180])
    return r.stdout.strip()
def lit(v): return "'"+str(v).replace("'","''")+"'"
def actor(tag):
    a,s=str(uuid.uuid4()),str(uuid.uuid4())
    ok(f"INSERT INTO identity.accounts(id,identifier,display_name,password_hash) VALUES({lit(a)},{lit('concurrency-'+tag+'@validation.invalid')},'Fixture','unusable-fixture'); INSERT INTO identity.grants(account_id,role,scope) VALUES({lit(a)},'member','self'); INSERT INTO identity.sessions(id,account_id,token_hash,level) VALUES({lit(s)},{lit(a)},md5(gen_random_uuid()::text)||md5(gen_random_uuid()::text),'password');")
    return a,s
def mutation(a,s,p): return 'SELECT platform_support.mutate('+lit(a)+','+lit(s)+','+lit(json.dumps(p))+'::jsonb);'
def create(): return dict(view='mine',action='create',id=str(uuid.uuid4()),opId=str(uuid.uuid4()),expectedVersion=0,category='other',subject='Concurrency fixture',body='Only isolated validation',detail=None,reference=None,source=None,consent=True)
def compete(first,second):
    p=subprocess.Popen(cmd(),stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    p.stdin.write("BEGIN; SET application_name='r24-compete-holder'; "+first+" SELECT pg_sleep(1.8); COMMIT;\n");p.stdin.close()
    # Wait for the holder to reach its explicit post-mutation pause, then open the competitor.
    for _ in range(30):
        if ok("SELECT count(*) FROM pg_stat_activity WHERE application_name='r24-compete-holder' AND wait_event='PgSleep';")=='1': break
        time.sleep(.05)
    else: raise AssertionError('holder never reached synchronization point')
    start=time.monotonic();r=sql(second);elapsed=time.monotonic()-start
    out=p.stdout.read();err=p.stderr.read();code=p.wait(timeout=10)
    if code!=0: raise AssertionError('first mutation failed: '+err[:120])
    if elapsed<.6: raise AssertionError('competing same-member mutation did not wait for account lock')
    return out,r

a,s=actor('preferences')
p=dict(editorialAttention=False,supportAttention=False,quietEnabled=False,quietStart=None,quietEnd=None)
first='SELECT platform_notifications.save_preferences('+lit(a)+','+lit(s)+',0,'+lit(json.dumps(p))+'::jsonb);'
second='SELECT platform_notifications.save_preferences('+lit(a)+','+lit(s)+',0,'+lit(json.dumps(dict(p,supportAttention=True)))+'::jsonb);'
out,r=compete(first,second)
assert r.returncode!=0 and '40001' in r.stderr,'stale concurrent preference write succeeded'
state=json.loads(ok('SELECT platform_notifications.get_preferences('+lit(a)+','+lit(s)+');'))
assert state['version']==1 and state['preferences']==p,'preference overwrite'
print('PASS two concurrent same-version preference saves serialize; stale writer conflicts without overwrite')

a,s=actor('quota')
with concurrent.futures.ThreadPoolExecutor(max_workers=11) as pool:
    results=list(pool.map(lambda _:sql(mutation(a,s,create())),range(11)))
assert sum(r.returncode==0 for r in results)==10,'support quota not atomic'
assert sum('54000' in r.stderr for r in results)==1,'unexpected quota rejection'
assert ok('SELECT count(*) FROM platform_support.cases WHERE owner_id='+lit(a)+';')=='10','wrong quota case count'
print('PASS eleven concurrent support creates commit exactly ten; hourly member limit cannot race')

a,s=actor('retry');p=create()
out,r=compete(mutation(a,s,p),mutation(a,s,p))
assert r.returncode==0,'exact concurrent retry failed'
receipt=json.loads(r.stdout.strip());assert receipt['changed'] is False and receipt['version']==1,'retry not stable'
assert ok('SELECT count(*) FROM platform_support.history WHERE case_id='+lit(p['id'])+';')=='1','duplicate case history'
print('PASS concurrent identical support command returns the existing receipt and creates one immutable history event')
