"""열린 스튜디오 화면과 바깥의 AI(Claude Code, Codex)를 잇는다.

화면은 /api/live 로 이어져 있고, 서버는 그 길로 "지금 보는 것을 알려 줘", "이 컷으로 가 줘"를 부탁한다.
AI가 부르는 도구는 모두 tool() 하나로 들어온다. 도구 설명은 mcp.py에 있다.
"""
import base64, json, threading, time, uuid
from pathlib import Path
from . import media
from .check import SLOTS
from .context import cuts, index, j, motions, moves, near, scene, talk
from .docs import LOCK, ROOT, Refused
from .jobs import GUIDE

class Pages:
    """열린 화면들. 마지막으로 만진 화면이 부탁을 받는다."""
    def __init__(self): self.cond, self.pages, self.waiting = threading.Condition(), {}, {}
    def join(self, page):
        with self.cond: self.pages[page] = dict(used=time.time(), queue=[]); self.cond.notify_all(); return self.pages[page]
    def leave(self, page, mine):
        with self.cond:
            if self.pages.get(page) is mine: del self.pages[page]
    def touch(self, page):
        with self.cond:
            if page in self.pages: self.pages[page]['used'] = time.time()
    def take(self, mine, wait):
        with self.cond:
            if not mine['queue']: self.cond.wait(wait)
            out, mine['queue'] = mine['queue'], []; return out
    def ready(self, wait=0):
        with self.cond: return self.cond.wait_for(lambda: self.pages, wait)
    def ask(self, do, timeout=30, **args):
        id = uuid.uuid4().hex; box = self.waiting[id] = dict(done=threading.Event())
        try:
            with self.cond:
                if not self.pages: raise Refused('스튜디오 화면이 열려 있지 않습니다')
                max(self.pages.values(), key=lambda p: p['used'])['queue'].append(dict(id=id, do=do, **args)); self.cond.notify_all()
            if not box['done'].wait(timeout): raise Refused('스튜디오 화면이 답하지 않습니다. 화면을 새로 고쳐 보세요')
            if box.get('error'): raise Refused(box['error'])
            return box.get('value') or {}
        finally: self.waiting.pop(id, None)
    def answer(self, d):
        box = self.waiting.get(d['id'])
        if box: box.update(value=d.get('value'), error=d.get('error')); box['done'].set()

def parse(ops):
    """value는 JSON 문자열로 온다. JSON이 아니면 글자 그대로 쓴다."""
    out = []
    for o in ops:
        op = dict(op=o.get('op'), path=o.get('path'))
        if op['op'] == 'set':
            v = o.get('value')
            if isinstance(v, str):
                try: v = json.loads(v)
                except ValueError:
                    if v.lstrip()[:1] in ('{', '['): raise Refused(f"{op['path']}의 value가 올바른 JSON이 아닙니다")
            op['value'] = v
        out.append(op)
    return out

def where(n):
    """노트가 가리키는 곳."""
    a, b = n.get('range') or (n.get('t', 0), None); return {'scene': n.get('scene'), 'shot': n.get('shot'), 'from': a, 'to': b, 'object': n.get('object'), 'point': n.get('point')}
def peek(pages, store, n):
    if not pages.ready(): return None
    try: return pages.ask('look', 20, film=store.film, **where(n))
    except Refused: return None
def expand(pages, store, ops):
    """카메라 워크를 부르거나(use) 컷에서 배우는(from) 값은 장면을 세워 봐야 알 수 있으므로 열린 화면이 실제 값으로 바꾼다."""
    at = [i for i, o in enumerate(ops) if o.get('op') == 'set' and isinstance(o.get('value'), dict) and (('use' in o['value'] and str(o['path']).endswith('/camera')) or ('from' in o['value'] and str(o['path']).startswith('move/')))]
    if not at or not pages.ready(): return ops
    new = pages.ask('expand', film=store.film, ops=[ops[i] for i in at])['ops']; out = list(ops)
    for i, o in zip(at, new): out[i] = o
    return out
def save(pages, store, ops, label, by):
    """저장하고, 열린 화면이 그 값으로 장면을 만들 수 있는지 확인한다. 안 되면 되돌린다."""
    with LOCK: shared = store.shared(store.plan(ops, ai=True)); changed = store.commit(ops, label, by, ai=True); rev = store.rev()
    if changed and pages.ready():
        try: pages.ask('check', film=store.film, scenes=sorted({d.split('/')[1] for d, v in changed.items() if v and d.startswith('scene/')} | set(shared))[:6])
        except Refused as e:
            with LOCK:
                if '만들 수 없' not in str(e) or store.rev() != rev: return changed   # 화면이 바쁘거나 그사이 다른 수정이 있었다
                store.step(True)
            raise Refused(f'{e} 그래서 되돌렸습니다')
    return changed

