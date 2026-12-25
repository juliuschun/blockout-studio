"""받아쓰기. 셋 중 감독이 고른 것을 쓴다: OpenAI API, 이 Mac 안의 whisper.cpp, 브라우저(web/voice.js).

OpenAI 키는 Mac의 키체인에만 둔다. 화면, 작품 파일, 로그, git에는 남기지 않고 다시 보여 주지도 않는다.
"""
import json, os, re, shutil, subprocess as sp, tempfile, urllib.error, urllib.request, uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from .docs import ROOT, Refused

BIN = ['/opt/homebrew/bin', '/usr/local/bin']
def tool(*names): return next((p for n in names for p in [shutil.which(n), *(f'{d}/{n}' for d in BIN)] if p and os.access(p, os.X_OK)), None)
def model():
    found = sorted((ROOT/'models').glob('ggml-*.bin'), key=lambda p: -p.stat().st_size)
    return next((p for p in found if 'vad' not in p.name and 'silero' not in p.name), None)
def ready(): return bool(tool('whisper-cli') and tool('ffmpeg') and model())

# ── OpenAI 키
SAFE, NAME, MODEL = '/usr/bin/security', 'blockout-studio-openai', 'gpt-transcribe'
URL = os.environ.get('STUDIO_OPENAI_URL', 'https://api.openai.com/v1/audio/transcriptions')   # 시험할 때만 바꾼다
_key = [None, False]   # 값, 키체인을 읽어 봤는지
def key():
    if not _key[1]:
        _key[1] = True
        if os.access(SAFE, os.X_OK): r = sp.run([SAFE, 'find-generic-password', '-s', NAME, '-a', 'studio', '-w'], capture_output=True, text=True, timeout=30); _key[0] = r.stdout.strip() or None if not r.returncode else None
    return _key[0]
def keep(value):
    """키를 키체인에 넣는다. 명령줄에는 보이지 않게 표준 입력으로 준다."""
    value = str(value or '').strip()
    if not re.match(r'^sk-[A-Za-z0-9_-]{16,300}$', value): raise Refused('OpenAI API 키는 sk-로 시작합니다. 다시 확인해 주세요')
    if not os.access(SAFE, os.X_OK): raise Refused('Mac의 키체인을 쓸 수 없습니다')
    r = sp.run([SAFE, '-i'], input=f'add-generic-password -U -s {NAME} -a studio -w {value}\n', capture_output=True, text=True, timeout=30); _key[:] = [None, False]
    if r.returncode or key() != value: raise Refused('키체인에 저장하지 못했습니다. 키체인이 잠겨 있는지 확인해 주세요')
def forget():
    if os.access(SAFE, os.X_OK): sp.run([SAFE, 'delete-generic-password', '-s', NAME, '-a', 'studio'], capture_output=True, timeout=30)
    _key[:] = [None, False]

def cloud(data, names, lang='ko'):
    """소리 한 토막을 OpenAI로 보내 글로 받는다."""
    edge = uuid.uuid4().hex; part = lambda k, v: f'--{edge}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode(); clean = lambda s: re.sub(r'[<>\r\n]+', ' ', s).strip()
    body = b''.join([part('model', MODEL), part('languages[]', 'ko'), part('languages[]', 'en'), part('prompt', 'Short directions or notes from a director editing a 3D previs: camera, shots, characters, blocking.' if lang == 'en' else '3D 블록아웃 편집 중인 감독의 짧은 지시나 노트. 카메라, 컷, 인물, 동선 이야기.'), *(part('keywords[]', n) for n in [clean(x) for x in names if x][:60] if n),
        f'--{edge}\r\nContent-Disposition: form-data; name="file"; filename="note.wav"\r\nContent-Type: audio/wav\r\n\r\n'.encode(), data, f'\r\n--{edge}--\r\n'.encode()])
    try:
        with urllib.request.urlopen(urllib.request.Request(URL, body, {'Authorization': f'Bearer {key()}', 'Content-Type': f'multipart/form-data; boundary={edge}'}), timeout=120) as r: return json.loads(r.read())['text'].strip()
    except urllib.error.HTTPError as e: raise Refused({401: 'OpenAI가 API 키를 받지 않았습니다. 키를 다시 넣어 주세요', 403: 'OpenAI가 거절했습니다. 이 키에 받아쓰기 권한이 있는지 확인해 주세요', 429: 'OpenAI 사용 한도에 걸렸거나 잔액이 없습니다'}.get(e.code, f'OpenAI가 답하지 못했습니다 ({e.code})')) from None
    except (OSError, ValueError, KeyError): raise Refused('OpenAI에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요') from None

