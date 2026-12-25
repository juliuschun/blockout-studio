"""블로킹을 AI 영상으로 바꾸는 일. 공식 힉스필드 CLI를 부르고, 만든 영상과 그때 쓴 글·그림을 작품 폴더에 남긴다.

차례: quote(자료를 올리고 견적만 받는다) → make(화면에서 본 값으로만 만든다) → watch(끝날 때까지 묻고 받아 둔다).
크레딧은 make에서만 나간다. 견적 하나로는 한 번만 만들 수 있고, 만들기 직전에 값을 다시 물어 본 것보다 비싸면 멈춘다.
로그인은 힉스필드 CLI가 맡는다. 스튜디오는 비밀번호나 토큰을 받거나 읽지 않는다.

films/<작품>/ai/takes.json   [{ id, scene, from, to, shots, body, prompt, resolution, seconds, sound, images, video, credits, job, status, error, picked, ... }]
films/<작품>/ai/<id>.mp4     결과,  <id>.ref.mp4  함께 넣은 블로킹,  <id>.view.mp4  타임라인에서 앞뒤로 빨리 옮겨 다니는 사본(소리 없음)
밖에서 만든 영상은 bring으로 들인다. made가 'outside'이고 model과 job이 없다.
"""
import hashlib, json, math, os, re, shutil, subprocess as sp, tempfile, threading, time, uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlsplit
from . import editors, media
from .check import IMAGE
from .docs import LOCK, ROOT, Refused, read, write
from .voice import tool

# 2026-12-25 힉스필드 CLI의 model get으로 확인. 화면의 web/takes.js와 같아야 한다
MODELS = dict(kling4_0=dict(sizes=('720p', '1080p'), long=30, video=True), kling_4_5_preview=dict(sizes=('480p', '1080p'), long=45, video=False))
MAX_IMAGES, LIMIT = 10, 9000   # LIMIT: 프롬프트 글자 수
EVERY = float(os.environ.get('STUDIO_TAKE_EVERY', '6'))   # 다 됐는지 묻는 간격(초)
ID = re.compile(r'^[0-9a-f]{10}$')
DONE, BAD = ('completed',), ('failed', 'error', 'nsfw', 'canceled', 'cancelled', 'rejected')

def find():
    """힉스필드 CLI. node 없이도 도는 안쪽 실행 파일을 먼저 쓴다. hf라는 이름은 Hugging Face일 수 있어 PATH에서 찾지 않는다."""
    if os.environ.get('STUDIO_HIGGSFIELD'): return os.environ['STUDIO_HIGGSFIELD']
    out, inner = tool('higgsfield', 'higgs'), 'lib/node_modules/@higgsfield/cli/vendor/hf'
    near = [Path(out).resolve().parent.parent/'vendor/hf'] if out else []; homes = [*sorted(Path.home().glob('.nvm/versions/node/*'), reverse=True), Path.home()/'.npm-global', Path('/opt/homebrew'), Path('/usr/local')]
    return next((str(p) for p in [*near, *(h/inner for h in homes)] if p.is_file() and os.access(p, os.X_OK)), out)

def explain(text, code=1):
    low = text.lower()
    if 'no workspace selected' in low: return '힉스필드에 로그인하지 않았거나 작업 공간을 고르지 않았습니다. 터미널에서 higgsfield auth login 다음에 higgsfield workspace list 를 실행해 보세요'
    if code == 2 or 'not authenticated' in low or 'session expired' in low: return '힉스필드 로그인이 필요합니다'
    if any(w in low for w in ('insufficient', 'not enough credit')): return '힉스필드 크레딧이 모자랍니다'
    return '힉스필드가 거절했습니다: ' + (re.sub(r'https?://\S+', '(주소)', text.split('Hint:')[0]).replace('Error:', '').strip()[-300:] or '이유 없음')

