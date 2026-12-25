"""python3 tests/selftest.py [--ai]   원본을 건드리지 않게 임시 사본에서 화면 없는 Chrome으로 물리·그리기·내보내기를 잰다. --ai면 로그인된 AI에게 실제로 고치게 한다. 화면 안의 채팅으로 한 번, 바깥의 claude·codex가 도구로 한 번(사용량이 든다)."""
import json, os, shutil, socket, subprocess as sp, sys, tempfile, time, urllib.request
from pathlib import Path
R = Path(__file__).resolve().parent.parent; os.environ['PATH'] += f':/opt/homebrew/bin:/usr/local/bin:{Path.home()}/.local/bin'
with socket.socket() as s: s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]
def call(path, body=None):
    r = urllib.request.Request(f'http://127.0.0.1:{port}{path}', None if body is None else json.dumps(body).encode(), {'X-Studio': '1', 'Content-Type': 'application/json'}); return json.load(urllib.request.urlopen(r, timeout=30))
with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) if sys.version_info >= (3, 10) else tempfile.TemporaryDirectory() as t:
    c = Path(t)/'studio'; shutil.copytree(R, c, ignore=shutil.ignore_patterns('exports', '.history', '.bake', 'notes*', 'models', '__pycache__', '.studio'))
    if (R/'films/sample/notes.json').exists(): (c/'films/sample/notes.json').unlink(missing_ok=True)
    srv = sp.Popen([sys.executable, '-m', 'server.app', '--no-open', '--no-page', '--port', str(port)], cwd=c, stdout=sp.DEVNULL); chrome = None; out = {}
    try:
        for _ in range(60):
            try: state = call('/api/state'); break
            except OSError: time.sleep(.1)
        exe = os.environ.get('CHROME') or '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
        if Path(exe).exists():
            chrome = sp.Popen([exe, '--headless=new', f'--user-data-dir={t}/profile', '--no-first-run', '--no-default-browser-check', '--window-size=1440,860', *os.environ.get('CHROME_ARGS', '').split(), f'http://127.0.0.1:{port}/#selftest'], stdout=sp.DEVNULL, stderr=sp.DEVNULL)
            f = c/'exports/sample/selftest.json'
            for _ in range(int(os.environ.get('SELFTEST_SECONDS', '180')) * 4):
                if f.exists(): break
                time.sleep(.25)
            time.sleep(.3); out = json.loads(f.read_text()) if f.exists() else dict(error='시간 초과'); m = c/'exports/sample/selftest.mp4'
            if m.exists(): (R/'exports').mkdir(exist_ok=True); shutil.copyfile(m, R/'exports/selftest.mp4'); out['file'] = 'exports/selftest.mp4'
        else: out['error'] = 'Chrome 없음'
        if '--ai' in sys.argv:
            out['ai'] = {}
            for e in state['editors']:
                call('/api/editor', dict(editor=e['id'])); id = call('/api/note', dict(scene='chase', shot='s4', t=7.7, kind='request', text='빨간 애가 돌아서기 전에 한 박자만 더 멈췄다가 돌아서게 해줘'))['id']; n = {}
                for _ in range(900):
                    n = next(x for x in call('/api/notes')['notes'] if x['id'] == id)
                    if n['status'] not in ('queued', 'running'): break
                    time.sleep(.5)
                keys = next(a for a in call('/api/state')['scenes']['chase']['actors'] if a['id'] == 'red')['keys']
                out['ai'][e['id']] = dict(status=n['status'], seconds=n.get('seconds'), reply=n.get('reply'), red_keys=keys)
                if n['status'] == 'done': call('/api/undo', {})
            # 바깥의 Claude Code와 Codex가 도구를 쓰는지. Codex는 신뢰한 폴더의 설정만 읽으므로, 신뢰 기록을 남기지 않게 같은 설정을 직접 넘긴다
            m = json.loads((c/'.mcp.json').read_text()); m['mcpServers']['studio']['env'] = dict(STUDIO_PORT=str(port)); (c/'.mcp.json').write_text(json.dumps(m))
            sys.path.insert(0, str(R)); from server import editors as E; out['bridge'] = {}; spot = lambda: next(a for a in call('/api/state')['scenes']['chase']['actors'] if a['id'] == 'hurdle')['pos']
            for e in state['editors']:
                call('/api/ai', dict(tool='go', args=dict(scene='chase', t=3.5, select='hurdle'))); exe, ask, was = E.ALL[e['id']].find(), '스튜디오 화면에서 내가 누른 이거, 화면에서 왼쪽으로 50cm만 옮겨 줘', spot(); began = time.time()
                cmd = [exe, '-p', '--allowedTools', 'mcp__studio', '--no-session-persistence', ask] if e['id'] == 'claude' else [exe, 'exec', '--ephemeral', '--skip-git-repo-check', '--sandbox', 'read-only', *(x for k, v in (('command', '"/bin/sh"'), ('args', '["./studio","mcp"]'), ('env', f'{{STUDIO_PORT="{port}"}}'), ('tool_timeout_sec', '90'), ('default_tools_approval_mode', '"approve"')) for x in ('-c', f'mcp_servers.studio.{k}={v}')), ask]
                try: r = sp.run(cmd, cwd=c.resolve(), stdin=sp.DEVNULL, capture_output=True, text=True, timeout=240); said = r.stdout.strip()[-600:] or r.stderr.strip()[-600:]
                except sp.TimeoutExpired: said = '240초 안에 끝나지 않음'
                now = spot(); out['bridge'][e['id']] = dict(seconds=round(time.time() - began), before=was, after=now, history=call('/api/state')['history'], reply=said)
                if now != was: call('/api/undo', {})
    finally:
        for p in (chrome, srv):
            if p: p.terminate(); p.wait()
print(json.dumps(out, ensure_ascii=False, indent=1))
