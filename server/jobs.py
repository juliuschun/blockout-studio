"""노트와 AI 작업. 노트는 시각·컷·화면·카메라 값·클릭한 물체와 함께 저장된다."""
import base64, json, queue, threading, time, uuid
from . import editors
from .context import cuts, index, j, motions, moves, names, near, scene, talk
from .docs import LOCK, Refused, read, write

GUIDE = __import__('pathlib').Path(__file__).with_name('ai-guide.md')
FIELDS = ('scene', 'shot', 't', 'text', 'camera', 'object', 'point', 'range', 'kind', 'cut')

class Notes:
    def __init__(self, store, choose, peek=None, save=None, expand=None, lang=None):
        """peek(노트): 열린 화면에서 그 순간의 부품과 그림을 다시 재 온다. save(ops, 이름, 누가): 저장하고 화면에서 확인한다. expand(ops): 카메라 워크를 부른 값을 실제 카메라 값으로 바꾼다."""
        self.lang = lang or (lambda: 'ko'); self.expand = expand or (lambda ops: ops)
        self.store, self.choose, self.file = store, choose, store.dir/'notes.json'
        self.peek, self.save = peek or (lambda n: None), save or (lambda ops, label, by: store.commit(ops, label, by, ai=True))
        self.q, self.running, self.cancelled = queue.Queue(), {}, set()
        with LOCK:
            notes = self.all()
            for n in notes:
                if n['status'] in ('queued', 'running'): n.update(status='failed', reply='서버가 꺼지면서 멈췄습니다. 다시 시도하세요.')
            if notes: write(self.file, notes)
        for _ in range(2): threading.Thread(target=self.work, daemon=True).start()

    def all(self): return read(self.file, [])
    def rev(self):
        try: return str(self.file.stat().st_mtime_ns)
        except FileNotFoundError: return '0'
    def get(self, id):
        n = next((x for x in self.all() if x['id'] == id), None)
        if not n: raise Refused('노트를 찾지 못했습니다')
        return n
    def media(self, id, kind): return self.store.dir/'notes'/f'{id}.{kind}'

    def add(self, d):
        text = str(d.get('text', '')).strip()[:4000]
        n = {k: d.get(k) for k in FIELDS if d.get(k) is not None}
        n.update(id=uuid.uuid4().hex[:10], text=text, created=time.time(), status='open', msgs=[dict(by='감독', text=text, at=time.time())] if text else [], kind='request' if d.get('kind') == 'request' else 'note')
        for k, ext in (('still', 'jpg'), ('audio', 'webm')):
            if d.get(k):
                p = self.media(n['id'], ext); p.parent.mkdir(parents=True, exist_ok=True); p.write_bytes(base64.b64decode(d[k].split(',')[-1])); n[k] = True
        with LOCK: write(self.file, self.all() + [n])
        if n['kind'] == 'request': self.submit(n['id'])
        return n

    def patch(self, id, **kw):
        with LOCK:
            notes = self.all(); n = next((x for x in notes if x['id'] == id), None)
            if not n: raise Refused('노트를 찾지 못했습니다')
            n.update(kw); write(self.file, notes); return n

    def reword(self, id, text):
        """받아쓰기를 고친다."""
        msgs = self.get(id).get('msgs') or []; return self.patch(id, text=text, msgs=[dict(by='감독', text=text, at=time.time()), *msgs[1:]])
    def say(self, id, text, who='감독', **kw):
        """노트에 말을 잇는다."""
        text = str(text).strip()[:4000]
        if not text: raise Refused('할 말을 적어 주세요')
        with LOCK: n = self.get(id); return self.patch(id, msgs=[*talk(n), dict(by=who, text=text, at=time.time())], **({} if n['text'] else dict(text=text)), **kw)
    def ask(self, id, text):
        if self.get(id)['status'] in ('queued', 'running'): raise Refused('앞의 말을 아직 처리하고 있습니다. 끝나면 보내거나 먼저 멈추세요')
        self.say(id, text, status='open'); self.submit(id); return self.get(id)

    def remove(self, id):
        self.cancel(id)
        with LOCK: write(self.file, [n for n in self.all() if n['id'] != id])
        for ext in ('jpg', 'webm', 'now.jpg'): self.media(id, ext).unlink(missing_ok=True)

    def submit(self, id):
        n = next((x for x in self.all() if x['id'] == id), None)
        if not n or n['status'] in ('queued', 'running'): return
        if not talk(n): raise Refused('노트에 글이 없습니다. 받아쓰기가 안 된 녹음이면 내용을 적어 주세요')
        if talk(n)[-1]['by'] != '감독': self.say(id, 'Please try again' if self.lang() == 'en' else '다시 해 줘')
        self.cancelled.discard(id); self.patch(id, status='queued', kind='request', reply='', ops=None); self.q.put(id)

    def cancel(self, id):
        self.cancelled.add(id); p = self.running.get(id)
        if p: editors.stop(p)
        n = next((x for x in self.all() if x['id'] == id), None)
        if n and n['status'] in ('queued', 'running'): self.patch(id, status='open', reply='취소했습니다.')

    def confirm(self, id, yes):
        n = next((x for x in self.all() if x['id'] == id), None)
        if not n or n['status'] != 'confirm': raise Refused('확인할 수정이 없습니다')
        if not yes: self.say(id, '적용하지 않았습니다.', '스튜디오', status='open', reply='적용하지 않았습니다.', ops=None); return {}
        changed = self.save(n['ops'], talk(n)[0]['text'][:80], n.get('by', 'AI')); self.patch(id, status='done', ops=None); return changed

    def context(self, n, moment=None, frames=None):
        w = self.store.all(); sid = n.get('scene')
        if sid not in w['scenes']: raise Refused('노트가 가리키는 씬이 없습니다')
        full = w['scenes'][sid]; docs = scene(w, sid, moment); used = {a.get('asset') for a in full.get('actors', [])}; notes = self.all(); a, b = n.get('range') or [n.get('t', 0)] * 2
        recent = [dict(말=x['text'], 컷=x.get('shot'), 답=x.get('reply')) for x in notes if x.get('scene') == sid and x['status'] == 'done' and x['id'] != n['id']][-4:]
        where = {k: n[k] for k in ('scene', 'shot', 't', 'range', 'camera', 'object', 'point', 'cut') if n.get(k) is not None}; msgs = talk(n)
        film = {k: v for k, v in w['film'].items() if k not in ('edit', 'sound', 'lines', 'ref')}; part = lambda k: k.replace('_', ' ') + (' ' + sid if k.startswith('씬') else ''); told = lambda s: (s.get('title') or '') + (': ' + s['memo'] if s.get('memo') else ''); others = {k: told(s) for k, s in w['scenes'].items() if k != sid}; sets = {k: s.get('name') for k, s in w['sets'].items() if k != full.get('set')}; unit = '구간' if n.get('range') else '순간'
        return '\n\n'.join([GUIDE.read_text(encoding='utf-8'), f"# 지금 상태\n작품: {j(film)}\n편집본: {j(cuts(w))}", *(f"{part(k)}: {j(v)}" for k, v in docs.items()),
            f"다른 씬: {j(others)}\n다른 세트: {j(sets)}\n카메라 워크 모음: {j(moves(w))}\n실제 사람 동작: {j(motions(w))}", f"자산 이름(크기와 좌석이 필요하면 more): {j(names(w))}" if moment else f"자산 목록(크기는 길이·높이·폭 또는 키): {j(index(w, used))}", f"최근 수정: {j(recent)}\n이 구간의 다른 노트: {j(near(notes, sid, a, b, n['id']))}",
            f"# 감독이 가리킨 곳\n{j(where)}" + (f"\n그 {unit}을 화면에서 잰 값: {j(moment)}" if moment else '') + (f"\n그림에 담긴 시각: {j(frames)}" if frames else ''),
            *([f"# 지금까지의 대화\n" + '\n'.join(f"{m['by']}: {m['text']}" for m in msgs[:-1][-12:])] if len(msgs) > 1 else []), "# 답하는 말\n" + ('영어(English). reply와 새로 짓는 제목, 이름, 컷 내용을 영어로 쓰세요. 이미 있는 한국어 이름과 대사는 그대로 둡니다.' if self.lang() == 'en' else '한국어'), f"# 감독의 말\n<감독>\n{msgs[-1]['text']}\n</감독>"])

    def work(self):
        while True:
            id = self.q.get()
            try:
                if id not in self.cancelled: self.run(id)
            except Exception as e:
                if id in self.cancelled: continue
                try: self.patch(id, status='failed', reply=str(e) if isinstance(e, (Refused, editors.Failed)) else f'처리하지 못했습니다: {e}')
                except Refused: pass

    def run(self, id):
        which = self.choose(); label = editors.ALL[which].label if which else 'AI'; n = self.patch(id, status='running', by=label); began, extra, whole, tries = time.time(), '', False, 0
        done = lambda a, **kw: self.say(id, a['reply'] or ('Done.' if self.lang() == 'en' else '바꿨습니다.'), label, reply=a['reply'], seconds=round(time.time() - began), **kw)
        now = self.peek(n) or {}; still = self.media(id, 'jpg') if n.get('still') else None; fresh = None
        if now.get('picture'): fresh = still = self.media(id, 'now.jpg'); fresh.parent.mkdir(parents=True, exist_ok=True); fresh.write_bytes(base64.b64decode(now['picture']['data'].split(',')[-1]))
        try:
            while True:
                try:
                    a = editors.ask(which, self.context(n, None if whole else now.get('moment'), (now.get('picture') or {}).get('frames')) + extra, still, lambda p: self.running.__setitem__(id, p))
                    if id in self.cancelled: return
                    if a['kind'] == 'more' and not whole: whole = True; continue   # 추린 것으로 모자라면 씬 전체를 준다
                    if a['kind'] != 'edit' or not a['ops']: done(a, status='open', kind='note' if a['kind'] == 'note' else 'request'); return
                    a['ops'] = self.expand(a['ops']); shared = self.store.shared(self.store.plan(a['ops'], ai=True))
                    if shared and shared != [n['scene']]: done(a, status='confirm', ops=a['ops'], affects=shared); return
                    changed = self.save(a['ops'], talk(n)[-1]['text'][:80], label); done(a, status='done', changed=list(changed)); return
                except (Refused, ValueError) as e:
                    tries += 1
                    if tries > 1 or id in self.cancelled: raise
                    extra = f'\n\n# 앞선 답이 검사에서 거절되었습니다. 고쳐서 전체를 다시 답하세요.\n{e}'
                finally: self.running.pop(id, None)
        finally:
            if fresh: fresh.unlink(missing_ok=True)
