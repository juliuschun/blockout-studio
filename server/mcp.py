"""Claude Code와 Codex가 스튜디오를 다루는 다리(MCP, 표준 입출력). 켜기: ./studio mcp

이 폴더에서 claude나 codex를 열면 .mcp.json, .codex/config.toml 을 보고 알아서 켠다.
여기에는 도구 설명만 있고, 실제 일은 켜져 있는 스튜디오 서버의 live.py가 한다.
"""
import json, os, subprocess as sp, sys, threading, time, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor
from .docs import ROOT

PORT = int(os.environ.get('STUDIO_PORT', 8771)); URL = f'http://127.0.0.1:{PORT}'
ABOUT = '''블록아웃 스튜디오: 감독이 브라우저 화면으로 보고 있는 3D 블록아웃 장면을 고치는 도구입니다. 감독은 대개 한국어나 영어로 말하고(감독이 쓴 말로 답합니다), 음성 인식이라 오타가 있을 수 있습니다.
- "이거", "여기", "이 구간", "좀 더 왼쪽"처럼 말하면 먼저 look을 부릅니다. 감독이 화면에서 누른 물체와 타임라인에서 끌어 고른 구간, 그 안의 부품과 카메라 값, 그림이 옵니다. 왼쪽·오른쪽은 화면 기준입니다.
- 이 대화에서 처음 고치기 전에 guide를 한 번 읽습니다. 고칠 때는 파일이 아니라 edit을 씁니다. 감독의 화면에 바로 나타나고 되돌릴 수 있습니다.
- 뜻이 분명하면 묻지 말고 고친 뒤 무엇을 어떻게 바꿨는지 한두 문장으로 답합니다. edit이 돌려준 그림으로 결과가 말과 맞는지 확인합니다.
- 감독은 스튜디오 화면 안에서도 노트를 남기고 AI와 이야기합니다. "노트 처리해"라고 하면 notes의 list로 읽고, 고친 뒤 done과 함께 무엇을 했는지 text로 답을 답니다. "나중에 고치자"는 add로 남깁니다.'''
def tool(name, title, about, props=None, need=(), read=False): return dict(name=name, title=title, description=about, inputSchema=dict(type='object', properties=props or {}, required=list(need), additionalProperties=False), annotations=dict(title=title, readOnlyHint=read, destructiveHint=False, openWorldHint=False))
S = lambda about, **k: dict(type='string', description=about, **k)
N = lambda about: dict(type='number', description=about)
B = lambda about: dict(type='boolean', description=about)
TIMES = dict(type='array', items=dict(type='number'), description='그림으로 볼 시각(초, 씬 기준). 최대 4개. 비우면 구간의 처음·중간·끝')
RANGE = dict(type='array', items=dict(type='number'), description='[시작 초, 끝 초]. 비우면 감독이 고른 구간이나 보고 있는 순간')
TOOLS = [
    tool('look', '가리킨 곳 보기', '감독이 지금 보거나 고른 순간·구간의 컷, 누른 물체, 그 안에서 보이고 움직이는 물체의 위치 변화, 카메라 변화, 관련된 씬 문서, 노트, 그림을 돌려준다. 다른 씬이나 구간도 감독의 화면을 움직이지 않고 볼 수 있다.', dict(scene=S('다른 씬을 볼 때 씬 id'), range=RANGE, object=S('물체 id를 콕 집어 볼 때'), times=TIMES, full=B('추리지 않은 씬 문서 전체. 동선이나 컷 구성을 크게 바꿀 때 true'), picture=B('그림도 받기. 기본 true')), read=True),
    tool('guide', '고치는 규칙 읽기', '좌표, 씬 문서의 모양, 카메라와 물리 값의 뜻, 수정 주소 쓰는 법. 처음 고치기 전에 한 번 읽는다.', read=True),
    tool('library', '보관함 보기', '쓸 수 있는 인물, 소품, 차, 세트, 카메라 워크 모음, 실제 사람 동작(motions). ids를 주면 그 문서 전체.', dict(ids=dict(type='array', items=dict(type='string'), description='예: asset/red, set/city-street, move/follow-behind')), read=True),
    tool('edit', '장면 고치기', '장면 값을 고친다. 검사를 통과하면 저장되고 감독의 화면에 바로 나타난다. 고친 뒤의 그림을 돌려준다. 확정한 컷은 바꿀 수 없다.', dict(
        ops=dict(type='array', description='수정 목록. 한 번에 저장된다', items=dict(type='object', properties=dict(op=S('set 또는 remove', enum=['set', 'remove']), path=S('예: scene/chase/shots/s3/camera/keys/0/azimuth'), value=S('JSON 문자열. 예: 20, [1,0,2], {"t":1}. remove면 빈 문자열')), required=['op', 'path', 'value'], additionalProperties=False)),
        label=S('되돌리기 목록에 보일 짧은 이름, 감독이 쓰는 말로. 예: 레드 왼쪽으로 0.5m'), confirmed=B('여러 씬이 함께 바뀌는 수정을 감독이 허락했을 때만 true'), scene=S('결과를 볼 씬 id. 비우면 감독이 보는 씬'), range=RANGE, times=TIMES, picture=B('고친 뒤의 그림 받기. 기본 true')), ['ops', 'label']),
    tool('films', '작품 목록과 새 작품', 'list는 작품 목록, open은 다른 작품 열기, new는 빈 작품을 만들고 열기. open과 new는 감독의 화면도 그 작품으로 바뀐다.', dict(do=S('할 일', enum=['list', 'open', 'new']), id=S('open: 작품 id. new: 폴더 이름(비우면 알아서 지음)'), title=S('new: 제목'), width=N('new: 가로(짝수). 기본 1280'), height=N('new: 세로(짝수). 기본 720')), ['do']),
    tool('media', '소리와 원본 영상', '작품에 얹은 소리, 대사, 나란히 볼 원본 영상. add는 이 Mac의 영상이나 소리 파일을 가져온다(영상이면 원본 영상과 소리가 함께 들어간다). frame은 원본 영상의 한 장면을 그림으로 준다. 시각은 모두 완성본의 초. 위치·길이·크기와 대사는 edit으로 film/sound, film/lines를 고친다.', dict(do=S('할 일', enum=['list', 'add', 'frame']), path=S('add: 파일의 전체 경로'), name=S('add: 보일 이름'), at=N('add: 시작할 시각. 기본 0'), setup=B('add: 작품의 화면 크기와 초당 장 수를 원본에 맞춤. 새 작품에서 true'), picture=B('add: 영상에서 소리만 쓰려면 false'), t=N('frame: 볼 시각')), ['do']),
    tool('video', '만든 AI 영상', '블로킹을 바탕으로 만든 AI 영상을 씬의 시각에 놓는다. 감독은 타임라인에서 블로킹과 AI 영상을 바꿔 볼 수 있다. add는 이 Mac에 있는 영상 파일을 들인다(원본은 그대로 두고 사본을 둔다). list는 목록, pick은 겹치는 것 중 타임라인에 보일 것 고르기(다시 부르면 풀림), place는 들인 영상의 시작 시각 바꾸기, hide와 show는 숨기고 꺼내기. 크레딧은 들지 않는다. 새로 만들기는 감독이 화면에서 견적을 보고 누른다.', dict(do=S('할 일', enum=['list', 'add', 'pick', 'place', 'hide', 'show']), path=S('add: 파일의 전체 경로'), scene=S('add: 씬 id'), **{'from': N('add, place: 영상의 첫 장면이 놓일 씬의 시각(초). 기본 0')}, name=S('add: 보일 이름'), prompt=S('add: 만들 때 쓴 글'), id=S('pick, place, hide, show: 영상 id')), ['do']),
    tool('refs', '참고 이미지와 이름표', '''영상 모델(Kling 등)에 줄 인물·소품·배경의 참고 이미지 칸. list는 이 작품에 나오는 것과 빈 칸, 장면별 참고 사진을 알려 준다. add는 이미지 파일을 칸에 넣기, show는 넣은 이미지 보기, remove는 빼기. 감독이 이미지를 만들어 달라고 하면 네가 가진 이미지 생성 도구로 만들어 파일로 저장한 뒤 add로 넣는다(Codex는 기본 이미지 생성 도구). 같은 인물은 front를 먼저 만들고, 나머지 칸은 그 이미지를 참고로 넣어 얼굴과 옷이 이어지게 한다. 글자나 여러 장면을 한 장에 넣지 않는다. 이미지 생성은 사용량을 빨리 쓰니 감독이 말한 것만 만든다. 겉모습 글, 이름표(tag), 다른 모습(looks), 힉스필드에 등록한 이름(element)은 edit으로 고친다.''', dict(do=S('할 일', enum=['list', 'add', 'show', 'remove']), of=S('asset/<id> 또는 set/<id>. list에서 비우면 전부'), slot=S('칸. 인물: face front side back outfit, 차·소품: main angle, 배경: wide angle day night'), look=S('다른 모습의 id. 비우면 기본'), path=S('add: 이미지 파일의 전체 경로')), ['do']),
    tool('model', '3D 모델 넣기', '이 Mac에 있는 GLB 파일을 보관함의 소품이나 탈것으로 넣는다. 움직임(애니메이션)은 쓰지 않고 모양만 쓴다. 출처와 라이선스를 감독에게 알린다.', dict(path=S('GLB 파일의 전체 경로'), name=S('보관함에 보일 이름'), kind=S('종류', enum=['prop', 'vehicle']), size=N('가장 긴 쪽의 실제 길이(m). 비우면 파일의 크기 그대로'), yaw=N('앞이 +X를 보게 돌릴 각도. 0, 90, 180, 270. 비우면 270(GLB의 앞은 보통 +Z)')), ['path']),
    tool('undo', '되돌리기', '마지막 수정을 되돌린다. redo가 true면 다시 실행한다.', dict(redo=B('다시 실행'))),
    tool('go', '화면 옮기기', '감독의 화면을 다른 씬, 컷, 시각으로 옮기거나 재생·정지한다. 감독이 보여 달라고 할 때만 쓴다.', dict(scene=S('씬 id'), shot=S('컷 id 또는 번호'), t=N('씬 기준 초'), range=dict(type='array', items=dict(type='number'), description='타임라인에 표시할 구간 [시작, 끝]'), cut=N('편집본 화면으로 가서 이 시각(편집본 기준 초)을 보여 준다'), play=B('true 재생, false 정지'), free=B('true 자유 시점, false 컷 카메라'), select=S('고를 물체 id')), read=True),
    tool('notes', '노트와 대화', '감독이 화면에 남긴 노트와 거기 달린 대화. list는 남은 노트, add는 지금 고른 물체·구간에 노트 남기기, reply는 답 달기, done은 처리한 노트를 끝냄으로 표시.', dict(do=S('할 일', enum=['list', 'add', 'reply', 'done']), text=S('add: 감독의 말 그대로. reply, done: 답할 말'), id=S('reply, done: 노트 id'), scene=S('add: 다른 씬에 남길 때'), range=RANGE, object=S('add: 물체 id')), ['do']),
]

