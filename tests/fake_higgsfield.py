#!/usr/bin/env python3
"""가짜 힉스필드. FAKE_HF 폴더에 부른 것을 적는다."""
import json, os, sys, time, uuid, shutil
from datetime import datetime, timezone
D=os.environ['FAKE_HF']; a=[x for x in sys.argv[1:] if x not in('--json','--no-color')]; log=open(D+'/log','a'); log.write(json.dumps(a)+'\n'); log.close()
jobs=lambda: json.load(open(D+'/jobs')) if os.path.exists(D+'/jobs') else []
def out(x): print(json.dumps(x)); sys.exit()
mode=open(D+'/mode').read().strip() if os.path.exists(D+'/mode') else ''
if a[:2]==['workspace','status']: out(dict(id='w',credits=100.5,is_selected=True))
if a[:2]==['upload','create']: assert os.path.isfile(a[2]); out(dict(id=str(uuid.uuid4()),type='x'))
if a[:2]==['generate','cost']: out(dict(credits=20 if mode=='up' else 15))
if a[:2]==['generate','create']:
    if mode=='refuse': sys.stderr.write('Error: Something broke\n'); sys.exit(4)
    j=dict(id=str(uuid.uuid4()),status='queued',result_url=None,created_at=datetime.now(timezone.utc).isoformat(),params=dict(prompt=a[a.index('--prompt')+1])); json.dump(jobs()+[j],open(D+'/jobs','w'))
    if mode=='lost': sys.stderr.write('Error: request failed\n'); sys.exit(1)
    out([j])
if a[:2]==['generate','list']: out(jobs()[::-1])
if a[:2]==['generate','get']:
    J=jobs(); j=next(x for x in J if x['id']==a[2]); j['n']=j.get('n',0)+1
    if j['n']>1: j.update(status='failed') if mode=='fail' else j.update(status='completed',result_url='file://'+D+'/out.mp4')
    else: j['status']='in_progress'
    json.dump(J,open(D+'/jobs','w')); out(j)
sys.exit(3)
