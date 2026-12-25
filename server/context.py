"""AI에게 넘길 재료 고르기. 장면 전체가 아니라 가리킨 순간이나 구간에 걸린 부품만 추린다.

화면(web/moment.js)이 그 구간에 보이거나 움직이는 물체, 위치 변화, 카메라 변화를 재서 moment로 주면,
여기서 그 물체와 컷의 문서만 원본 그대로 붙인다. 나머지는 이름만 적는다.
"""
import json
from .check import span

def j(o): return json.dumps(o, ensure_ascii=False, separators=(',', ':'))

def index(w, used=()):
    """자산 목록."""
    def size(a):
        if a.get('height'): return a['height']
        ps = [p for p in a.get('parts', []) if p.get('size') and p.get('pos')]
        return [round(max((p['pos'][i] + p['size'][i]/2 for p in ps), default=0) - min((p['pos'][i] - p['size'][i]/2 for p in ps), default=0), 1) for i in range(3)]
    return [dict(id=k, name=a.get('name'), kind=a['kind'], **({'tag': a['tag']} if a.get('tag') else {}), size=size(a), **({'seats': list(a['seats'])} if a.get('seats') else {}), **({'movable': True} if a.get('movable') else {}), **({'look': a.get('look')} if k in used else {})) for k, a in w['assets'].items()]

def moves(w):
    """카메라 워크 모음. 이름과 언제 쓰는지만."""
    return {k: ' · '.join(x for x in (m.get('name'), m.get('note'), ', '.join(m.get('tags') or [])) if x)[:200] for k, m in (w.get('moves') or {}).items()}

def motions(w):
    """실제 사람 동작. 초와 키 1.75m인 사람이 앞으로 가는 거리(m). loop는 걸음처럼 되풀이되는 것."""
    return {k: f"{m.get('name')} · {m['seconds']}초" + (' · 되풀이' if m.get('loop') else f" · 앞으로 {m['travel'][0] * .95:.1f}m") for k, m in (w.get('motions') or {}).items()}

def names(w):
    """자산 이름만."""
    out = {}
    for k, a in w['assets'].items(): out.setdefault(a['kind'], {})[k] = a.get('name') or k
    return out

def scene(w, sid, moment=None):
    """고칠 때 필요한 씬 문서. moment가 없으면 전체."""
    s = w['scenes'][sid]; st = w['sets'].get(s.get('set')) or {}
    if not moment: return dict(씬=s, 세트={k: v for k, v in st.items() if k not in ('refs', 'images', 'looks')})
    ids = {o['id'].split('#')[0] for o in moment['objects']}; shots = {c['id'] for c in moment['shots']}; a, b = moment['from'], moment['to']
    for k in s.get('shots', []):   # 카메라가 보는 대상은 화면 밖이어도 넣는다
        if k['id'] in shots: t = k['camera'].get('target'); ids |= {x for x in (t if isinstance(t, list) else [t]) if isinstance(x, str)}
    ids |= {k['ride'] for x in s.get('actors', []) if x['id'] in ids for k in x.get('keys') or [] if k.get('ride')}
    out = {k: v for k, v in s.items() if k not in ('actors', 'overrides', 'events', 'shots', 'details', 'poses')}
    out['actors'] = [x for x in s.get('actors', []) if x['id'] in ids]
    if s.get('poses'): used = {k.get('pose') for x in out['actors'] for k in x.get('keys') or []}; out['poses'] = [p for p in s['poses'] if p['id'] in used]
    out['overrides'] = {k: v for k, v in (s.get('overrides') or {}).items() if k.split('#')[0] in ids}
    near = lambda e: a - 1 <= e['t'] <= b + 1 or e.get('target') in ids
    out['events'] = [e for e in s.get('events') or [] if near(e)]
    out['shots'] = [c for c in s['shots'] if c['id'] in shots]
    if s.get('details'): out['details'] = [d for d in s['details'] if d['t'] <= b + .05 and d['end'] >= a - .05]
    rest = dict(actors=[dict(id=x['id'], asset=x.get('asset')) for x in s.get('actors', []) if x['id'] not in ids], events=[dict(id=e['id'], t=e['t'], type=e['type']) for e in s.get('events') or [] if not near(e)],
        shots=[dict(id=c['id'], end=c['end'], action=c.get('action'), status=c.get('status')) for c in s['shots'] if c['id'] not in shots], overrides=[k for k in s.get('overrides') or {} if k.split('#')[0] not in ids], set=[i['id'] for i in st.get('items', []) if i['id'] not in ids])
    return dict(씬_관련_부분=out, 세트_관련_물건=[i for i in st.get('items', []) if i['id'] in ids], 이름만_적은_나머지={k: v for k, v in rest.items() if v})

def cuts(w):
    """편집본을 시각표로. 저장된 편집본이 없으면 모든 컷을 순서대로 이은 것이다."""
    film, saved = w['film'], w['film'].get('edit')
    e = saved or dict(clips=[dict(id=f'c{i + 1}', scene=a, shot=b) for i, (a, b) in enumerate((q, c['id']) for s in film['sequences'] for q in s['scenes'] for c in w['scenes'][q]['shots'])], over=[])
    t, at, rows = 0, {}, dict(clips=[], over=[]); r = lambda v: round(v, 2)
    for kind in ('clips', 'over'):
        for c in e.get(kind) or []:
            n = span(w['scenes'][c['scene']], c)[2]; a = t if kind == 'clips' else at[c['on']] + c['at']; rows[kind].append(dict(c, 시각=[r(a), r(a + n)]))
            if kind == 'clips': at[c['id']] = t; t += n
    if len(rows['clips']) > 120: rows['clips'] = [{k: c[k] for k in ('id', 'scene', 'shot', '시각')} for c in rows['clips']]
    more = {k: film[k] for k in ('sound', 'lines', 'ref') if film.get(k)}
    if len(more.get('lines', [])) > 80: more['lines'] = [[l['id'], l['t'], l['end'], l.get('who'), (l.get('text') or l.get('act') or '')[:40]] for l in more['lines'][:400]]
    return dict(길이=r(t), 저장됨=bool(saved), **rows, **more)

def talk(n):
    """노트에 달린 대화."""
    return n.get('msgs') or [*([dict(by='감독', text=n['text'])] if n.get('text') else []), *([dict(by=n.get('by', 'AI'), text=n['reply'])] if n.get('reply') else [])]
def near(notes, sid, a, b, skip=None):
    """구간에 걸린 다른 노트."""
    out = []
    for n in notes:
        r = n.get('range') or [n.get('t', 0)] * 2
        if n['id'] != skip and n.get('scene') == sid and n['status'] != 'done' and r[0] <= b + .25 and r[1] >= a - .25: out.append(dict(id=n['id'], t=n['t'], **({'range': n['range']} if n.get('range') else {}), object=n.get('object'), status=n['status'], 대화=[f"{m['by']}: {m['text']}" for m in talk(n)][-6:]))
    return out
