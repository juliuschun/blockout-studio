"""화면이 보내는 프레임을 FFmpeg로 묶고, 컷별 자료 폴더를 만든다."""
import atexit, json, re, subprocess as sp, threading, time, uuid
from pathlib import Path
from .docs import Refused, write
from .voice import tool

JOBS, LOCK = {}, threading.Lock()
NAME = re.compile(r'^[\w가-힣-]{1,60}(\.(mp4|png|jpg|webp|txt|json))?$')

def target(base, parts):
    if not parts or len(parts) > 4 or not all(isinstance(p, str) and NAME.match(p) for p in parts): raise Refused('내보낼 파일 이름이 올바르지 않습니다')
    p = base.joinpath(*parts); p.parent.mkdir(parents=True, exist_ok=True); return p

def start(base, d, sound=lambda: ([], [])):
    ff = tool('ffmpeg')
    if not ff: raise Refused('FFmpeg가 없습니다. 터미널에서 brew install ffmpeg 를 실행하세요')
    w, h, ow, oh, fps = (int(d[k]) for k in ('w', 'h', 'width', 'height', 'fps'))
    if not (16 <= w <= 7680 and 16 <= h <= 7680 and 16 <= ow <= 3840 and 16 <= oh <= 3840 and 1 <= fps <= 120): raise Refused('화면 크기가 올바르지 않습니다')
    ins, mix = sound(); out = target(base, d['file']); tmp = out.with_suffix('.part.mp4'); id = uuid.uuid4().hex[:12]
    cmd = [ff, '-y', '-v', 'error', '-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', f'{w}x{h}', '-framerate', str(fps), '-i', 'pipe:0', *ins, *(mix or ['-an']), '-vf', f'vflip,scale={ow}:{oh}:flags=lanczos:out_color_matrix=bt709',
           *'-c:v libx264 -pix_fmt yuv420p -colorspace bt709 -color_primaries bt709 -color_trc bt709 -preset fast -crf 16 -movflags +faststart'.split(), str(tmp)]
    p = sp.Popen(cmd, stdin=sp.PIPE, stderr=sp.PIPE)
    with LOCK:
        sweep(); idle = not JOBS
        JOBS[id] = dict(p=p, out=out, tmp=tmp, bytes=w * h * 4, n=0, seen=time.time())
    if idle: threading.Thread(target=watch, daemon=True).start()
    return id

def frame(id, data):
    j = JOBS.get(id)
    if not j: raise Refused('내보내기가 이미 끝났습니다')
    if len(data) != j['bytes']: raise Refused('프레임 크기가 다릅니다')
    try: j['p'].stdin.write(data)
    except (BrokenPipeError, OSError): err = j['p'].stderr.read().decode(errors='replace')[-300:]; drop(id); raise Refused('FFmpeg가 멈췄습니다: ' + err)
    j['n'] += 1; j['seen'] = time.time()

def finish(id):
    j = JOBS.pop(id, None)
    if not j: raise Refused('내보내기를 찾지 못했습니다')
    p = j['p']
    try:
        try:
            _, err = p.communicate(timeout=120)
        except sp.TimeoutExpired:
            p.kill()
            p.communicate()
            raise Refused('FFmpeg가 제때 끝나지 않았습니다') from None
        if p.returncode or not j['n']:
            raise Refused('영상을 만들지 못했습니다: ' + err.decode(errors='replace')[-300:])
        j['tmp'].replace(j['out'])
        return j['out']
    finally:
        j['tmp'].unlink(missing_ok=True)

def sweep(old=120):
    """화면이 사라져 프레임이 끊긴 내보내기를 치운다. 그대로 두면 FFmpeg와 쓰다 만 파일이 남는다."""
    for k in [k for k, j in list(JOBS.items()) if time.time() - j['seen'] > old]: drop(k)
def watch():
    while JOBS: time.sleep(10); sweep()
@atexit.register
def clear(): sweep(-1)

def drop(id):
    j = JOBS.pop(id, None)
    if j:
        j['p'].kill()
        j['p'].communicate()
        j['tmp'].unlink(missing_ok=True)
