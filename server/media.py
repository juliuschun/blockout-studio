"""소리와 원본 영상. 가져온 파일은 작품 폴더의 sound/, ref/ 에만 두고 git에는 넣지 않는다(.gitignore).

film/sound = [{ id, file, name, at, in, out, gain }]   at은 완성본(편집본)에서 시작하는 초, in·out은 파일 안의 초
film/lines = [{ id, t, end, who, text }]               언제 누가 무슨 말을 하는지. 완성본의 초
film/ref   = { file, name, at }                        나란히 놓고 볼 원본 영상
소리는 어느 브라우저에서나 정확히 맞도록 WAV로, 영상은 앞뒤로 빨리 옮겨 다닐 수 있는 작은 MP4로 바꿔 둔다.
"""
import array, json, math, os, re, subprocess as sp, sys, threading, time, uuid
from pathlib import Path
from .docs import ID, LOCK, ROOT, Refused, write
from .voice import tool

KINDS = {'.mp4', '.mov', '.m4v', '.mkv', '.webm', '.avi', '.wav', '.mp3', '.m4a', '.aac', '.flac', '.ogg', '.opus', '.aif', '.aiff'}
FILE = re.compile(r'^[a-z0-9-]{1,60}\.(wav|mp4|json)$')
JOBS, ONE, STEP = {}, threading.Lock(), 50   # STEP: 1초에 소리 높이 몇 개
SAFE = ['-nostdin', '-protocol_whitelist', 'file,pipe']

def folder(store, name): return store.dir/('ref' if name.endswith('.mp4') else 'sound')
def find(store, name):
    if not FILE.match(name): raise Refused('파일 이름이 올바르지 않습니다')
    return folder(store, name)/name

def probe(src):
    p = tool('ffprobe')
    if not p or not tool('ffmpeg'): raise Refused('FFmpeg가 없습니다. 터미널에서 brew install ffmpeg 를 실행하세요')
    r = sp.run([p, '-v', 'error', '-protocol_whitelist', 'file,pipe', '-show_format', '-show_streams', '-of', 'json', str(src)], capture_output=True, timeout=60)
    try: d = json.loads(r.stdout)
    except ValueError: d = {}
    s = d.get('streams') or []; video = next((x for x in s if x['codec_type'] == 'video' and not (x.get('disposition') or {}).get('attached_pic')), None)
    if r.returncode or not s: raise Refused('소리나 영상으로 읽을 수 없는 파일입니다')
    out = dict(sound=any(x['codec_type'] == 'audio' for x in s), video=None, seconds=float((d.get('format') or {}).get('duration') or 0))
    if video:
        a, _, b = (video.get('avg_frame_rate') or '0/1').partition('/'); w, h = int(video['width']), int(video['height'])
        turn = next((x['rotation'] for x in video.get('side_data_list') or [] if 'rotation' in x), 0)
        if abs(turn) % 180 == 90: w, h = h, w
        out['video'] = dict(width=w, height=h, fps=float(a) / float(b or 1) if float(b or 1) else 0)
    return out

def run(job, cmd, seconds):
    """ffmpeg를 돌리며 얼마나 됐는지 적는다."""
    p = sp.Popen([tool('ffmpeg'), '-y', '-v', 'error', *SAFE, '-progress', 'pipe:1', *cmd], stdout=sp.PIPE, stderr=sp.PIPE, text=True); err = []
    reader = threading.Thread(target=lambda: err.append(p.stderr.read()), daemon=True); reader.start()
    for line in p.stdout:
        if line.startswith('out_time_us=') and line[12:].strip().isdigit() and seconds: job['part'] = min(1, int(line[12:]) / 1e6 / seconds)
    p.wait(); reader.join(5); p.stdout.close(); p.stderr.close()
    if p.returncode: raise Refused('파일을 바꾸지 못했습니다: ' + ''.join(err)[-300:])

