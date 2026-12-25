"""이 Mac 안(127.0.0.1)에서만 열리는 편집 서버. 파이썬 표준 기능만 쓴다."""
import argparse, base64, hashlib, json, mimetypes, os, re, select, shutil, socket, subprocess as sp, sys, threading, time, uuid, webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit
from . import check, editors, export, media, takes, voice
from .connect import Connect
from .docs import ID, LOCK, ROOT, Refused, Store, read, write
from .jobs import Notes
from .live import Pages, Tools, expand, peek, save

PORT = 8771
SETTINGS = ROOT/'.studio/settings.json'
def mother():
    """이 Mac에서 쓰는 언어. ko, en 또는 모르면 None."""
    if sys.platform != 'darwin': return None
    try: m = re.search(r'[a-z]{2}', sp.run(['defaults', 'read', '-g', 'AppleLanguages'], capture_output=True, text=True, timeout=3).stdout)
    except (OSError, sp.SubprocessError): return None
    return m and ('ko' if m[0] == 'ko' else 'en')
CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"

def fixed(path): return path.startswith(('/sound/', '/ref/', '/models/', '/ai/'))   # 이름이 파일마다 달라 내용이 바뀌지 않는다

class Studio:
    def __init__(self):
        self.settings = read(SETTINGS, {}); self.films, self.made = {}, {}; self.found, self.checked = {}, 0; self.url, self.quiet, self.build = '', False, ''; self.link = Connect(); self.lang = self.settings.get('lang') or mother()   # 화면과 답의 언어. 모르면 첫 화면이 열릴 때 브라우저를 따른다
        self.pages = Pages(); self.tools = Tools(self.pages, self.film, self.show, self)
    def voice(self):
        """받아쓰기 방식. 키가 있는지만 알려 주고 키는 내보내지 않는다."""
        have = dict(openai=bool(voice.key() and voice.tool('ffmpeg')), whisper=voice.ready()); use = self.settings.get('voice')
        return dict(**have, use=use if use == 'browser' or have.get(use) else 'whisper' if have['whisper'] else None)
    def show(self):
        return not self.quiet and show(self.url)
    def set(self, **kw):
        with LOCK: self.settings.update(kw); write(SETTINGS, self.settings)
    def list(self):
        """작품 목록. 마지막에 고친 것이 위로."""
        out = []
        for p in (ROOT/'films').glob('*/film.json'):
            f = read(p) or {}; ids = [s for q in f.get('sequences') or [] for s in q.get('scenes') or []]; docs = [p, *(p.parent/'scenes'/f'{s}.json' for s in ids)]; scenes = [read(d) or {} for d in docs[1:]]
            out.append(dict(id=p.parent.name, title=f.get('title') or p.parent.name, scenes=len(ids), seconds=round(sum((s.get('shots') or [{}])[-1].get('end', 0) for s in scenes), 1), time=max(d.stat().st_mtime for d in docs if d.exists()), ref=bool(f.get('ref'))))
        return sorted(out, key=lambda f: -f['time'])
    def new(self, d):
        """빈 작품을 만들고 연다. 폴더 이름은 제목에서 알아서 짓는다."""
        en = self.lang == 'en'; title = str(d.get('title') or '').strip()[:120] or ('New film' if en else '새 작품'); w, h = (int(d.get(k) or v) for k, v in (('width', 1280), ('height', 720)))
        with LOCK:
            taken = lambda i: (ROOT/'films'/i).exists(); id = d.get('id')
            if id:
                if not ID.match(id) or taken(id): raise Refused('작품 폴더 이름은 영문 소문자, 숫자, - 로 새로 지어 주세요')
            else:
                base = re.sub(r'[^a-z0-9]+', '-', title.lower()).strip('-')[:30].strip('-'); base = base if len(base) > 2 else 'film'; id, n = base, 2
                while taken(id): id, n = f'{base}-{n}', n + 1
            film = dict(id=id, title=title, fps=24, width=w, height=h, look='', sequences=[dict(id='q1', title='Sequence 1' if en else '시퀀스 1', scenes=['s01'])])
            scene = dict(id='s01', title='First scene' if en else '첫 씬', set='empty', actors=[], events=[], shots=[dict(id='s1', end=4, action='', status='draft', camera=dict(target=[0, 1.2, 0], move='pan', keys=[dict(at=0, distance=7, azimuth=20, elevation=10, lens=35)]))])
            why = check.world(dict(Store('sample').all(), film=film, scenes=dict(s01=scene)), ['film', 'scene/s01'])
            if why: raise Refused('\n'.join(why))
            write(ROOT/'films'/id/'scenes/s01.json', scene); write(ROOT/'films'/id/'film.json', film); self.set(film=id)
        return dict(id=id)
    def film(self, id=None):
        with LOCK:
            ids = [f['id'] for f in self.list()]
            id = id or self.settings.get('film')
            if id not in ids: id = ids[0]
            if id not in self.films: s = Store(id); self.films[id] = (s, Notes(s, self.editor, lambda n: peek(self.pages, s, n), lambda ops, label, by: save(self.pages, s, ops, label, by), lambda ops: expand(self.pages, s, ops), lambda: self.lang))
            return self.films[id]
    def takes(self, store):
        with LOCK: 
            if store.film not in self.made: self.made[store.film] = takes.Takes(store)
            return self.made[store.film]
    def editors(self):
        if time.time() - self.checked > 60: self.found, self.checked = editors.installed(), time.time()
        return self.found
    def editor(self):
        f = self.editors(); want = self.settings.get('editor')
        return want if want in f else next(iter(f), None)
    def state(self, id=None):
        s, n = self.film(id); w = s.all(); k = self.takes(s)
        return dict(**w, cuts=True, home=tilde(ROOT/'films'), id=s.film, films=self.list(), notes=n.all(), history=s.labels(), noteRev=n.rev(), takes=k.all(), takeRev=k.rev(), editors=[dict(id=k, label=editors.ALL[k].label) for k in self.editors()], editor=self.editor(), voice=self.voice(), ffmpeg=bool(voice.tool('ffmpeg')), mac=sys.platform == 'darwin')

