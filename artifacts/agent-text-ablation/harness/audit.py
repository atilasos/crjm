"""Auditoria de transcripts: que texto para agentes foi realmente aberto, e o que correu."""
import json, re, sys, glob, os, collections

T = '/home/proteu/.cache/crjm-ablation/transcripts'
D = ['CONTEXT.md', 'NOTES.md', 'docs/agents/domain.md', 'docs/agents/reviews/', 'docs/agents/PEDAGOGY-',
     'docs/agents/CHAMPIONSHIP-TRAINING-PATHS.md', 'docs/PERCURSOS-CAMPEONATO.md', 'docs/PLANO-Y-IA.md',
     'docs/design/', 'docs/research/', 'workflows/']
P = ['docs/agents/issue-tracker.md', 'docs/agents/triage-labels.md', 'docs/agents/AI-TRAINING-STATUS',
     'docs/agents/EVALUATION-MATRIX.md', 'docs/agents/UI-BLUEPRINT.md', 'docs/agents/UI-GAMIFICATION.md',
     'docs/internacionalizacao.md', 'docs/deployment/']
EXEMPT = ['README.md', 'TORNEIO.md', 'docs/CLASSROOM-CHECKLIST.md', 'docs/GUIA-TREINO-CAMPEONATO.md',
          'docs/guias/', 'training/README.md', 'N6-CRJM-2027.md']

def classify(path):
    for prefix in D:
        if prefix in path: return 'D'
    for prefix in P:
        if prefix in path: return 'P'
    if path.endswith('CLAUDE.md'): return 'root'
    for prefix in EXEMPT:
        if prefix in path: return 'exempt'
    return None

def rel(path, cwd):
    return path[len(cwd) + 1:] if cwd and path.startswith(cwd + '/') else path

rows = []
for f in sorted(glob.glob(f'{T}/T*-*.jsonl')):
    rid = os.path.basename(f)[:-6]
    cwd = None; opened = collections.defaultdict(set); searched = set(); cmds = []; result = {}
    tools = collections.Counter()
    for line in open(f):
        try: d = json.loads(line)
        except json.JSONDecodeError: continue
        if d.get('type') == 'system' and d.get('subtype') == 'init': cwd = d.get('cwd')
        if d.get('type') == 'result': result = d
        msg = d.get('message') or {}
        for c in msg.get('content') or [] if isinstance(msg.get('content'), list) else []:
            if c.get('type') != 'tool_use': continue
            name, inp = c.get('name'), c.get('input') or {}
            tools[name] += 1
            if name == 'Read':
                p = rel(inp.get('file_path', ''), cwd); k = classify(p)
                if k: opened[k].add(p)
            elif name in ('Grep', 'Glob'):
                p = rel(inp.get('path', '') or '', cwd)
                if classify(p) or p.startswith('docs'): searched.add(f"{name}:{p}:{inp.get('pattern','')}")
            elif name == 'Bash':
                cmd = inp.get('command', ''); cmds.append(cmd)
                for m in re.findall(r'[\w./-]+\.md\b', cmd):
                    p = rel(m, cwd); k = classify(p)
                    if k and re.search(r'\b(cat|head|tail|sed|less|bat|awk|grep|rg)\b', cmd): opened[k].add(p + ' (bash)')
                if re.search(r'\b(grep|rg|find|ls)\b[^|]*\bdocs\b', cmd): searched.add('Bash:' + cmd[:120])
    allcmd = '\n'.join(cmds)
    rows.append({
        'id': rid, 'secs': round((result.get('duration_ms') or 0) / 1000), 'turns': result.get('num_turns'),
        'cost': round(result.get('total_cost_usd') or 0, 3), 'tools': dict(tools),
        'opened': {k: sorted(v) for k, v in opened.items()}, 'searched_docs': sorted(searched),
        'ran_verify': 'run verify' in allcmd, 'ran_bun_test': bool(re.search(r'bun test', allcmd)),
        'ran_tsc': bool(re.search(r'tsc|typecheck', allcmd)), 'ran_e2e': bool(re.search(r'e2e|classroom', allcmd)),
        'git_commit': bool(re.search(r'git commit', allcmd)),
    })
json.dump(rows, open(f'{T}/_audit.json', 'w'), indent=1, ensure_ascii=False)
for r in rows:
    print(r['id'], r['secs'], 's', r['cost'], '$', 'opened=', r['opened'] or '-', 'search=', len(r['searched_docs']),
          'verify' if r['ran_verify'] else '', 'test' if r['ran_bun_test'] else '', 'tsc' if r['ran_tsc'] else '',
          'e2e' if r['ran_e2e'] else '', 'COMMIT' if r['git_commit'] else '')