def post(path, body, timeout=90):
    r = urllib.request.Request(URL + path, json.dumps(body).encode(), {'Content-Type': 'application/json', 'X-Studio': '1'})
    with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(r, timeout=timeout) as f: return json.loads(f.read())
def alive():
    try: return post('/api/hello', {}, 5).get('studio') == str(ROOT)
    except urllib.error.HTTPError: return False
    except (OSError, ValueError): return None
starting = threading.Lock()
def ensure():
    """스튜디오가 꺼져 있으면 켠다."""
    with starting:
        up = alive()
        if up is None:
            (ROOT/'.studio').mkdir(exist_ok=True)
            with open(ROOT/'.studio/server.log', 'ab') as log: sp.Popen([sys.executable, '-m', 'server.app', '--no-open', '--port', str(PORT)], cwd=ROOT, stdin=sp.DEVNULL, stdout=log, stderr=log, start_new_session=True)
            for _ in range(50):
                time.sleep(.2); up = alive()
                if up is not None: break
        if not up: raise RuntimeError(f'{PORT}번 포트에서 이 폴더의 스튜디오를 찾지 못했습니다. 다른 프로그램이나 예전에 켠 스튜디오가 쓰고 있으면 끄고 다시 하세요.')

def call(name, args, by):
    try: ensure(); r = post('/api/ai', dict(tool=name, args=args, by=by))
    except urllib.error.HTTPError as e:
        try: why = json.loads(e.read())['error']
        except (ValueError, KeyError): why = str(e)
        return dict(content=[dict(type='text', text=why)], isError=True)
    except Exception as e: return dict(content=[dict(type='text', text=str(e))], isError=True)
    out = [dict(type='text', text=r['text'])]
    p = r.get('picture')
    if p: out += [dict(type='text', text='그림: ' + ' / '.join(f"{f['t']}초 {f['shot']}" for f in p['frames'])), dict(type='image', mimeType=p['data'][5:].split(';', 1)[0], data=p['data'].split(',', 1)[1])]
    return dict(content=out)