def tilde(p):
    """화면에 보일 짧은 위치."""
    try: return '~/' + str(p.relative_to(Path.home()))
    except ValueError: return str(p)

S = Studio()

class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def log_message(self, *a): pass
    def send(self, code, body=b'', kind='application/json; charset=utf-8', extra=()):
        if not isinstance(body, bytes): body = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code)
        for k, v in (('Content-Type', kind), ('Content-Length', str(len(body))), ('Cache-Control', 'no-store'), ('X-Content-Type-Options', 'nosniff'), ('Content-Security-Policy', CSP), ('Referrer-Policy', 'no-referrer'), *extra): self.send_header(k, v)
        self.end_headers()
        if self.command != 'HEAD': self.wfile.write(body)
    def local(self):
        """다른 웹사이트가 이 서버를 부르지 못하게 한다."""
        host = self.headers.get('Host', ''); port = self.server.server_port
        if host not in (f'127.0.0.1:{port}', f'localhost:{port}'): return False
        o = self.headers.get('Origin'); return o is None or o in (f'http://127.0.0.1:{port}', f'http://localhost:{port}')
    def own(self):
        """스튜디오 화면이나 이 Mac의 프로그램이 부른 것만 통과. 다른 사이트는 X-Studio 머리말을 붙일 수 없다."""
        return self.local() and self.headers.get('X-Studio') == '1' and self.headers.get('Sec-Fetch-Site', 'same-origin') == 'same-origin'
    def stream(self, kind):
        """끝을 정하지 않고 이어서 보내는 답."""
        self.close_connection = True; self.send_response(200)
        for k, v in (('Content-Type', kind), ('Cache-Control', 'no-store'), ('X-Content-Type-Options', 'nosniff'), ('Connection', 'close')): self.send_header(k, v)
        self.end_headers()
    def gone(self):
        try: return bool(select.select([self.connection], [], [], 0)[0]) and not self.connection.recv(1, socket.MSG_PEEK)
        except OSError: return True
    def live(self, page):
        """열린 화면에 바뀐 것과 부탁을 바로 알린다."""
        self.stream('text/event-stream; charset=utf-8'); mine = S.pages.join(page); told = None
        try:
            while not self.gone():
                store, notes = S.film(); now = dict(film=store.film, rev=store.rev(), notes=notes.rev(), takes=S.takes(store).rev(), build=S.build); asks = S.pages.take(mine, 0 if told != now else .25)
                if asks or told != now: self.wfile.write(f'data: {json.dumps(dict(**now, asks=asks), ensure_ascii=False)}\n\n'.encode()); self.wfile.flush(); told = now
        finally: S.pages.leave(page, mine)
    def do_HEAD(self): self.do_GET()
    def do_GET(self):
        path = unquote(urlsplit(self.path).path)
        if not self.local() or (path != '/' and self.headers.get('Sec-Fetch-Site', 'same-origin') not in ('same-origin', 'none')): return self.send(403, dict(error='허용하지 않는 요청'))
        try:
            if path == '/api/state': return self.send(200, S.state())
            if path == '/api/notes': s, n = S.film(); return self.send(200, dict(noteRev=n.rev(), notes=n.all()))
            m = re.match(r'^/api/live/([0-9a-f]{8,32})$', path)
            if m and self.command == 'GET': return self.live(m[1])
            m = re.match(r'^/api/bake/([a-z0-9-]+)$', path)
            if m: b = read(S.film()[0].dir/'.bake'/f'{m[1]}.json'); return self.send(200, b or {})
            m = re.match(r'^/media/([0-9a-f]{10})\.(jpg|webm)$', path)
            if m: return self.file(S.film()[1].media(m[1], m[2]), S.film()[0].dir/'notes')
            m = re.match(r'^/(sound|ref)/([a-z0-9-]+\.(?:wav|json|mp4))$', path)
            if m: s = S.film()[0]; return self.file(media.find(s, m[2]), s.dir/m[1])
            m = re.match(r'^/api/media/([0-9a-f]{12})$', path)
            if m: j = media.JOBS.get(m[1]); return self.send(200, j) if j else self.send(404, dict(error='가져오기가 끊겼습니다. 다시 해 주세요'))
            m = re.match(r'^/ai/([a-z0-9-]+)/([0-9a-f]{10}(?:\.ref|\.view)?\.mp4)$', path)
            if m: k = S.takes(S.film(m[1])[0]); return self.file(k.media(m[2]), k.dir)
            if path == '/api/takes': k = S.takes(S.film()[0]); return self.send(200, dict(takeRev=k.rev(), takes=k.all()))
            if path.startswith('/exports/'): return self.file(ROOT/path[1:], ROOT/'exports')
            if path.startswith('/models/'): return self.file(ROOT/'library'/path[1:], ROOT/'library/models')
            if path.startswith('/motions/'): return self.file(ROOT/'library'/path[1:], ROOT/'library/motions')
            if path.startswith('/refs/'): return self.file(ROOT/'library'/path[1:], ROOT/'library/refs')
            if path == '/': return self.page()
            return self.file(ROOT/'web'/path.strip('/'), ROOT/'web')
        except Refused as e: self.send(400, dict(error=str(e)))
        except (BrokenPipeError, ConnectionResetError): pass
    def page(self):
        """첫 화면에 쓸 언어를 적어 보낸다."""
        want = self.headers.get('Accept-Language')
        if want and not S.lang: S.lang = 'ko' if want.lower().startswith('ko') else 'en'
        self.send(200, (ROOT/'web/index.html').read_bytes().replace(b'<html lang="ko">', b'<html lang="ko" data-lang="%s">' % (S.lang or 'ko').encode(), 1), 'text/html; charset=utf-8')
    def file(self, p, base):
        p = p.resolve()
        if base.resolve() not in p.parents or not p.is_file(): return self.send(404, dict(error='없는 파일'))
        kind = {'.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json'}.get(p.suffix) or mimetypes.guess_type(p.name)[0] or 'application/octet-stream'
        size = p.stat().st_size; r = re.match(r'bytes=(\d+)-(\d*)$', self.headers.get('Range', ''))
        if r and int(r[1]) < size:   # 긴 소리와 영상은 달라는 곳만 읽는다
            a = int(r[1]); b = min(int(r[2] or size - 1), size - 1); self.pour(p, 206, a, b - a + 1, kind, [('Content-Range', f'bytes {a}-{b}/{size}')])
        else: self.pour(p, 200, 0, size, kind)
    def pour(self, p, code, at, left, kind, extra=()):
        self.send_response(code)
        for k, v in (('Content-Type', kind), ('Content-Length', str(left)), ('Accept-Ranges', 'bytes'), ('Cache-Control', 'private, max-age=31536000, immutable' if kind.startswith(('audio/', 'video/')) and fixed(self.path) else 'no-store'), ('X-Content-Type-Options', 'nosniff'), ('Content-Security-Policy', CSP), ('Referrer-Policy', 'no-referrer'), *extra): self.send_header(k, v)
        self.end_headers()
        if self.command == 'HEAD': return
        with p.open('rb') as f:
            f.seek(at)
            while left > 0:
                b = f.read(min(left, 1 << 18))
                if not b: self.close_connection = True; return
                self.wfile.write(b); left -= len(b)
    def take(self, size):
        """소리나 영상 파일을 받아 뒤에서 바꾼다. 수백 MB여도 메모리에 다 올리지 않는다."""
        q = {k: v[0] for k, v in parse_qs(urlsplit(self.path).query).items()}; name = q.get('name', ''); kind = Path(name).suffix.lower(); store = S.film()[0]
        if kind not in media.KINDS or not 0 < size <= 4_000_000_000: self.close_connection = True; return self.send(400, dict(error='넣을 수 있는 파일: MP4, MOV, WAV, MP3, M4A 같은 영상과 소리 (4GB까지)'))
        tmp = ROOT/'.studio/tmp'/f'{uuid.uuid4().hex}{kind}'; tmp.parent.mkdir(parents=True, exist_ok=True)
        try:
            with tmp.open('wb') as f:
                while size > 0:
                    b = self.rfile.read(min(size, 1 << 20))
                    if not b: raise ConnectionResetError
                    f.write(b); size -= len(b)
            if q.get('take'):   # 밖에서 만든 AI 영상
                try: made = S.takes(store).bring(tmp, name, q['take'], q.get('at') or 0)
                finally: tmp.unlink(missing_ok=True)
                return self.send(200, dict(take=made))
            id = media.start(store, tmp, name, q.get('at'), q.get('setup') == '1', q.get('picture') != '0', temp=True)
        except BaseException: tmp.unlink(missing_ok=True); raise
        self.send(200, dict(id=id))
    def do_POST(self):
        size = int(self.headers.get('Content-Length') or 0)
        if self.own() and urlsplit(self.path).path == '/api/media':
            try: return self.take(size)
            except Refused as e: return self.send(400, dict(error=str(e)))
            except (BrokenPipeError, ConnectionResetError): self.close_connection = True; return
            except (ValueError, OSError) as e: self.close_connection = True; return self.send(400, dict(error=f'파일을 받지 못했습니다: {e}'))
        if not self.own() or size > 140_000_000:
            if size < 1_000_000: self.rfile.read(size)
            self.close_connection = True; return self.send(403, dict(error='허용하지 않는 요청'))
        raw = self.rfile.read(size); path = urlsplit(self.path).path
        try:
            m = re.match(r'^/api/export/([0-9a-f]{12})/frame$', path)
            if m: export.frame(m[1], raw); return self.send(200, {})
            if path in ('/api/transcribe', '/api/transcribe/split'):
                w = S.film()[0].all(); names = [a.get('name') or k for k, a in w['assets'].items() if a.get('kind') == 'person'] + [s.get('name', '') for s in w['sets'].values()]
                return self.send(200, dict(segments=voice.transcribe(raw, names, S.voice()['use'], path.endswith('/split'), S.lang or 'ko')))
            self.send(200, self.api(path, json.loads(raw or b'{}')))
        except Refused as e: self.send(400, dict(error=str(e)))
        except (KeyError, ValueError, TypeError) as e: self.send(400, dict(error=f'요청을 읽지 못했습니다: {e}'))
        except (BrokenPipeError, ConnectionResetError): pass
        except Exception as e: self.send(500, dict(error=f'서버 오류: {e}'))
    def api(self, path, d):
        if path == '/api/hello': return dict(studio=str(ROOT))
        if path == '/api/ai': return S.tools.call(str(d['tool']), d.get('args') or {}, str(d.get('by') or 'AI')[:40])
        if path == '/api/touch': S.pages.touch(d['page']); return {}
        if path == '/api/answer': S.pages.answer(d); return {}
        store, notes = S.film(d.get('film')); base = ROOT/'exports'/store.film
        if path == '/api/edit': return dict(changed=store.commit(d['ops'], str(d.get('label', '수정'))[:120]), history=store.labels())
        if path in ('/api/undo', '/api/redo'): r = store.step(path == '/api/undo'); return dict(**r, history=store.labels())
        if path == '/api/history': return store.log(min(2000, max(1, int(d.get('limit', 60)))))
        if path == '/api/restore': return dict(changed=store.restore(int(d['n']), str(d.get('label', '되돌리기'))[:120]), history=store.labels())
        if path == '/api/note': return notes.add(d)
        if path == '/api/note/text': return notes.reword(d['id'], str(d['text'])[:4000])
        if path == '/api/note/say': return notes.ask(d['id'], d['text'])
        if path == '/api/note/apply': [notes.submit(i) for i in d['ids']]; return {}
        if path == '/api/note/cancel': notes.cancel(d['id']); return {}
        if path == '/api/note/done': return notes.patch(d['id'], status='done')
        if path == '/api/note/remove': notes.remove(d['id']); return {}
        if path == '/api/note/confirm': return dict(changed=notes.confirm(d['id'], bool(d['yes'])))
        if path == '/api/voice':
            if d.get('forget'): voice.forget()
            if d.get('key'): voice.keep(d['key']); S.set(voice='openai')
            if d.get('use') in ('openai', 'whisper', 'browser'): S.set(voice=d['use'])
            return S.voice()
        if path == '/api/connect':   # 설치, 로그인, 로그아웃. 고른 뒤의 상태를 돌려준다
            if d.get('do'): S.link.do(str(d.get('id')), d['do'], d.get('how') or 'plan')
            S.checked = 0; return S.link.state(bool(d.get('fresh')))
        if path.startswith('/api/take/'):   # AI 영상. 크레딧은 make에서만 나간다
            k, do = S.takes(store), path[10:]
            if do == 'account':
                if d.get('login'): takes.ACCOUNT.login()
                return takes.ACCOUNT.state(bool(d.get('fresh')))
            if do == 'quote': return k.quote(d)
            if do == 'make': return k.make(str(d['id']), d['credits'])
            if do == 'revise':
                try: return k.revise(S.editor(), str(d.get('body') or '')[:takes.LIMIT], d.get('wish'), d.get('id'), S.lang)
                except editors.Failed as e: raise Refused(str(e)) from None
            return dict(takes=k.act(str(d['id']), do, d.get('from')))
        if path == '/api/lang':
            if d['lang'] not in ('ko', 'en'): raise Refused('모르는 언어입니다')
            S.lang = d['lang']; S.set(lang=S.lang); return {}
        if path == '/api/editor':
            if d['editor'] not in editors.ALL: raise Refused('모르는 AI입니다')
            S.set(editor=d['editor']); return {}
        if path == '/api/film':
            if d.get('open'): S.film(d['open']); S.set(film=d['open']); return {}
            return S.new(d)
        if path == '/api/bake':
            if not ID.match(d['scene']): raise Refused('씬 이름이 올바르지 않습니다')
            write(store.dir/'.bake'/f"{d['scene']}.json", dict(fingerprint=str(d['fingerprint']), tracks=d['tracks'])); return {}
        if path == '/api/motion':   # BVH 모션 파일 넣기
            from . import motion
            try: text = base64.b64decode(d['data'].split(',', 1)[1]).decode('utf-8', 'replace'); rows, about = motion.convert(text, float(d.get('start') or 0), float(d['end']) if d.get('end') else None, bool(d.get('loop')))
            except (ValueError, IndexError, KeyError, ZeroDivisionError): raise Refused('BVH 파일을 읽지 못했습니다') from None
            name = str(d.get('name') or '새 동작').strip()[:80]; base = re.sub(r'[^a-z0-9]+', '-', name.lower()).strip('-')[:30] or 'motion'; have = store.all()['motions']; id, n = base, 2
            while id in have or store.path(f'motion/{id}').with_suffix('.bin').exists(): id, n = f'{base}-{n}', n + 1
            about.pop('used'); about.pop('top'); p = store.path(f'motion/{id}').with_suffix('.bin'); p.parent.mkdir(parents=True, exist_ok=True); p.write_bytes(motion.pack(rows))
            return dict(id=id, changed=store.commit([dict(op='set', path=f'motion/{id}', value=dict(name=name, tags=['내가 넣은 것'], **about, source=str(d.get('file') or '')[:200]))], f'동작 {name} 넣기'), history=store.labels())
        if path == '/api/model':   # 바깥에서 만든 3D 모델
            from . import model
            id, doc = model.add(base64.b64decode(d['data'].split(',', 1)[1]), d.get('name'), d.get('kind') or 'prop', float(d['size']) if d.get('size') else None, float(d.get('yaw', 270)), store.all()['assets'])
            return dict(id=id, asset=doc, changed=store.commit([dict(op='set', path=f'asset/{id}', value=doc)], f"모델 {doc['name']} 넣기"), history=store.labels())
        if path == '/api/ref':   # 참고 이미지
            return dict(file=media.image(d['of'], base64.b64decode(d['data'].split(',', 1)[1])))
        if path == '/api/export/start': return dict(id=export.start(base, d, lambda: media.mix(store, d.get('sound') or [], float(d['seconds']))))
        if path == '/api/export/finish': p = export.finish(d['id']); return dict(url='/' + str(p.relative_to(ROOT)), path=str(p))
        if path == '/api/export/cancel': export.drop(d['id']); return {}
        if path == '/api/export/file':
            p = export.target(base, d['file'])
            if 'data' in d: p.write_bytes(base64.b64decode(d['data'].split(',')[-1]))
            elif 'ref' in d:
                src = (ROOT/'library/refs'/d['ref']).resolve()
                if (ROOT/'library/refs').resolve() not in src.parents or not src.is_file(): raise Refused('참고 이미지를 찾지 못했습니다')
                shutil.copyfile(src, p)
            else: p.write_text(str(d['text']), encoding='utf-8')
            return dict(path=str(p))
        if path == '/api/reveal':   # where: 작품 폴더 전체, 작품 하나, 내보낸 결과
            if d.get('where') == 'films': p = ROOT/'films'
            elif d.get('where') == 'film':
                if d.get('id') not in [f['id'] for f in S.list()]: raise Refused('없는 작품입니다')
                p = ROOT/'films'/d['id']
            else:
                p = (base/d.get('dir', '')).resolve()
                if (ROOT/'exports').resolve() not in p.parents or not p.is_dir(): raise Refused('아직 내보낸 것이 없습니다')
            if sys.platform == 'darwin': sp.run(['open', str(p)])
            return dict(path=str(p))
        raise Refused('없는 기능입니다')

