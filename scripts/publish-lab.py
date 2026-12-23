"""Update one public data file, never the default branch. Requires seeded lab-results."""
import base64,json,os,subprocess
from pathlib import Path
api='repos/'+os.environ['GITHUB_REPOSITORY']+'/contents/lab.json'
previous=json.loads(subprocess.check_output(['gh','api',api+'?ref=lab-results']))
items=json.loads(base64.b64decode(previous['content']))
new=[]
for item in json.loads(Path('docs/pilot/lab/index.json').read_text()):
    if item['run']['url'].endswith('/'+os.environ['GITHUB_RUN_ID']):
        new.append(json.loads((Path('docs/pilot/lab')/item['file']).read_text()))
if not new: raise ValueError('No new results')
keys={(r['app'],r['profile']) for r in new}
combined=new+[r for r in items if (r['app'],r['profile']) not in keys]
payload=dict(sha=previous['sha'],message='Refresh compatibility lab '+os.environ['GITHUB_RUN_ID'],
    branch='lab-results',content=base64.b64encode(json.dumps(combined).encode()).decode())
subprocess.run(['gh','api','--method','PUT',api,'--input','-','--silent'],input=json.dumps(payload).encode(),check=True)