def spoken(wav, long):
    """말한 토막 [(처음, 끝)]. OpenAI는 말한 시각을 알려 주지 않으므로 조용한 곳에서 나눈다."""
    e = sp.run([tool('ffmpeg'), '-hide_banner', '-nostats', '-i', str(wav), '-af', 'silencedetect=noise=-38dB:d=0.8', '-f', 'null', '-'], capture_output=True, text=True, timeout=120).stderr
    out, at = [], 0.0
    for kind, t in re.findall(r'silence_(start|end): (-?[\d.]+)', e):
        t = max(0.0, float(t))
        if kind == 'start':
            if at is not None and t - at > .25: out.append((max(0, at - .15), min(long, t + .15)))
            at = None
        else: at = t
    if at is not None and long - at > .25: out.append((max(0, at - .15), long))
    return out

def transcribe(audio, names, use='whisper', split=False, lang='ko'):
    """[{from, to, text}] 초 단위. split이면 말한 순간마다 나눈다."""
    if use == 'openai' and not (key() and tool('ffmpeg')): raise Refused('OpenAI API 키가 없습니다. 노트 탭의 받아쓰기 설정에서 넣어 주세요')
    if use != 'openai' and not ready(): raise Refused('받아쓰기 도구가 없습니다. ./setup --voice 를 실행하세요')
    with tempfile.TemporaryDirectory(prefix='blockout-') as t:
        src, wav = Path(t)/'in', Path(t)/'in.wav'; src.write_bytes(audio)
        r = sp.run([tool('ffmpeg'), '-y', '-v', 'error', '-i', str(src), '-ar', '16000', '-ac', '1', str(wav)], capture_output=True, timeout=120)
        if r.returncode: raise Refused('녹음을 읽지 못했습니다')
        if use == 'openai':
            long = (wav.stat().st_size - 44) / 32000; cuts = [(a, min(b, a + 600)) for a, b in (spoken(wav, long) if split or long > 600 else [(0, long)])][:200]
            def one(c):
                p = sp.run([tool('ffmpeg'), '-v', 'error', '-ss', str(c[0]), '-t', str(c[1] - c[0]), '-i', str(wav), '-c:a', 'pcm_s16le', '-f', 'wav', 'pipe:1'], capture_output=True, timeout=60); return {'from': round(c[0], 2), 'to': round(c[1], 2), 'text': cloud(p.stdout, names, lang)}
            with ThreadPoolExecutor(4) as pool: return [s for s in pool.map(one, cuts) if s['text']]
        r = sp.run([tool('whisper-cli'), '-m', str(model()), '-l', os.environ.get('STUDIO_VOICE_LANG', lang), '-oj', '-of', str(Path(t)/'out'), '--prompt', ('Film camera directions. ' if lang == 'en' else '영화 카메라 지시. ') + ', '.join(names)[:400], '-f', str(wav)], capture_output=True, timeout=600)
        if r.returncode: raise Refused('받아쓰기에 실패했습니다: ' + r.stderr.decode(errors='replace')[-200:])
        d = json.loads((Path(t)/'out.json').read_text(encoding='utf-8', errors='replace'))
    out = [dict(**{'from': s['offsets']['from'] / 1000, 'to': s['offsets']['to'] / 1000}, text=s['text'].strip()) for s in d.get('transcription', [])]
    return [s for s in out if s['text'] and not (s['text'][0] in '([' and s['text'][-1] in ')]')]
