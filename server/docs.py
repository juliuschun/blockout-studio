"""문서(JSON) 저장소. 모든 수정은 ops 목록으로 들어와 검사를 거친 뒤 한 번에 저장되고, 되돌릴 수 있다.

주소: film/…, scene/<id>/…, set/<id>/…, asset/<id>/…   목록 안의 항목은 id로 찾고, 없으면 번호, "+"는 끝에 추가.
"""
import copy, hashlib, json, os, re, threading, time
from pathlib import Path
from . import check

ROOT = Path(__file__).resolve().parent.parent
LOCK = threading.RLock()
ID = re.compile(r'^[a-z0-9][a-z0-9-]{0,40}$')

class Refused(Exception):
    """사용자나 AI에게 그대로 보여 줄 이유."""

def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + f'.{os.getpid()}.{threading.get_ident()}.tmp')
    tmp.write_text(data if isinstance(data, str) else json.dumps(data, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    os.replace(tmp, path)

def read(path, default=None):
    try: return json.loads(path.read_text(encoding='utf-8'))
    except FileNotFoundError: return default

class Store:
    def __init__(self, film, root=ROOT):
        if not ID.match(film): raise Refused('작품 이름이 올바르지 않습니다')
        self.root, self.film = Path(root), film
        self.dir = self.root/'films'/film
        self.history = self.dir/'.history'

    def path(self, doc):
        kind, _, id = doc.partition('/')
        if kind == 'film' and not id: return self.dir/'film.json'
        if not ID.match(id): raise Refused(f'id는 영문 소문자, 숫자, - 만 쓸 수 있습니다: {id}')
        if kind == 'scene': return self.dir/'scenes'/f'{id}.json'
        if kind in ('set', 'asset', 'move', 'motion'): return self.root/'library'/f'{kind}s'/f'{id}.json'
        raise Refused(f'모르는 주소: {doc}')

    def load(self, doc): return read(self.path(doc))

    def all(self):
        with LOCK:
            f = lambda d: {p.stem: read(p) for p in sorted(d.glob('*.json'))}
            return dict(film=self.load('film'), scenes=f(self.dir/'scenes'), sets=f(self.root/'library/sets'), assets=f(self.root/'library/assets'), moves=f(self.root/'library/moves'), motions=f(self.root/'library/motions'))

    # ── 수정
    def plan(self, ops, ai=False):
        """ops를 적용한 새 문서들을 만든다. 저장하지 않는다. {주소: (이전, 이후)}"""
        docs = {}
        for op in ops:
            parts = [p for p in str(op.get('path', '')).strip('/').split('/') if p]
            n = 1 if parts[:1] == ['film'] else 2
            if len(parts) < n: raise Refused(f'주소가 짧습니다: {op.get("path")}')
            doc, rest = '/'.join(parts[:n]), parts[n:]
            if doc not in docs: before = self.load(doc); docs[doc] = [before, copy.deepcopy(before)]
            kind, value = op.get('op'), copy.deepcopy(op.get('value'))
            if kind not in ('set', 'remove'): raise Refused(f'모르는 동작: {kind}')
            if not rest:
                if kind == 'remove': docs[doc][1] = None; continue
                if not isinstance(value, dict): raise Refused(f'{doc} 전체 값은 객체여야 합니다')
                if n == 2: value['id'] = parts[1]
                docs[doc][1] = value; continue
            if docs[doc][1] is None: raise Refused(f'{doc} 문서가 없습니다')
            apply(docs[doc][1], rest, kind, value, op['path'])
        for before, after in docs.values(): tidy(after)
        self.follow(docs); stamp(docs)
        if ai: self.guard(docs)
        world = self.all()
        for doc, (_, after) in docs.items():
            kind, _, id = doc.partition('/')
            if kind == 'film': world['film'] = after
            elif after is None: world[kind + 's'].pop(id, None)
            else: world[kind + 's'][id] = after
        errors = check.world(world, [d for d in docs])
        if errors: raise Refused('\n'.join(errors[:12]))
        return {d: v for d, v in docs.items() if v[0] != v[1]}

    def follow(self, docs):
        """지운 씬의 참고 사진과 지운 컷을 편집본에서 함께 뺀다. 되돌리기도 한 번에 된다."""
        ids = lambda s: check.shots_of(s).keys() if isinstance(s, dict) else set()
        try:
            gone = {(d.split('/')[1], i) for d, (old, new) in docs.items() if d.startswith('scene/') and old for i in ids(old) - ids(new)}
            old, new = docs.get('film') or [self.load('film')] * 2
            removed = {d.split('/')[1] for d, (before, after) in docs.items()
                       if d.startswith('scene/') and before and after is None}
            frames = (new or {}).get('referenceFrames')
            if removed and isinstance(frames, list):
                kept = [f for f in frames if f.get('scene') not in removed]
                if len(kept) != len(frames):
                    new = dict(new, referenceFrames=kept)
                    docs['film'] = [old, new]
            if not (old or {}).get('edit') or not (new or {}).get('edit'): return
            e = new['edit']; keep = lambda c: (c['scene'], c['shot']) not in gone; clips = [c for c in e['clips'] if keep(c)]
            lost = {c['id'] for c in old['edit']['clips']} - {c['id'] for c in clips}; over = [c for c in e.get('over') or [] if keep(c) and c['on'] not in lost]
        except (KeyError, TypeError, AttributeError): return   # 모양이 틀리면 뒤의 검사가 이유를 알려 준다
        if len(clips) == len(e['clips']) and len(over) == len(e.get('over') or []): return
        new = copy.deepcopy(new); docs['film'] = [old, new]
        if clips: new['edit'].update(clips=clips, over=over)
        elif gone: del new['edit']

    def guard(self, docs):
        """확정한 컷은 AI가 바꾸지 못한다."""
        for doc, (before, after) in docs.items():
            if not doc.startswith('scene/') or not before: continue
            if after is None: raise Refused('AI는 씬을 지울 수 없습니다')
            now = {s['id']: s for s in after.get('shots', [])}; start = 0; nstart = {}; e = 0
            for s in after.get('shots', []): nstart[s['id']] = e; e = s.get('end', e)
            for s in before.get('shots', []):
                if s.get('status') == 'locked' and (now.get(s['id']) != s or nstart.get(s['id']) != start): raise Refused(f"확정한 컷 {s['id']}은(는) 바꿀 수 없습니다. 다른 컷만 고치세요")
                start = s['end']

    def commit(self, ops, label, by='사용자', ai=False):
        with LOCK:
            changes = self.plan(ops, ai)
            if not changes: return {}
            return self.keep(changes, label, by)

    def keep(self, changes, label, by):
        """바뀐 문서를 저장하고 내역에 한 줄 남긴다."""
        at = self.state()['at'] + 1
        for old in self.history.glob('*.json'):
            if old.stem.isdigit() and int(old.stem) >= at: old.unlink()
        write(self.history/f'{at:06d}.json', dict(label=label, by=by, time=time.time(), changes={d: dict(before=b, after=a) for d, (b, a) in changes.items()}))
        for d, (_, after) in changes.items(): self.put(d, after)
        write(self.history/'state.json', dict(at=at, top=at))
        return {d: a for d, (_, a) in changes.items()}

    def shared(self, plan):
        """세트나 자산을 고칠 때 함께 바뀌는 씬."""
        w = self.all(); return sorted({s for d, (before, _) in plan.items() if before and d.split('/')[0] in ('set', 'asset') for s in check.users(w, d)})

    def put(self, doc, value):
        p = self.path(doc)
        if value is None: p.unlink(missing_ok=True)
        else: write(p, value)

    def state(self): return read(self.history/'state.json', dict(at=0, top=0))
    def labels(self):
        s = self.state(); g = lambda n: (read(self.history/f'{n:06d}.json') or {}).get('label') if n else None
        return dict(undo=g(s['at']), redo=g(s['at'] + 1) if s['top'] > s['at'] else None, at=s['at'], rev=self.rev(), old=self.old())
    def old(self):
        """프롬프트를 쓴 뒤에 장면이 바뀐 컷."""
        out = []
        for p in sorted((self.dir/'scenes').glob('*.json')):
            s = read(p) or {}
            for x in (s.get('shots') or []) + (s.get('takes') or []):
                if x.get('prompt') and x.get('promptOf') and x['promptOf'] != sign(s, x): out.append(f'{p.stem}/{x["id"]}')
        return out
    def rev(self):
        """저장할 때마다 달라지는 값. 화면이 새로 읽을 때를 안다."""
        try: return str((self.history/'state.json').stat().st_mtime_ns)
        except FileNotFoundError: return '0'

    def step(self, back):
        with LOCK:
            s = self.state(); n = s['at'] if back else s['at'] + 1
            if n < 1 or n > s['top']: raise Refused('되돌릴 것이 없습니다' if back else '다시 실행할 것이 없습니다')
            h = read(self.history/f'{n:06d}.json'); src, dst = ('after', 'before') if back else ('before', 'after')
            for d, c in h['changes'].items():
                if self.load(d) != c[src]: raise Refused(f'{d} 파일이 화면 밖에서 바뀌어 되돌릴 수 없습니다')
            for d, c in h['changes'].items(): self.put(d, c[dst])
            write(self.history/'state.json', dict(at=n - 1 if back else n, top=s['top']))
            return dict(label=h['label'], changed={d: c[dst] for d, c in h['changes'].items()})

    def log(self, limit=60):
        """수정 내역. 새것이 먼저다. 카메라는 전과 뒤의 값을, 나머지는 바뀐 문서의 주소만 준다."""
        with LOCK:
            s = self.state(); rows = []
            for n in range(s['top'], max(0, s['top'] - limit), -1):
                h = read(self.history/f'{n:06d}.json')
                if h: cams, docs = summary(h['changes']); rows.append(dict(n=n, label=h['label'], by=h['by'], time=h['time'], cams=cams[:8], count=len(cams), docs=docs))
            return dict(at=s['at'], rows=rows)

    def restore(self, n, label):
        """작품 전체를 n번째 수정 직후로. 되돌린 일도 새 수정으로 남겨서 내역이 지워지지 않는다."""
        with LOCK:
            at = self.state()['at']; docs = {}
            if not 0 <= n < at: raise Refused('되돌릴 것이 없습니다')
            for i in range(at, n, -1):
                h = read(self.history/f'{i:06d}.json')
                if not h: raise Refused('수정 내역이 끊겨 있어 되돌릴 수 없습니다')
                for d, c in h['changes'].items():
                    if d not in docs: now = self.load(d); docs[d] = [now, now]
                    if docs[d][1] != c['after']: raise Refused(f'{d} 파일이 화면 밖에서 바뀌어 되돌릴 수 없습니다')
                    docs[d][1] = c['before']
            changes = {d: v for d, v in docs.items() if v[0] != v[1]}
            return self.keep(changes, label, '사용자') if changes else {}

def summary(changes):
    """(카메라가 바뀐 컷들, 그 밖에 바뀐 문서들)"""
    cams, docs = [], []
    for d, c in changes.items():
        a, b = c['before'], c['after']
        if not (d.startswith('scene/') and a and b): docs.append(d); continue
        bare = lambda s: {**s, **{k: [{**x, 'camera': None} for x in s.get(k) or []] for k in ('shots', 'takes')}}
        for k in ('shots', 'takes'):
            was = {x['id']: x.get('camera') for x in a.get(k) or []}
            cams += [dict(scene=d[6:], dir=k, shot=x['id'], before=was[x['id']], after=x.get('camera')) for x in b.get(k) or [] if x['id'] in was and was[x['id']] != x.get('camera')]
        if bare(a) != bare(b): docs.append(d)
    return cams, docs

def sign(s, x):
    """컷의 프롬프트가 기대는 값의 지문. 카메라, 길이, 내용, 배경, 빛, 그 시각의 배우와 사건."""
    a, b = check.shots_of(s)[x['id']]; near = lambda k: a - 1 <= k.get('t', 0) <= b + 1
    cast = [[c.get('id'), c.get('asset'), c.get('wear'), None if c.get('keys') else [c.get('pos'), c.get('yaw')], [k for k in c.get('keys') or [] if near(k)], [k for k in c.get('actions') or [] if near(k)]] for c in s.get('actors') or []]
    v = [round(b - a, 2), x.get('action'), x.get('camera'), s.get('set'), s.get('setWear'), s.get('light'), cast, [e for e in s.get('events') or [] if near(e)]]
    return hashlib.sha1(json.dumps(v, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:10]

def stamp(docs):
    """프롬프트를 쓰거나 고친 컷에 그때의 지문을 남긴다. 지문은 밖에서 적지 못한다."""
    for d, (old, new) in docs.items():
        if not d.startswith('scene/') or not isinstance(new, dict): continue
        try:
            was = {x['id']: x for x in ((old or {}).get('shots') or []) + ((old or {}).get('takes') or [])}
            for x in (new.get('shots') or []) + (new.get('takes') or []):
                p = was.get(x['id'], {}); had = p.get('promptOf')
                if not x.get('prompt'): x.pop('promptOf', None)
                elif x['prompt'] != p.get('prompt') or x.get('promptOf') == 'now': x['promptOf'] = sign(new, x)
                elif had: x['promptOf'] = had
                else: x.pop('promptOf', None)
        except (KeyError, TypeError, AttributeError): pass   # 모양이 틀리면 뒤의 검사가 이유를 알려 준다

def find(node, key, path, append=False):
    if isinstance(node, list):
        for i, x in enumerate(node):
            if isinstance(x, dict) and x.get('id') == key: return i
        if key.isdigit() and int(key) < len(node): return int(key)
        if append: return None
        raise Refused(f'{path}: "{key}" 항목이 없습니다')
    if isinstance(node, dict): return key
    raise Refused(f'{path}: "{key}"에 들어갈 수 없습니다')

def apply(doc, rest, kind, value, path):
    node = doc
    for key in rest[:-1]:
        k = find(node, key, path)
        if isinstance(node, dict) and k not in node:
            if kind == 'remove': return
            node[k] = [] if k in ('actors', 'events', 'keys', 'actions', 'items', 'takes', 'clips', 'over', 'sound', 'lines', 'referenceFrames', 'details', 'looks', 'poses') else {}
        node = node[k]
    key = rest[-1]; k = None if key == '+' and isinstance(node, list) else find(node, key, path, append=kind == 'set')
    if kind == 'remove': node.pop(k, None) if isinstance(node, dict) else node.pop(k); return
    if isinstance(node, list):
        if k is None:
            if isinstance(value, dict) and key != '+' and not key.isdigit(): value.setdefault('id', key)
            node.append(value)
        else: node[k] = value
    else: node[k] = value

def tidy(doc):
    """시간순 목록은 늘 정렬해 둔다."""
    if not isinstance(doc, dict): return
    try:
        if isinstance(doc.get('lines'), list): doc['lines'].sort(key=lambda x: x['t'])
        if isinstance(doc.get('details'), list): doc['details'].sort(key=lambda x: (x['t'], x['end']))
        if isinstance(doc.get('shots'), list): doc['shots'].sort(key=lambda s: s['end'])
        for a in (doc.get('actors') or []) + (doc.get('items') or []):
            for k in ('keys', 'actions'):
                if a.get(k): a[k].sort(key=lambda x: x['t'])
        for s in (doc.get('shots') or []) + (doc.get('takes') or []):
            if s.get('camera', {}).get('keys'): s['camera']['keys'].sort(key=lambda x: x.get('at', 0))
    except (KeyError, TypeError, AttributeError): pass   # 모양이 틀리면 뒤의 검사가 이유를 알려 준다