def run(args, timeout=120):
    """CLI를 한 번 부르고 JSON 답을 준다. 글은 쉘을 거치지 않으므로 어떤 글자가 있어도 된다."""
    cmd = find()
    if not cmd: raise Refused('힉스필드 CLI가 없습니다')
    env = {**os.environ, 'PATH': os.pathsep.join([str(Path(cmd).parent), '/opt/homebrew/bin', '/usr/local/bin', os.environ.get('PATH', '')])}   # 앱에서 켜면 PATH가 짧아 node를 못 찾는다
    try: r = sp.run([cmd, *args, '--json', '--no-color'], stdin=sp.DEVNULL, capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=timeout, env=env)
    except sp.TimeoutExpired: raise Refused('힉스필드가 제때 답하지 않았습니다. 인터넷 연결을 확인하고 다시 해 주세요') from None
    except OSError as e: raise Refused(f'힉스필드 CLI를 실행하지 못했습니다: {e.strerror}') from None
    if r.returncode: raise Refused(explain(r.stderr or r.stdout, r.returncode))
    try: return json.loads(r.stdout)
    except ValueError: raise Refused('힉스필드의 답을 읽지 못했습니다. CLI가 새 버전으로 바뀌었을 수 있습니다') from None

def dig(d, *names):
    """답의 모양이 조금 달라도 이름으로 값을 찾는다. 겉에 있는 것부터."""
    todo = [d]
    while todo:
        x = todo.pop(0)
        if isinstance(x, dict):
            for n in names:
                if x.get(n) not in (None, '', [], {}): return x[n]
            todo += list(x.values())
        elif isinstance(x, list): todo += x
    return None
def number(v):
    try: v = float(v)
    except (TypeError, ValueError): return None
    return v if math.isfinite(v) and v >= 0 else None

def first(d): return d[0] if isinstance(d, list) and d else d   # create는 목록으로, get은 하나로 답한다

class Account:
    """로그인되어 있는지와 남은 크레딧. 힉스필드에 물어보고 1분 동안 기억한다."""
    def __init__(self): self.known, self.at, self.login_ = None, 0, None
    def state(self, fresh=False):
        busy = bool(self.login_ and self.login_.poll() is None)
        if not find(): return dict(installed=False, signed=False, credits=None, busy=False, error=None)
        if fresh or not self.known or time.time() - self.at > 60:
            try: r = run(['workspace', 'status'], 30); self.known = dict(signed=True, credits=number(r.get('credits')), error=None)
            except (Refused, AttributeError) as e: self.known = dict(signed=False, credits=None, error=str(e))
            self.at = time.time()
        return dict(installed=True, busy=busy, **self.known)
    def login(self):
        """공식 로그인 명령이 스스로 브라우저를 연다. 결과는 CLI가 보관한다. 출력은 기록하지 않는다."""
        if self.login_ and self.login_.poll() is None: return
        cmd = find()
        if not cmd: raise Refused('힉스필드 CLI가 없습니다')
        self.login_ = p = sp.Popen([cmd, 'auth', 'login'], stdin=sp.DEVNULL, stdout=sp.DEVNULL, stderr=sp.DEVNULL, start_new_session=True); self.at = 0
        late = threading.Timer(600, editors.stop, [p]); late.daemon = True; late.start()

VIEW = threading.Lock()
ACCOUNT, MAKING = Account(), set()   # MAKING: 지금 만들기를 보내는 중. 이때는 서버를 다시 켜지 않는다

def upload(path, fresh=False):
    """파일을 힉스필드에 올리고 그 이름을 준다. 같은 파일은 다시 올리지 않는다."""
    book = ROOT/'.studio/uploads.json'; key = hashlib.sha256(Path(path).read_bytes()).hexdigest()[:32]; have = read(book, {})
    if key in have and not fresh: return have[key]
    id = dig(first(run(['upload', 'create', str(path)], 600)), 'id')
    if not isinstance(id, str): raise Refused('힉스필드에 자료를 올리지 못했습니다')
    with LOCK: have = read(book, {}); have[key] = id; write(book, dict(list(have.items())[-500:]))
    return id

