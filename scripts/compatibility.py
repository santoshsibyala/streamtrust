"""Generate static portal HTML from explicitly selected StreamTrust workflow artifacts."""
from collections import Counter
from pathlib import Path
import argparse, html, json, re, subprocess

portal = Path(__file__).resolve().parents[1] / 'docs/pilot'
repo = 'santoshsibyala/streamtrust'
base = 'https://github.com/' + repo
plans = [
 ('librechat', 'LibreChat', 'Chat, agents, MCP, prompts, memory and scheduled chats. Schedules use Run Now.', 'LibreChat-AI/LibreChat'),
 ('librechat', 'LibreChat · chat only', 'Separate default revision. Only the chat suite runs here.', 'LibreChat-AI/LibreChat'),
 ('open-webui', 'Open WebUI', 'Saved answers, provider abort, branch selection and recovery after a saved error.', 'open-webui/open-webui'),
 ('nextchat', 'NextChat', 'Browser storage, saved partial replies, answer replacement and same-session recovery.', 'ChatGPTNextWeb/NextChat'),
 ('ragflow', 'RAGFlow', 'Single and repeated citations after regeneration and reload, including preview text.', 'infiniflow/ragflow'),
 ('vercel-ai', 'Vercel AI SDK', 'Bundled reference application with scripted replies. Separate from Vercel Chatbot.', None),
 ('published-action', 'HTTP/SSE demo', 'Published Action running the bundled teaching fixture without a browser.', None)]
workflows = list(dict.fromkeys(p[0] for p in plans))
def check(ok, why):
    if not ok:
        raise ValueError(why)

def collect(data, ids, gh):
    runs = {}
    for wf, rid in zip(workflows, ids):
        check(rid.isdigit(), 'Invalid run ID')
        run=json.loads(subprocess.check_output([gh,'api',f'repos/{repo}/actions/runs/{rid}']))
        check(run['path']==f'.github/workflows/{wf}.yml' and run['status']=='completed',wf)
        check(run['repository']['full_name']==repo and run['head_repository']['full_name']==repo,'Unexpected repository')
        runs[wf]=dict(id=rid,sha=run['head_sha'],date=run['created_at'][:10],status=run['conclusion'],attempt=run['run_attempt'])
        dest=data/rid
        check(not dest.exists(), 'Use a fresh artifact directory for each online refresh')
        subprocess.run([gh,'run','download',rid,'-R',repo,'-D',str(dest)],check=True)
        check(run['run_attempt']==1 or run['conclusion']=='success', 'Review rerun artifacts manually')
    (data/'runs.json').write_text(json.dumps(runs,indent=2))

def rows(data):
    runs=json.loads((data/'runs.json').read_text())
    result=[]
    for wf,name,note,upstream in plans:
        run=runs[wf]
        root=data/run['id']
        files=[root/(wf+'-safe-reports')/'report.json']
        if wf=='librechat':
            labels=['default-pin-chat'] if 'only' in name else ['v0.8.9-'+s for s in ['chat','agents,mcp','prompts','memory','schedules','effects']]
            files=[root/('librechat-safe-reports-'+s)/'librechat/report.json' for s in labels]
        if wf=='ragflow': files=[root/'ragflow-safe-reports-v1.1.0/ragflow/report.json']
        if wf=='published-action': files=[root/'published-action-http-sse/report.json']
        scenarios={}
        versions=set()
        revisions=set()
        for path in files:
            r=json.loads(path.read_text())
            check(r['exitCode']==0 or any(z['classification']!='PASS' for z in r['results']), 'Inconsistent exit code')
            check(all(z['classification']!='PASS' or (z['checks'] and all(b['passed'] is True for b in z['checks'])) for z in r['results']), 'Invalid passing result')
            check(r['complete'] and not r['suiteErrors'] and r['scenarios'],str(path))
            versions.add(r['version'])
            m=r['metadata']
            revision=m.get('commit') or m.get('revision') or m.get('versions',{}).get('ai') or 'fixture'
            revisions.add(revision)
            expected={(s,i) for s in r['scenarios'] for i in range(1,r['repetitions']+1)}
            check(len(expected)==len(r['results'])>0 and expected=={(z['scenario'],z['repetition']) for z in r['results']},'Incomplete or duplicate rows')
            check(Counter(z['classification'] for z in r['results'])==Counter(r['counts']),'Counts disagree')
            for s in r['scenarios']:
                check(s not in scenarios and re.fullmatch('[a-z0-9.-]+',s),s)
                scenarios[s]=dict(Counter(z['classification'] for z in r['results'] if z['scenario']==s))
        check(len(versions)==len(revisions)==1,'Mixed versions')
        rev=revisions.pop()
        if upstream: check(re.fullmatch('[0-9a-f]{40}',rev),'Missing revision')
        result.append(dict(name=name,workflow=wf,note=note,upstream=upstream,revision=rev,version=versions.pop(),run=run,scenarios=scenarios))
    return result