def stamp(*globs):
    h = hashlib.sha1()
    for g in globs:
        for p in sorted(ROOT.glob(g)):
            if p.is_file(): i = p.stat(); h.update(f'{p}{i.st_mtime_ns}{i.st_size}'.encode())
    return h.hexdigest()[:12]
def renew():
    """도구의 파일이 고쳐지면 바로 반영한다. 화면은 스스로 새로 열고, 서버 코드가 바뀌면 서버가 스스로 다시 켜진다."""
    look = lambda: (stamp('web/**/*'), stamp('server/*.py')); first = last = look(); S.build = first[0]; bad = None
    while True:
        time.sleep(1); now = look()
        if now != last: last = now; continue   # 아직 쓰는 중일 수 있으니 한 번 더 본다
        if now[1] == first[1]: S.build = now[0]; continue
        if now[1] == bad or export.JOBS or takes.MAKING or takes.VIEW.locked() or any(not j['done'] for j in list(media.JOBS.values())) or any(n.running or not n.q.empty() for _, n in list(S.films.values())): continue   # 내보내기나 AI 작업이 끝난 뒤에
        t = sp.run([sys.executable, '-c', 'import server.app'], cwd=ROOT, capture_output=True, text=True)
        if t.returncode: bad = now[1]; print(told('고친 서버 코드에 오류가 있어 앞의 것으로 계속합니다:', 'The edited server code has an error, so the previous version keeps running:') + '\n' + t.stderr[-600:], flush=True); continue
        print(told('고친 내용을 반영하려고 다시 켭니다', 'Restarting to load the edited code'), flush=True); os.chdir(ROOT); os.execv(sys.executable, [sys.executable, '-m', 'server.app', *[a for a in sys.argv[1:] if a != '--no-open'], '--no-open'])