def reference_images(raw, prompt, video, allow_mixed):
    """업로드 전에 파일과 @Image·@Video 번호를 확인한다. 첫·끝 화면에는 번호가 없다."""
    if not isinstance(raw, list): raise Refused('등록한 이미지 목록이어야 합니다')
    if len(raw) > MAX_IMAGES: raise Refused(f'이미지는 {MAX_IMAGES}장까지입니다')
    base = (ROOT/'library/refs').resolve()
    images, paths = [], []
    for item in raw:
        file = item.get('file') if isinstance(item, dict) else None
        if not isinstance(file, str) or not IMAGE.fullmatch(file): raise Refused('참고 이미지를 찾지 못했습니다')
        path = (base/file).resolve()
        if base not in path.parents or not path.is_file(): raise Refused('참고 이미지를 찾지 못했습니다')
        role = item.get('role', 'ref')
        if role not in ('ref', 'start', 'end'): raise Refused('등록한 이미지 목록이어야 합니다')
        image = dict(file=file, role=role, note=str(item.get('note') or '')[:200])
        if item.get('key'): image['key'] = str(item['key'])[:200]
        at = number(item.get('at'))
        if at is not None: image['at'] = at
        images.append(image)
        paths.append(path)
    roles = [i['role'] for i in images]
    if any(roles.count(r) > 1 for r in ('start', 'end')): raise Refused('첫 화면과 끝 화면은 한 장씩입니다')
    count = roles.count('ref')
    mixed = 0 < count < len(images)
    if mixed and not allow_mixed: raise Refused('이 모델은 첫·끝 화면과 참고 그림을 함께 받지 못합니다')
    allowed = {f'@Image{i+1}' for i in range(count)}
    if video: allowed.add('@Video1')
    links = dict.fromkeys(re.findall(r'@(?:Image|Video)[0-9]+\b', prompt, re.ASCII))
    broken = [k for k in links if k not in allowed]
    if broken: raise Refused('연결되지 않은 참고 자료: ' + ', '.join(broken))
    return images, paths, mixed

