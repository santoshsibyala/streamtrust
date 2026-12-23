"""Validate and reduce isolated job artifacts. Never publish logs or raw evidence."""
from pathlib import Path
import json, re, sys
from collections import Counter
from datetime import datetime

def collect(root,run,latest=False):
    records=[]
    for app,version,scope in [
        ('librechat','v0.8.9',['chat','agents,mcp','effects','prompts','memory','schedules']),
        ('nextchat','pinned',['']),('open-webui','pinned',['']),
        ('ragflow','v1.1.0',['']),('ragflow','v0.27.2',['']),
        ('vercel-ai','reference',[''])]:
        if latest and app!='librechat': continue
        info=run or json.loads((root/(app+'.json')).read_text())
        folder=root if run else root/app
        if latest:version=latest
        rows=[];missing=[];seen=set();pins=set();versions=set()
        for suite in scope:
            suffix={'librechat':'-'+version+'-'+suite,'ragflow':'-'+version}.get(app,'')
            sub=app if app in ('librechat','ragflow') else ''
            path=folder/(app+'-safe-reports'+suffix)/sub/'report.json'
            try:
                r=json.loads(path.read_text())
                m=r['metadata']
                pin=m.get('commit') or m.get('revision') or m.get('versions',{}).get('ai','')
                if not re.fullmatch(r'[a-f0-9]{40}' if app!='vercel-ai' else r'\d+\.\d+\.\d+',pin): raise ValueError()
                if not re.fullmatch(r'\d+\.\d+\.\d+',r['version']): raise ValueError()
                grid={(s,n) for s in r['scenarios'] for n in (1,2,3)}
                if not grid or seen & grid or r['repetitions']!=3 or not r['complete'] or r['suiteErrors'] or len(grid)!=len(r['results']):raise ValueError()
                if {(x['scenario'],x['repetition']) for x in r['results']}!=grid:raise ValueError()
                if Counter(x['classification'] for x in r['results'])!=r['counts']:raise ValueError()
                batch=[]
                for x in r['results']:
                    if not re.fullmatch('[a-z0-9.-]+',x['scenario']) or x['classification'] not in ('PASS','FAIL','UNSUPPORTED','HARNESS_ERROR'):raise ValueError()
                    if x['classification']=='PASS' and (not x['checks'] or not all(c['passed'] is True for c in x['checks'])):raise ValueError()
                    batch.append({k:x[k] for k in ('scenario','repetition','classification')})
                if r['exitCode']==0 and any(x['classification']!='PASS' for x in batch):raise ValueError()
                if r['exitCode']!=0:missing.append((suite or app)+' nonzero exit')
                seen.update(grid);rows.extend(batch);pins.add(pin);versions.add(r['version'])
            except (OSError,KeyError,ValueError,TypeError):
                missing.append(suite or app)
        required={'librechat':31,'ragflow':2}.get(app,4)
        complete=len(rows)==required*3 and not missing and len(pins)==len(versions)==1
        records.append(dict(app=app,profile=version,revision=sorted(pins),cli=sorted(versions),
          status='INCOMPLETE' if not complete and not any(x['classification']=='FAIL' for x in rows) else
          'PASS' if complete and all(x['classification']=='PASS' for x in rows) else 'REVIEW',
          expected=required*3,issues=missing,run=info,results=rows))
    return records

if __name__=='__main__':
    import os
    root=Path(sys.argv[1]); out=Path('docs/pilot/lab');out.mkdir(exist_ok=True)
    run=None;latest=False
    if len(sys.argv)>2:
        latest=sys.argv[2] or False
        if latest and not re.fullmatch(r'v\d+\.\d+\.\d+',latest): raise ValueError('invalid tag')
        run=dict(headSha=os.environ['GITHUB_SHA'],startedAt=os.environ['LAB_START'],
          url=os.environ['GITHUB_SERVER_URL']+'/'+os.environ['GITHUB_REPOSITORY']+'/actions/runs/'+os.environ['GITHUB_RUN_ID'])
    records=collect(root,run,latest)
    index=out/'index.json'
    previous=json.loads(index.read_text()) if index.exists() else []
    results=[]
    for record in records:
        name=record['app']+'-'+record['profile']+'-'+record['run']['url'].split('/')[-1]+'.json'
        (out/name).write_text(json.dumps(record,indent=2)+'\n')
        results.append({k:v for k,v in record.items() if k!='results'}|dict(file=name,passed=sum(x['classification']=='PASS' for x in record['results'])))
        print(name,record['status'],results[-1]['passed'],record['issues'])
    keys={(r['app'],r['profile']) for r in results}
    index.write_text(json.dumps(results+[r for r in previous if (r['app'],r['profile']) not in keys],indent=2)+'\n')