def peaks(wav):
    """화면에 그릴 소리 높이(0~100)."""
    rate = 8000; p = sp.Popen([tool('ffmpeg'), '-v', 'error', *SAFE, '-i', str(wav), '-ac', '1', '-ar', str(rate), '-f', 's16le', 'pipe:1'], stdout=sp.PIPE); out, n = [], rate // STEP * 2
    while True:
        b = p.stdout.read(n)
        if len(b) < 2: break
        a = array.array('h', b[:len(b) // 2 * 2]); a.byteswap() if sys.byteorder == 'big' else None; out.append(max(max(a), -min(a)))
    p.stdout.close(); p.wait(); top = max(max(out, default=0), 1); return dict(step=1 / STEP, seconds=round(wav_seconds(wav), 3), peaks=[round(100 * math.sqrt(v / top)) for v in out])
def wav_seconds(p):
    r = sp.run([tool('ffprobe'), '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(p)], capture_output=True, text=True); return float(r.stdout or 0)

def start(store, src, name, at=0, setup=False, picture=True, temp=False):
    """시간이 걸리므로 뒤에서 한다. setup이면 화면 크기와 초당 장 수도 원본에 맞춘다."""
    at = float(at or 0)
    if not math.isfinite(at) or at < 0: raise Refused('시작 시각은 0초 이상이어야 합니다')
    id = uuid.uuid4().hex[:12]; job = JOBS[id] = dict(step='파일을 확인하는 중', part=0, done=False, error=None)
    for k in [k for k, j in JOBS.items() if j['done'] and time.time() - j.get('end', 0) > 600]: del JOBS[k]
    def work():
        try:
            with ONE: job['made'] = add(job, store, Path(src), name, at, setup, picture)
        except Refused as e: job['error'] = str(e)
        except Exception as e: job['error'] = f'가져오지 못했습니다: {e}'
        finally:
            if temp: Path(src).unlink(missing_ok=True)
            job.update(done=True, end=time.time())
    threading.Thread(target=work, daemon=True).start(); return id

def add(job, store, src, name, at, setup, picture):
    p = probe(src); key = uuid.uuid4().hex[:10]; title = Path(name).stem[:100] or '소리'; made, ops, v = {}, [], p['video'] if picture else None
    if v:
        out = store.dir/'ref'/f'{key}.mp4'; out.parent.mkdir(parents=True, exist_ok=True); tmp = out.with_suffix('.part.mp4'); job.update(step='원본 영상을 준비하는 중', part=0)
        try: run(job, ['-i', str(src), '-map', '0:V:0', '-an', '-sn', '-dn', '-vf', "scale='trunc(min(960,iw)/2)*2':-2", *'-c:v libx264 -pix_fmt yuv420p -preset veryfast -crf 23 -g 12 -movflags +faststart'.split(), str(tmp)], p['seconds']); os.replace(tmp, out)
        finally: tmp.unlink(missing_ok=True)
        made['ref'] = dict(file=out.name, name=title, at=at); ops.append(dict(op='set', path='film/ref', value=made['ref']))
        if setup and v['width'] and v['height']:
            k = 1280 / max(v['width'], v['height']); even = lambda n: max(256, round(n * k / 2) * 2); fps = min(60, max(12, round(v['fps'] or 24)))
            ops += [dict(op='set', path=f'film/{a}', value=b) for a, b in (('width', even(v['width'])), ('height', even(v['height'])), ('fps', fps))]
    if p['sound']:
        out = store.dir/'sound'/f'{key}.wav'; out.parent.mkdir(parents=True, exist_ok=True); tmp = out.with_suffix('.part.wav'); job.update(step='소리를 준비하는 중', part=0)
        try: run(job, ['-i', str(src), '-map', '0:a:0', '-vn', *'-af aresample=async=1:first_pts=0 -ac 2 -ar 48000 -c:a pcm_s16le'.split(), str(tmp)], p['seconds']); os.replace(tmp, out)
        finally: tmp.unlink(missing_ok=True)
        w = peaks(out); write(out.with_suffix('.json'), json.dumps(w)); made['sound'] = dict(file=out.name, name=title, at=at)
    if not made: raise Refused('이 파일에는 소리가 없습니다')
    with LOCK:
        if 'sound' in made:
            ids = {s['id'] for s in store.load('film').get('sound') or []}; i = 1
            while f'a{i}' in ids: i += 1
            made['sound'] = dict(id=f'a{i}', **made['sound'], out=w['seconds']); ops.append(dict(op='set', path=f'film/sound/a{i}', value=made['sound']))
        store.commit(ops, '원본 영상 넣기' if 'ref' in made else '소리 넣기')
    return dict(**made, seconds=p['seconds'], video=v)

def image(of, data):
    """참고 이미지를 보관함에 넣고 그 이름을 준다. 확장자가 아니라 내용으로 종류를 가린다."""
    kind = 'png' if data[:8] == b'\x89PNG\r\n\x1a\n' else 'jpg' if data[:3] == b'\xff\xd8\xff' else 'webp' if data[:4] == b'RIFF' and data[8:12] == b'WEBP' else None
    if not kind or not ID.match(of): raise Refused('PNG, JPG, WebP 이미지만 넣을 수 있습니다')
    if len(data) > 30_000_000: raise Refused('이미지는 30MB까지입니다')
    p = ROOT/'library/refs'/of/f'{time.time_ns() // 1_000_000}-{uuid.uuid4().hex[:4]}.{kind}'; p.parent.mkdir(parents=True, exist_ok=True); p.write_bytes(data); return f'{of}/{p.name}'

def shot(store, t):
    """원본 영상의 한 장면. t는 완성본의 초."""
    r = store.load('film').get('ref')
    if not r: raise Refused('이 작품에는 원본 영상이 없습니다')
    b = sp.run([tool('ffmpeg'), '-v', 'error', *SAFE, '-ss', str(max(0, t - r.get('at', 0))), '-i', str(find(store, r['file'])), '-frames:v', '1', '-c:v', 'mjpeg', '-q:v', '4', '-f', 'image2pipe', 'pipe:1'], capture_output=True, timeout=60).stdout
    if not b: raise Refused(f'원본 영상에 {t}초가 없습니다')
    return b

def mix(store, parts, seconds):
    """내보낼 영상에 얹을 소리의 ffmpeg 값. parts = [{file, from, at, len, gain}], at은 내보낸 영상의 초."""
    if not parts: return [], []
    if len(parts) > 400: raise Refused('소리 조각이 너무 많습니다')
    ins, mixed = [], []
    for i, p in enumerate(parts):
        f = find(store, str(p['file'])); a, b, n, g = (float(p[k]) for k in ('from', 'at', 'len', 'gain'))
        if not all(map(math.isfinite, (a, b, n, g))) or min(a, b, n, g) < 0: raise Refused('소리 값이 올바르지 않습니다')
        if not f.is_file(): raise Refused(f'소리 파일이 없습니다: {f.name}. 편집 탭에서 빼거나 다시 넣어 주세요')
        ins += ['-ss', f'{a:.4f}', '-t', f'{n:.4f}', '-i', str(f)]; mixed.append(f'[{i + 1}:a]volume={min(g, 4):.3f},adelay={round(b * 48000)}S:all=1[s{i}]')
    return ins, ['-filter_complex', ';'.join([*mixed, ''.join(f'[s{i}]' for i in range(len(parts))) + f'amix=inputs={len(parts)}:normalize=0:dropout_transition=0,alimiter=limit=0.98:level=0,apad[a]']), '-map', '0:v', '-map', '[a]', '-c:a', 'aac', '-b:a', '192k', '-t', f'{seconds:.4f}']