class Tools:
    def __init__(self, pages, film, show, films): self.pages, self.film, self.show, self.films = pages, film, show, films
    def call(self, name, a, by):
        f = getattr(self, 'do_' + name, None)
        if not f: raise Refused('없는 도구입니다')
        store, notes = self.film(); return f(store, notes, a, by)
    def page(self):
        """화면이 없으면 열고 기다린다."""
        if self.pages.ready(): return True
        return bool(self.show()) and self.pages.ready(12)

    def do_guide(self, store, notes, a, by):
        t = GUIDE.read_text(encoding='utf-8'); return dict(text=t[t.index('주소: `'):])   # 앞부분은 화면 안의 수정 AI에게 주는 답 형식

    def look(self, store, a, **kw):
        r = a.get('range'); return self.pages.ask('look', film=store.film, **{'scene': a.get('scene'), 'from': r[0] if r else None, 'to': r[1] if r else None, 'object': a.get('object'), 'times': (a.get('times') or [])[:4], 'picture': a.get('picture', True), **kw})
    def do_look(self, store, notes, a, by):
        w = store.all(); r = self.look(store, a) if self.page() else {}; m = r.get('moment')
        sid = m['scene'] if m else a.get('scene') or w['film']['sequences'][0]['scenes'][0]
        if sid not in w['scenes']: raise Refused(f"씬 {sid}이(가) 없습니다. 있는 씬: {', '.join(w['scenes'])}")
        out = dict(감독의_화면=r.get('view') or '화면이 열려 있지 않음', 잰_값=m, **scene(w, sid, None if a.get('full') else m), 편집본=cuts(w), 이곳의_노트=near(notes.all(), sid, m['from'], m['to']) if m else [],
            작품=dict(id=store.film, title=w['film'].get('title'), 씬들=[dict(id=s, title=w['scenes'][s].get('title'), **({'memo': w['scenes'][s]['memo']} if w['scenes'][s].get('memo') else {})) for q in w['film']['sequences'] for s in q['scenes'] if s in w['scenes']]), 남은_노트_수=sum(n['status'] != 'done' for n in notes.all()), 되돌릴_수정=store.labels()['undo'], 프롬프트가_오래된_컷=store.old())
        return dict(text=j(out), picture=r.get('picture'))

    def do_library(self, store, notes, a, by):
        w = store.all(); ids = a.get('ids') or []
        if not ids: return dict(text=j(dict(assets=index(w), sets={k: s.get('name') for k, s in w['sets'].items()}, moves=moves(w), motions=motions(w))))
        out = {}
        for i in ids:
            kind, _, id = i.partition('/') if '/' in i else ('asset', '', i); d = w.get(kind + 's', {}).get(id) if kind in ('asset', 'set', 'move', 'motion') else None
            out[i] = d or '없음'
        return dict(text=j(out))

    def do_edit(self, store, notes, a, by):
        ops, label = parse(a['ops']), str(a.get('label') or '수정')[:120]; open_ = self.page(); here = self.look(store, {}, picture=False)['view']['scene'] if open_ else None; ops = expand(self.pages, store, ops)
        with LOCK: plan = store.plan(ops, ai=True); shared = store.shared(plan)
        if not plan: return dict(text='이미 그 값입니다. 바뀐 것이 없습니다.')
        if shared and shared != [here] and not a.get('confirmed'):
            raise Refused(f"아직 저장하지 않았습니다. 이 수정은 여러 곳이 함께 쓰는 세트나 자산을 바꿔서 다음 씬이 모두 달라집니다: {', '.join(shared)}. 감독에게 물어보고, 그래도 좋다고 하면 confirmed를 true로 해서 다시 부르세요. 이 씬만 바꾸려면 overrides를 쓰세요.")
        changed = save(self.pages, store, ops, label, by); text = f"저장했습니다: {label}. 바뀐 문서: {', '.join(changed)}." + (f" 고친 편집본: {j(cuts(store.all()))}" if any('/edit' in o['path'] for o in ops) else '')
        if not open_: return dict(text=text + ' 스튜디오 화면이 닫혀 있어 결과 그림은 없습니다.')
        if not a.get('picture', True): return dict(text=text)
        r = self.look(store, a); m = r['moment']; paths = [str(o['path']) for o in ops]; mine = [o for o in m['objects'] if o.get('picked') or any(o['id'].split('#')[0] in p.split('/') for p in paths)]
        return dict(text=f"{text} 고친 뒤 잰 값: {j(dict(물체=mine, **({'카메라': m['camera']} if any('camera' in p for p in paths) else {})))}", picture=r['picture'])

    def do_media(self, store, notes, a, by):
        do = a.get('do', 'list')
        if do == 'add':
            p = Path(str(a.get('path', ''))).expanduser()
            if not p.is_absolute() or not p.is_file() or p.suffix.lower() not in media.KINDS: raise Refused('이 Mac에 있는 영상이나 소리 파일의 전체 경로를 주세요')
            id = media.start(store, p, a.get('name') or p.name, a.get('at'), bool(a.get('setup')), a.get('picture', True)); return dict(text=f'가져오는 중입니다 (job {id}). media의 list로 끝났는지 확인하세요.')
        if do == 'frame':
            t = float(a['t']); return dict(text=f'원본 영상 {t:g}초', picture=dict(data='data:image/jpeg;base64,' + base64.b64encode(media.shot(store, t)).decode(), frames=[dict(t=t, shot='원본')]))
        f = store.load('film'); return dict(text=j(dict(작품=dict(id=store.film, **{k: f.get(k) for k in ('title', 'width', 'height', 'fps')}), sound=f.get('sound') or [], ref=f.get('ref'), lines=f.get('lines') or [], 가져오는_중=[dict(job=k, **{x: v.get(x) for x in ('step', 'part', 'error', 'made')}) for k, v in media.JOBS.items() if not v['done'] or v['error']])))
    def do_video(self, store, notes, a, by):
        """만들어 둔 AI 영상. 타임라인에서 블로킹과 바꿔 볼 수 있다."""
        k = self.films.takes(store); do = a.get('do', 'list'); row = lambda t: dict(id=t['id'], scene=t['scene'], **{'from': t['from'], 'to': t['to']}, name=t.get('name'), model=t.get('model'), size=t.get('resolution'), status=t['status'], picked=bool(t.get('picked')), hidden=bool(t.get('hidden')))
        if do == 'list': return dict(text=j([row(t) for t in k.all()]))
        if do == 'add':
            p = Path(str(a.get('path', ''))).expanduser()
            if not p.is_absolute() or not p.is_file() or p.suffix.lower() not in media.KINDS: raise Refused('이 Mac에 있는 영상 파일의 전체 경로를 주세요')
            return dict(text='넣었습니다: ' + j(row(k.bring(p, a.get('name') or p.name, a.get('scene'), a.get('from') or 0, a.get('prompt') or ''))))
        if do not in ('pick', 'place', 'hide', 'show'): raise Refused('모르는 요청입니다')
        k.act(str(a.get('id')), do, a.get('from')); return dict(text=j(row(k.get(str(a['id'])))))
    def do_refs(self, store, notes, a, by):
        """인물·소품·배경의 참고 이미지 칸."""
        w = store.all(); do = a.get('do', 'list'); of = str(a.get('of') or ''); wear = a.get('look') or 'base'
        def card(path, d):
            k = d.get('kind', 'set'); one = lambda x: dict(look=x.get('look'), 있는_칸=sorted(x.get('images') or {}), 빈_칸=[s for s in SLOTS[k] if s not in (x.get('images') or {})], **({'element': x['element']} if x.get('element') else {}))
            return dict(of=path, name=d.get('name'), kind=k, tag=d.get('tag') or d['id'], base=one(d), **({'looks': [dict(id=l['id'], name=l.get('name'), **one(l)) for l in d['looks']]} if d.get('looks') else {}), **({'그_밖의_이미지': len(d['refs'])} if d.get('refs') else {}))
        if do == 'list' and not of:
            ids = [s for q in w['film']['sequences'] for s in q['scenes']]; used = {f"set/{w['scenes'][s].get('set')}" for s in ids if w['scenes'][s].get('set') != 'empty'} | {f"asset/{x['asset']}" for s in ids for x in w['scenes'][s].get('actors') or [] if x.get('asset')}
            return dict(text=j(dict(장면별_참고_사진=w['film'].get('referenceFrames', []), 이_작품에_나오는_것=[card(p, w[p.split('/')[0] + 's'][p.split('/')[1]]) for p in sorted(used)])))
        kind, _, id = of.partition('/'); d = w.get(kind + 's', {}).get(id) if kind in ('asset', 'set') else None
        if not d: raise Refused('of는 asset/<id> 또는 set/<id> 입니다. list로 확인하세요')
        if do == 'list': return dict(text=j(card(of, d)))
        slot = a.get('slot'); names = SLOTS[d.get('kind', 'set')]
        if slot not in names: raise Refused(f"slot은 {', '.join(names)} 중 하나입니다")
        if wear != 'base' and wear not in [l['id'] for l in d.get('looks') or []]: raise Refused(f'"{wear}" 모습이 없습니다. edit으로 {of}/looks/{wear}에 {{"name":"…","look":"…"}}를 먼저 만드세요')
        path = f"{of}/images/{slot}" if wear == 'base' else f'{of}/looks/{wear}/images/{slot}'; src = d if wear == 'base' else next(l for l in d['looks'] if l['id'] == wear); nm = d.get('name') or id
        if do == 'remove': store.commit([dict(op='remove', path=path)], f'{nm} {slot} 이미지 빼기', by); return dict(text='뺐습니다. undo로 되돌릴 수 있습니다')
        if do == 'show':
            f = (src.get('images') or {}).get(slot)
            if not f: raise Refused('빈 칸입니다')
            p = ROOT/'library/refs'/f; return dict(text=str(p), picture=dict(data=f"data:image/{p.suffix[1:].replace('jpg', 'jpeg')};base64," + base64.b64encode(p.read_bytes()).decode(), frames=[dict(t=0, shot=f'{nm} {slot}')]))
        p = Path(str(a.get('path', ''))).expanduser()
        if not p.is_absolute() or not p.is_file(): raise Refused('이 Mac에 있는 이미지 파일의 전체 경로를 주세요')
        file = media.image(id, p.read_bytes()); store.commit([dict(op='set', path=path, value=file)], f'{nm} {slot} 이미지', by); return dict(text=f'{nm}의 {slot} 칸에 넣었습니다. 감독의 화면에도 보입니다. 파일: {file}')
    def do_model(self, store, notes, a, by):
        """이 Mac에 있는 GLB 파일을 보관함에 넣는다."""
        from . import model
        p = Path(str(a.get('path', ''))).expanduser()
        if not p.is_absolute() or not p.is_file(): raise Refused('이 Mac에 있는 GLB 파일의 전체 경로를 주세요')
        id, doc = model.add(p.read_bytes(), a.get('name') or p.stem, a.get('kind') or 'prop', a.get('size'), a.get('yaw', 270), store.all()['assets'])
        store.commit([dict(op='set', path=f'asset/{id}', value=doc)], f"모델 {doc['name']} 넣기", by); return dict(text=f"보관함에 asset/{id}로 넣었습니다. 크기(앞뒤, 높이, 좌우 m): {doc['parts'][0]['size']}. 장면에는 edit으로 scene/<씬>/actors/<새 id>에 {{\"id\",\"asset\":\"{id}\",\"pos\"}}를 넣으세요")
    def do_films(self, store, notes, a, by):
        do = a.get('do', 'list')
        if do == 'list': return dict(text=j(dict(열린_작품=store.film, 작품들=self.films.list())))
        if do == 'new': id = self.films.new(a)['id']; return dict(text=f'새 작품 {id}을(를) 만들고 열었습니다. 빈 씬 s01 하나가 있습니다.')
        if a.get('id') not in [f['id'] for f in self.films.list()]: raise Refused('없는 작품입니다')
        self.films.set(film=a['id']); return dict(text=f"{a['id']} 작품을 열었습니다")

    def do_undo(self, store, notes, a, by):
        r = store.step(not a.get('redo')); return dict(text=f"{'다시 실행했습니다' if a.get('redo') else '되돌렸습니다'}: {r['label']}")

    def do_go(self, store, notes, a, by):
        if not self.page(): raise Refused('스튜디오 화면이 열려 있지 않습니다')
        return dict(text=j(self.pages.ask('go', film=store.film, **{k: a[k] for k in ('scene', 'shot', 't', 'range', 'play', 'free', 'select', 'cut') if k in a})['view']))

    def do_notes(self, store, notes, a, by):
        do = a.get('do', 'list')
        if do in ('reply', 'done'):
            if a.get('text'): notes.say(a['id'], a['text'], by, reply=str(a['text'])[:2000], by=by)
            if do == 'done': notes.patch(a['id'], status='done')
            return dict(text='노트에 답을 달았습니다' if do == 'reply' else '끝낸 것으로 표시했습니다')
        if do == 'add':
            if not str(a.get('text', '')).strip(): raise Refused('노트에 적을 말이 없습니다')
            if not self.page(): raise Refused('어느 순간의 노트인지 알 수 없습니다. 스튜디오 화면을 여세요')
            r = self.look(store, a); m, v = r['moment'], r['view']; ranged = m['to'] > m['from']
            n = notes.add(dict(scene=m['scene'], shot=m['shots'][0]['id'], t=m['from'], range=[m['from'], m['to']] if ranged else None, object=m.get('picked'), point=m.get('point'), text=a['text'], still=r['picture']['data'], camera=v.get('camera'), cut=None if a.get('scene') or a.get('range') else v.get('cut')))
            return dict(text=f"노트로 남겼습니다: {n['scene']} {n['shot']} {n.get('range') or n['t']}초 (id {n['id']})")
        return dict(text=j([dict(**{k: n[k] for k in ('id', 'scene', 'shot', 't', 'range', 'object', 'status') if n.get(k) is not None}, 대화=[f"{m['by']}: {m['text']}" for m in talk(n)]) for n in notes.all() if n['status'] != 'done']))