class Takes:
    def __init__(self, store):
        self.store, self.dir = store, store.dir/'ai'; self.file = self.dir/'takes.json'; self.quotes, self.watching = {}, False
        if any(t['status'] in ('sending', 'making', 'saving') for t in self.all()): self.watch()
    def all(self): return read(self.file, [])
    def rev(self):
        try: return str(self.file.stat().st_mtime_ns)
        except FileNotFoundError: return '0'
    def get(self, id):
        t = next((t for t in self.all() if t['id'] == id), None)
        if not t: raise Refused('만든 영상을 찾지 못했습니다')
        return t
    def patch(self, id, **kw):
        with LOCK:
            all = self.all(); t = next((t for t in all if t['id'] == id), None)
            if t: t.update(kw); write(self.file, all)
            return t
    def media(self, name):
        if not re.match(r'^[0-9a-f]{10}(\.ref|\.view)?\.mp4$', name): raise Refused('파일 이름이 올바르지 않습니다')
        if name.endswith('.view.mp4'): self.view(name[:10])
        return self.dir/name
    def view(self, id):
        """타임라인용 사본. 받은 영상은 핵심 장면이 드물어 아무 순간으로나 빨리 옮겨 갈 수 없다. 처음 볼 때 한 번 만든다."""
        out, src = self.dir/f'{id}.view.mp4', self.dir/f'{id}.mp4'
        with VIEW:
            if out.is_file() or not src.is_file(): return
            tmp = out.with_suffix('.part.mp4')
            try: media.run({}, ['-i', str(src), '-map', '0:V:0', '-an', '-sn', '-dn', '-vf', "scale='trunc(min(1920,iw)/2)*2':-2", *'-c:v libx264 -pix_fmt yuv420p -preset veryfast -crf 19 -g 8 -bf 0 -movflags +faststart'.split(), str(tmp)], 0); os.replace(tmp, out)
            finally: tmp.unlink(missing_ok=True)

    # ── 밖에서 만든 영상
    def bring(self, src, name, scene, start=0, prompt=''):
        """이미 만든 영상을 씬의 start초에 놓는다. 원본 파일은 건드리지 않고 사본을 둔다. 크레딧은 들지 않는다."""
        doc = self.store.all()['scenes'].get(str(scene)); start = number(start)
        if not doc: raise Refused('영상을 놓을 씬이 없습니다')
        if start is None or start > doc['shots'][-1]['end'] - .1: raise Refused('시작 시각이 씬의 길이를 벗어납니다')
        p = media.probe(src)
        if not p['video'] or p['seconds'] < .1: raise Refused('영상으로 읽을 수 없는 파일입니다')
        id = uuid.uuid4().hex[:10]; self.dir.mkdir(parents=True, exist_ok=True); out = self.dir/f'{id}.mp4'; tmp = self.dir/f'{id}.part.mp4'
        try:
            plain = Path(src).suffix.lower() in ('.mp4', '.m4v', '.mov'); keep = ['-c', 'copy'] if plain else '-c:v libx264 -pix_fmt yuv420p -crf 17 -c:a aac'.split()
            media.run({}, ['-i', str(src), '-map', '0:V:0', '-map', '0:a:0?', '-sn', '-dn', *keep, '-movflags', '+faststart', str(tmp)], p['seconds']); os.replace(tmp, out); self.view(id)
        except BaseException: out.unlink(missing_ok=True); raise
        finally: tmp.unlink(missing_ok=True)
        v = p['video']; take = dict(id=id, scene=str(scene), shots=[], **{'from': round(start, 3), 'to': round(start + p['seconds'], 3)}, made='outside', name=Path(str(name)).stem[:100], body='', prompt=str(prompt or '')[:LIMIT], resolution=f"{min(v['width'], v['height'])}p", seconds=round(p['seconds'], 3), images=[], video=False, credits=0, model=None, status='done', time=time.time())
        with LOCK: write(self.file, [*self.all(), take])
        return take

    # ── 견적
    def quote(self, d):
        """자료를 올리고 값을 묻는다. 크레딧은 들지 않는다."""
        prompt, size, sec = str(d.get('prompt') or '').strip(), d.get('resolution'), int(d.get('seconds') or 0); model = d.get('model') or 'kling4_0'
        if model not in MODELS: raise Refused('모르는 모델입니다')
        M = MODELS[model]
        if not prompt: raise Refused('프롬프트를 적어 주세요')
        if len(prompt) > LIMIT: raise Refused(f'프롬프트가 너무 깁니다. {LIMIT}자까지입니다')
        if size not in M['sizes']: raise Refused('화질 값이 올바르지 않습니다')
        if not 3 <= sec <= M['long']: raise Refused(f"영상 길이는 3초에서 {M['long']}초까지입니다")
        if (d.get('video') or d.get('reuse')) and not M['video']: raise Refused('이 모델은 블로킹 영상을 받지 못합니다')
        if prompt[0] in '@-': prompt = 'Reference ' + prompt.lstrip('-')   # CLI가 @나 -로 시작하는 글을 파일이나 옵션으로 읽는다
        images, paths, mixed = reference_images(d.get('images', []), prompt,
                                               d.get('video') or d.get('reuse'), M['video'])
        id = uuid.uuid4().hex[:10]; self.sweep(); clip = None
        if d.get('video'):
            src = (ROOT/'exports'/self.store.film/'ai'/str(d['video'])).resolve()
            if (ROOT/'exports'/self.store.film/'ai').resolve() != src.parent or not src.is_file(): raise Refused('블로킹 영상을 찾지 못했습니다')
            self.dir.mkdir(parents=True, exist_ok=True); clip = self.dir/f'{id}.ref.mp4'; os.replace(src, clip)
        elif d.get('reuse'):   # 장면이 그대로면 앞 견적의 블로킹 영상을 다시 쓴다
            if not ID.match(str(d['reuse'])): raise Refused('블로킹 영상을 찾지 못했습니다')
            src = self.dir/f"{d['reuse']}.ref.mp4"
            if not src.is_file(): raise Refused('블로킹 영상을 찾지 못했습니다')
            clip = self.dir/f'{id}.ref.mp4'; shutil.copyfile(src, clip)
        self.quotes[id] = dict(paths=paths, clip=clip, credits=None, time=time.time())
        mode = 'reference-to-video' if clip or any(i['role'] == 'ref' for i in images) else 'image-to-video' if images else 'text-to-video'
        def args(fresh=False, model=model, size=size):
            has = MODELS[model]['video']; out = [model, *(['--mode', mode] if has else []), '--duration', str(sec), '--aspect_ratio', ratio(self.store.load('film')), '--resolution', size]
            if clip and has: out += ['--video-references', upload(clip, fresh)]
            for i, p in zip(images, paths): out += [dict(ref='--image-references', start='--start-image', end='--end-image')[i['role']], upload(p, fresh)]
            return [*out, '--prompt', prompt]
        a = args()
        try: credits = price(a)
        except Refused: a = args(True); credits = price(a)   # 전에 올린 것이 힉스필드에서 지워졌을 수 있다
        parent = d.get('parent') if ID.match(str(d.get('parent') or '')) else None
        settings = {k: v for k, v in (d.get('set') or {}).items()
                    if k in ('model', 'optics', 'finish', 'details', 'story') and isinstance(v, (str, bool))}
        take = dict(id=id, scene=str(d.get('scene') or '')[:60],
                    shots=[str(s)[:60] for s in d.get('shots') or []][:40],
                    **{'from': float(d.get('from') or 0), 'to': float(d.get('to') or 0)},
                    body=str(d.get('body') or prompt)[:LIMIT], prompt=prompt,
                    resolution=size, seconds=sec, images=images, video=bool(clip),
                    wish=str(d.get('wish') or '')[:1000], parent=parent,
                    credits=credits, model=model, set=settings)
        self.quotes[id].update(args=a, credits=credits, take=take)
        def other(o):   # 다른 모델과 화질의 값도 함께 묻는다. 견적만이라 크레딧은 들지 않는다
            try: return dict(model=o[0], size=o[1], credits=price(args(model=o[0], size=o[1])))
            except Refused: return None
        with ThreadPoolExecutor(3) as pool: others = [o for o in pool.map(other, [(m, s) for m, x in MODELS.items() for s in x['sizes'] if (m, s) != (model, size) and sec <= x['long'] and (x['video'] or not mixed)]) if o]
        return dict(id=id, credits=credits, others=others, account=ACCOUNT.state(True))
    def sweep(self):
        """만들지 않은 견적과 그 블로킹 영상을 치운다."""
        with LOCK:
            for k in [k for k, q in self.quotes.items() if time.time() - q['time'] > 3600]: del self.quotes[k]
            keep = {t['id'] for t in self.all()} | set(self.quotes)
            for p in self.dir.glob('*.ref.mp4'):
                if p.name[:10] not in keep: p.unlink(missing_ok=True)

    # ── 만들기. 크레딧이 나가는 곳은 여기뿐이다
    def make(self, id, agreed):
        """화면에 보여 준 견적(id, agreed)으로 한 번만 만든다."""
        with LOCK:
            q = self.quotes.get(id)
            if not q or q.get('credits') is None: raise Refused('견적이 오래되었습니다. 견적을 다시 보고 만들어 주세요')
            if number(agreed) != q['credits']: raise Refused('화면에서 본 값과 견적이 다릅니다. 견적을 다시 봐 주세요')
            del self.quotes[id]; MAKING.add(id)   # 두 번 눌러도 한 번만 나간다
        try:
            try: now = price(q['args'])
            except Refused: self.quotes[id] = q; raise
            if now > q['credits']: raise Refused(f"그사이 값이 {q['credits']:g}에서 {now:g}크레딧으로 올라 멈췄습니다. 견적을 다시 봐 주세요")
            take = dict(q['take'], credits=now, status='sending', time=time.time())
            with LOCK: write(self.file, [*self.all(), take])
            try: job = first(run(['generate', 'create', *q['args']], 180)); job = job if isinstance(job, str) else dig(job, 'id', 'job_id')
            except Refused as e:
                job = self.lookup(take)   # 답만 못 받았고 실제로는 들어갔을 수 있다. 다시 보내지 않고 목록에서 찾는다
                if not job: self.patch(id, status='failed', error=f'{e}. 크레딧이 나갔는지는 힉스필드의 작업 목록에서 확인해 주세요'); return self.get(id)
            self.patch(id, status='making', job=job); ACCOUNT.at = 0; self.watch(); return self.get(id)
        finally: MAKING.discard(id)
    def lookup(self, t):
        """보낸 뒤 답을 놓친 작업을 힉스필드의 목록에서 찾는다."""
        try: jobs = run(['generate', 'list', '--video', '--size', '10'], 60)
        except Refused: return None
        used = {x.get('job') for x in self.all()}; jobs = jobs if isinstance(jobs, list) else dig(jobs, 'items', 'jobs') or []
        return next((j['id'] for j in jobs if isinstance(j, dict) and j.get('id') not in used and (j.get('params') or {}).get('prompt') == t['prompt'] and when(j.get('created_at')) > t['time'] - 120), None)

    # ── 기다리고 받기
    def watch(self):
        with LOCK:
            if self.watching: return
            self.watching = True
        threading.Thread(target=self.loop, daemon=True).start()
    def loop(self):
        n = 0
        while True:
            with LOCK:
                todo = [t for t in self.all() if t['status'] in ('sending', 'making', 'saving') and t['id'] not in MAKING]
                if not todo and not MAKING: self.watching = False; return
            for t in todo:
                try: self.check(t)
                except Refused as e: self.patch(t['id'], hint=str(e))   # 인터넷이 잠깐 끊긴 것일 수 있어 계속 묻는다
                except Exception as e: self.patch(t['id'], hint=f'확인하지 못했습니다: {type(e).__name__}')
            n += 1; time.sleep(min(30, EVERY * (1 + n // 30)))
    def check(self, t):
        if not t.get('job'):   # 보내는 도중에 서버가 꺼졌던 것
            job = self.lookup(t); self.patch(t['id'], **(dict(status='making', job=job) if job else dict(status='failed', error='보내는 중에 스튜디오가 꺼졌습니다. 힉스필드의 작업 목록에 있는지 확인해 주세요'))); return
        j = first(run(['generate', 'get', t['job']], 60)); s = str(j.get('status') or '').lower(); url = j.get('result_url')
        if s in BAD: self.patch(t['id'], status='failed', hint=None, error='힉스필드가 영상을 만들지 못했습니다' + (f" ({s})" if s else '')); ACCOUNT.at = 0; return
        if s in DONE and url:
            if t['status'] != 'saving': self.patch(t['id'], status='saving', hint=None)
            self.fetch(url, self.dir/f"{t['id']}.mp4"); self.patch(t['id'], status='done', hint=None, took=round(time.time() - t['time'])); return
        if time.time() - t['time'] > 7200: self.patch(t['id'], status='late', hint=None)
        elif t.get('hint') or t.get('stage') != s: self.patch(t['id'], hint=None, stage=s)
    def fetch(self, url, out):
        if urlsplit(url).scheme != 'https' and not os.environ.get('STUDIO_HIGGSFIELD'): raise Refused('결과 주소가 올바르지 않습니다')
        self.dir.mkdir(parents=True, exist_ok=True); tmp = out.with_suffix('.part')
        r = sp.run([tool('curl') or '/usr/bin/curl', '-fsSL', '--retry', '3', '--max-time', '600', '-o', str(tmp), url], stdin=sp.DEVNULL, capture_output=True, text=True)
        if r.returncode or not tmp.exists() or tmp.stat().st_size < 1000: tmp.unlink(missing_ok=True); raise Refused('만든 영상을 받지 못했습니다. 곧 다시 받아 봅니다')
        os.replace(tmp, out)

    # ── 만든 뒤
    def act(self, id, do, start=None):
        t = self.get(id)
        if do == 'pick':   # 같은 자리에서 하나만 고른다
            with LOCK:
                all = self.all()
                for x in all:
                    if x['id'] == id: x['picked'] = not x.get('picked') and time.time()   # 겹치는 것이 있으면 나중에 고른 것이 타임라인에 보인다
                    elif (x['scene'], x['from'], x['to']) == (t['scene'], t['from'], t['to']): x.pop('picked', None)
                write(self.file, all)
        elif do in ('hide', 'show'): self.patch(id, hidden=do == 'hide')   # 크레딧을 쓴 결과라 파일은 지우지 않는다
        elif do == 'place':   # 밖에서 만든 영상이 씬의 몇 초에서 시작하는지
            start = number(start)
            if start is None or t.get('made') != 'outside': raise Refused('시작 시각이 올바르지 않습니다')
            self.patch(id, **{'from': round(start, 3), 'to': round(start + t['seconds'], 3)})
        elif do == 'again':
            if t['status'] not in ('late', 'failed') or not t.get('job'): raise Refused('다시 확인할 작업이 없습니다')
            self.patch(id, status='making', time=time.time(), error=None); self.watch()
        else: raise Refused('모르는 요청입니다')
        return self.all()

    def revise(self, which, body, wish, id=None, lang='ko'):
        """감독의 말대로 프롬프트를 고친다. 앞서 만든 영상이 있으면 그 장면들도 함께 보여 준다. 저장하거나 만들지는 않는다."""
        wish = str(wish or '').strip()[:4000]
        if not wish: raise Refused('무엇을 고칠지 적어 주세요')
        if not which: raise Refused('AI가 아직 연결되지 않았습니다')
        t = self.get(id) if id else None
        with tempfile.TemporaryDirectory(prefix='blockout-') as d:
            pic = Path(d)/'sheet.jpg'; src = t and self.dir/f"{t['id']}.mp4"
            if src and src.is_file(): sp.run([tool('ffmpeg'), '-v', 'error', '-nostdin', '-i', str(src), '-vf', f"fps=6/{max(1, t['seconds'])},scale=480:-2,tile=3x2", '-frames:v', '1', '-q:v', '4', str(pic)], capture_output=True, timeout=60)
            a = editors.ask(which, REVISE.format(body=body, wish=wish, say='영어(English)' if lang == 'en' else '한국어', seen='frame.jpg는 이 프롬프트로 만든 영상에서 고르게 뽑은 여섯 장면입니다(왼쪽 위에서 오른쪽 아래로). 반드시 열어 보고 무엇이 문제인지 확인하세요.' if pic.exists() else ''), pic if pic.exists() else None, text=True)
        new = next((o.get('value') for o in a['ops'] if o.get('op') == 'set' and o.get('path') == 'prompt'), None)
        if not isinstance(new, str) or not new.strip(): raise Refused(a['reply'] or 'AI가 고친 글을 주지 않았습니다. 다시 해 주세요')
        return dict(body=new.strip()[:LIMIT], reply=a['reply'], by=editors.ALL[which].label)

REVISE = """당신은 영상 생성 모델 Kling에 줄 영문 프롬프트를 고치는 사람입니다. 감독의 말에 맞게 아래 프롬프트를 고치세요.
- 고쳐 달라는 것과 관계없는 문장은 그대로 둡니다. 전체를 새로 쓰지 않습니다.
- 하지 말라는 말을 늘어놓기보다 화면에 보여야 할 것을 구체적으로 적습니다.
- @로 시작하는 이름표와 "Shot 1 (0.0-1.2 s)" 같은 시각은 바꾸지 않습니다. 참고 영상과 그림, 렌즈와 화각 같은 카메라 값, 전체 마감을 설명하는 문장은 스튜디오가 앞에 따로 붙이니 넣지 않습니다.
- 답은 kind를 edit으로, ops에 하나만 넣습니다: op "set", path "prompt", value는 고친 영문 프롬프트 전체를 글 그대로(JSON으로 바꾸거나 따옴표로 감싸지 않습니다). reply에는 무엇을 왜 바꿨는지 {say}로 두 문장 안에 적습니다.
{seen}

# 지금 프롬프트
{body}

# 감독의 말
{wish}"""

def price(args):
    c = number(dig(run(['generate', 'cost', *args], 180), 'credits', 'cost'))
    if c is None: raise Refused('견적을 읽지 못했습니다')
    return c
def ratio(film):
    r = film['width'] / film['height']; return min(('21:9', 21 / 9), ('16:9', 16 / 9), ('1:1', 1), ('9:16', 9 / 16), key=lambda x: abs(math.log(r / x[1])))[0]
def when(s):
    """2026-12-25T01:28:59.916317Z → 초."""
    from datetime import datetime, timezone
    try: return datetime.strptime(str(s)[:19], '%Y-%m-%dT%H:%M:%S').replace(tzinfo=timezone.utc).timestamp()
    except ValueError: return 0