def render(items):
    nav=(portal/'index.html').read_text().split('<nav>')[1].split('</nav>')[0]
    cards=[]
    for item in items:
        run=item['run']
        rev=item['revision']
        pin=rev[:9]
        if item['upstream']:
            label={'d4e85d220':'v0.8.9 · ','43ee1ef65':'v1.1.0 · '}.get(pin,'')
            pin=f'<a href="https://github.com/{item["upstream"]}/tree/{rev}">{label}{pin}</a>'
        else: pin='ai '+rev if rev!='fixture' else 'Action smoke test'
        tally=Counter()
        body=''
        for scenario,counts in item['scenarios'].items():
            tally.update(counts)
            detail=' · '.join(f'{v} {html.escape(k)}' for k,v in counts.items())
            body+=f'<li><span>{scenario}</span><b>{detail}</b></li>'
        total=sum(tally.values())
        ok=total==tally['PASS'] and run['status']=='success'
        verdict='Passed' if ok else 'Review'
        rid=run['id']
        count=len(item['scenarios'])
        cards.append(f'''<article class="{'ok' if ok else 'review'}"><div class="info">
        <h2>{item['name']}</h2><div class="pin">{pin}</div></div>
        <div class="scope">{item['note']}</div>
        <div class="score"><strong>{verdict}</strong> {tally["PASS"]}/{total} runs</div>
        <div class="proof"><a href="{base}/actions/runs/{rid}">Run {rid} ↗</a><br>{run["date"]} UTC</div>
        <details><summary>{count} scenarios · View results</summary><ul>{body}</ul>
        CLI {html.escape(item['version'])} · <a href="{base}/commit/{run['sha']}">Source {run['sha'][:9]}</a> · Workflow {html.escape(run['status'])}</details></article>''')
    latest=max(i['run']['date'] for i in items)
    return f'''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Compatibility | StreamTrust</title><link rel="stylesheet" href="portal.css"><link rel="stylesheet" href="compatibility.css"></head>
<body><nav>{nav}</nav><main>
<header><span class="tag">Compatibility &nbsp; / &nbsp; GitHub Actions</span>
<h1>What passed in CI?</h1>
<p>Check the exact revision before comparing results with your app. Each row links to a GitHub run. Expand it to see the individual checks.</p>
<div class="legend">Snapshot through {latest} UTC &nbsp; · &nbsp; <a href="compatibility-archive.json">Download results (JSON)</a></div></header>
<div class="filters" hidden><button data-filter="all" aria-pressed="true">All results</button><button data-filter="apps" aria-pressed="false">Application builds</button><button data-filter="examples" aria-pressed="false">Examples</button></div>
<section aria-label="CI results">{''.join(cards)}</section>
<aside><h2>Reading the results</h2><p>Each run is one repetition of a scenario. Counts show baseline passes over attempts. Intentional faults and policy controls are excluded. Review flags any other outcome or an unsuccessful workflow.</p><p>These are controlled tests on pinned versions. They do not establish compatibility with your deployment. The snapshot stays dated until the next verified refresh.</p>
<a href="../blog/mcp-lost-acknowledgment/">Read the MCP retry study →</a> · <a href="quickstart.html">Run your first check →</a></aside></main>
<script>
const filters=document.querySelector('.filters');
filters.hidden=false;
for (const button of filters.children) button.onclick=()=>{{
 for (const other of filters.children) other.setAttribute('aria-pressed',String(other===button));
 for (const card of document.querySelectorAll('article')) {{
 const app=!!card.querySelector('.pin a');
 card.hidden=button.dataset.filter==='apps'?!app:button.dataset.filter==='examples'?app:false;
 }}
}};
</script></body></html>'''

    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('data',type=Path)
    p.add_argument('--runs',nargs=6,help=', '.join(workflows))
    p.add_argument('--gh',default='gh')
    a=p.parse_args()
    if a.runs: collect(a.data,a.runs,a.gh)
    items=rows(a.data)
    page=render(items)
    (portal/'compatibility-archive.json').write_text(json.dumps(items,indent=2)+'\n')
    (portal/'compatibility-archive.html').write_text(page+'\n')