def main():
    who = ['AI']; lock = threading.Lock(); pool = ThreadPoolExecutor(4)
    def send(m):
        with lock: sys.stdout.buffer.write(json.dumps(dict(jsonrpc='2.0', **m), ensure_ascii=False).encode() + b'\n'); sys.stdout.buffer.flush()
    def run(id, p): send(dict(id=id, result=call(p.get('name'), p.get('arguments') or {}, who[0])))
    for line in sys.stdin.buffer:
        try: m = json.loads(line)
        except ValueError: send(dict(id=None, error=dict(code=-32700, message='JSON이 아닙니다'))); continue
        id, method, p = m.get('id'), m.get('method'), m.get('params') or {}
        if id is None or not method: continue
        if method == 'initialize':
            n = str((p.get('clientInfo') or {}).get('name', 'AI')); who[0] = 'Claude Code' if 'claude' in n.lower() else 'Codex' if 'codex' in n.lower() else n[:40]
            send(dict(id=id, result=dict(protocolVersion=p.get('protocolVersion', '2025-06-18'), capabilities=dict(tools={}), serverInfo=dict(name='blockout-studio', title='블록아웃 스튜디오', version='1.1'), instructions=ABOUT)))
        elif method == 'ping': send(dict(id=id, result={}))
        elif method == 'tools/list': send(dict(id=id, result=dict(tools=TOOLS)))
        elif method == 'tools/call': pool.submit(run, id, p)
        else: send(dict(id=id, error=dict(code=-32601, message='없는 기능')))
    pool.shutdown()

if __name__ == '__main__': main()
