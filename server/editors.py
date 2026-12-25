"""감독의 말을 수정 목록으로 바꾸는 AI. 다른 AI를 붙이려면 여기에 클래스를 하나 추가한다.

AI는 임시 폴더에서 읽기만 하고 JSON으로 답한다. 파일을 고치거나 코드를 실행하지 않는다.
"""
import json, os, shutil, signal, subprocess as sp, tempfile
from pathlib import Path

SCHEMA = {'type': 'object', 'additionalProperties': False, 'required': ['kind', 'reply', 'ops'], 'properties': {
    'kind': {'type': 'string', 'enum': ['edit', 'question', 'note', 'more']}, 'reply': {'type': 'string'},
    'ops': {'type': 'array', 'items': {'type': 'object', 'additionalProperties': False, 'required': ['op', 'path', 'value'], 'properties': {
        'op': {'type': 'string', 'enum': ['set', 'remove']}, 'path': {'type': 'string'}, 'value': {'type': 'string'}}}}}}
PLACES = [Path.home()/'.local/bin', Path('/opt/homebrew/bin'), Path('/usr/local/bin')]
TIMEOUT = int(os.environ.get('STUDIO_AI_TIMEOUT', '420'))

class Failed(Exception): pass

class Editor:
    id = label = command = login = ''
    extra, status = (), ()
    def find(self):
        found = shutil.which(self.command)
        if found: return found
        return next((str(p) for p in [*(d/self.command for d in PLACES), *self.extra] if p.is_file() and os.access(p, os.X_OK)), None)
    def model(self):
        m = os.environ.get(f'STUDIO_{self.id.upper()}_MODEL', '').strip()
        return ['--model', m] if m else []
    def ready(self, cmd):
        try: return sp.run([cmd, *self.status], stdin=sp.DEVNULL, capture_output=True, timeout=15).returncode == 0
        except (OSError, sp.TimeoutExpired): return False
    def explain(self, text):
        low = text.lower()
        if any(w in low for w in ('usage limit', 'rate limit', 'limit reached', 'hit your', 'quota', 'out of credits', 'credit balance')): return f'{self.label} 사용 한도에 걸렸습니다. 위쪽에서 다른 AI를 고르고 다시 시도하세요.'
        if any(w in low for w in ('not logged in', '/login', 'auth login', 'unauthorized', 'login required', 'failed to authenticate', 'token expired', 'invalid api key')): return f'{self.label} 로그인이 필요합니다. 왼쪽 아래 AI 연결에서 로그인하세요.'
        return f'{self.label}가 답하지 못했습니다: ' + (text.strip()[-300:] or '이유 없음')

class Claude(Editor):
    id, label, command, login, status = 'claude', 'Claude', 'claude', 'claude auth login', ('auth', 'status')
    extra = (Path.home()/'.claude/local/claude',)
    def args(self, cmd, stage, image):
        # 그림이 있을 때만 읽기 도구를 준다. 사용자 설정, 플러그인, 훅은 읽지 않는다.
        return [cmd, '-p', '--output-format', 'json', '--json-schema', json.dumps(SCHEMA), '--safe-mode', '--restricted', '--tools', 'Read' if image else '',
                '--permission-prompts', 'none', '--no-session-persistence', *self.model()]
    def answer(self, stage, code, out, err):
        for line in reversed(out.splitlines()):
            try: r = json.loads(line)
            except ValueError: continue
            if isinstance(r, dict):
                if not code and not r.get('is_error') and isinstance(r.get('structured_output'), dict): return r['structured_output']
                raise Failed(self.explain(str(r.get('result') or '') + ' ' + err))
        raise Failed(self.explain(out[-1500:] + ' ' + err))

class Codex(Editor):
    id, label, command, login, status = 'codex', 'Codex', 'codex', 'codex login', ('login', 'status')
    extra = (Path('/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'),)
    def args(self, cmd, stage, image):
        return [cmd, 'exec', '--ephemeral', '--ignore-user-config', '--sandbox', 'read-only', '--skip-git-repo-check', '--cd', str(stage), '--color', 'never',
                '--output-schema', str(stage/'schema.json'), '-o', str(stage/'answer.json'), *(['-i', str(stage/'frame.jpg')] if image else []), *self.model(), '-']
    def answer(self, stage, code, out, err):
        if code: raise Failed(self.explain(err or out))
        try: return json.loads((stage/'answer.json').read_text(encoding='utf-8'))
        except (OSError, ValueError): raise Failed(self.explain(err or out))

ALL = {e.id: e for e in (Claude(), Codex())}

def installed(): return {k: p for k, e in ALL.items() if (p := e.find())}

def ask(which, prompt, image=None, started=None, text=False):
    """AI에게 한 번 묻고 {kind, reply, ops}를 돌려준다. ops의 value는 이미 풀린 값이다. text면 value는 글이고, JSON이 아니면 온 그대로 쓴다."""
    e = ALL.get(which); cmd = e and e.find()
    if not cmd: raise Failed('이 Mac에서 claude나 codex 명령을 찾지 못했습니다. ./setup 을 실행해 확인하세요.')
    with tempfile.TemporaryDirectory(prefix='blockout-') as t:
        stage = Path(t); (stage/'schema.json').write_text(json.dumps(SCHEMA))
        if image and Path(image).is_file():
            shutil.copyfile(image, stage/'frame.jpg')
            prompt += '\n\n가리킨 곳의 그림은 frame.jpg 입니다.' + (' 값만으로 알 수 있으면 열지 말고, 구도나 가림처럼 눈으로 봐야 할 때만 Read 도구로 보세요.' if e.id == 'claude' else '')
        else: image = None
        p = sp.Popen(e.args(cmd, stage, image), cwd=t, stdin=sp.PIPE, stdout=sp.PIPE, stderr=sp.PIPE, text=True, encoding='utf-8', errors='replace', start_new_session=True)
        if started: started(p)
        try: out, err = p.communicate(prompt, timeout=TIMEOUT)
        except sp.TimeoutExpired: stop(p); p.communicate(); raise Failed(f'{e.label}가 {TIMEOUT // 60}분 안에 답하지 못해 멈췄습니다.')
        a = e.answer(stage, p.returncode, out, err)
    ops = []
    for o in a.get('ops') or []:
        op = {'op': o.get('op'), 'path': o.get('path')}
        if op['op'] == 'set':
            try: op['value'] = json.loads(o.get('value', ''))
            except ValueError:
                if not text: raise ValueError(f"{o.get('path')}의 value가 올바른 JSON이 아닙니다: {str(o.get('value'))[:120]}")
                op['value'] = None
            if text and not isinstance(op['value'], str): op['value'] = str(o.get('value') or '')
        ops.append(op)
    return dict(kind=a.get('kind'), reply=str(a.get('reply', ''))[:2000], ops=ops)

def stop(p):
    try: os.killpg(p.pid, signal.SIGTERM)
    except (ProcessLookupError, PermissionError): pass