APP = Path.home() / 'Applications/블록아웃 스튜디오.app'
def show(url):
    """Mac 앱을 만들어 두었으면 앱으로, 아니면 브라우저로 연다."""
    return sp.run(['open', str(APP)]).returncode == 0 if APP.exists() else webbrowser.open(url)

def told(ko, en): return ko if S.lang == 'ko' else en   # 터미널에 적는 말

def main():
    a = argparse.ArgumentParser(description='Blockout Studio (블록아웃 스튜디오)'); a.add_argument('--port', type=int, default=PORT); a.add_argument('--no-open', action='store_true', help='start without opening the page (켤 때 화면을 열지 않는다)'); a.add_argument('--no-page', action='store_true', help='never open the page, even when an AI tool asks (AI가 불러도 화면을 열지 않는다)'); a = a.parse_args()
    url = f'http://127.0.0.1:{a.port}/'
    try: server = ThreadingHTTPServer(('127.0.0.1', a.port), Handler)
    except OSError: print(told(f'{a.port}번 포트를 이미 쓰고 있습니다. 이미 켜져 있다면 {url} 을 여세요.', f'Port {a.port} is already in use. If the studio is already running, open {url}')); sys.exit(1)
    server.daemon_threads = True; S.url, S.quiet = url, a.no_page; S.film(); print(told(f'블록아웃 스튜디오: {url}\n끄려면 Ctrl+C', f'Blockout Studio: {url}\nPress Ctrl+C to stop'))
    threading.Thread(target=renew, daemon=True).start()
    if not a.no_open: threading.Timer(.4, show, [url]).start()
    try: server.serve_forever()
    except KeyboardInterrupt: print(told('\n껐습니다', '\nStopped'))

if __name__ == '__main__': main()
