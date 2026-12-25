"""AI 연결. 터미널 없이 공식 Claude Code와 Codex를 설치하고 로그인하게 돕는다.

스튜디오는 공식 프로그램의 로그인 명령을 실행하기만 한다. 로그인은 브라우저에 뜨는 Anthropic과 OpenAI의
화면에서 끝나고, 결과는 그 프로그램이 스스로 보관한다. 스튜디오는 비밀번호, 코드, 토큰을 받거나 읽지 않는다.
"""
import json, os, re, subprocess as sp, sys, tempfile, threading, time, urllib.request
from pathlib import Path
from . import editors
from .docs import Refused

# 공식 문서에 적힌 설치 주소: code.claude.com/docs/en/setup, learn.chatgpt.com/docs/codex/cli
KINDS = {
    'claude': dict(script='https://claude.ai/install.sh', shell='/bin/bash', login=dict(plan=['auth', 'login', '--claudeai'], api=['auth', 'login', '--console']), logout=['auth', 'logout'], site=r'https://(?:claude\.ai|claude\.com|platform\.claude\.com|console\.anthropic\.com)/\S+'),
    'codex': dict(script='https://chatgpt.com/codex/install.sh', shell='/bin/sh', login=dict(plan=['login']), logout=['logout'], site=r'https://auth\.openai\.com/\S+')}
WAIT = 600   # 로그인 창을 기다리는 시간(초)

class Connect:
    def __init__(self): self.jobs, self.known, self.lock = {}, {}, threading.Lock()
    def signed(self, id, fresh=False):
        """로그인되어 있는지. 공식 프로그램에 물어보고 1분 동안 기억한다."""
        cmd = editors.ALL[id].find()
        if not cmd: return False
        yes, at = self.known.get(id, (False, 0))
        if fresh or time.time() - at > 60: yes = editors.ALL[id].ready(cmd); self.known[id] = (yes, time.time())
        return yes
    def state(self, fresh=False):
        def one(id, e):
            j = self.jobs.get(id) or {}; busy = j.get('doing') if j.get('on') else None
            return dict(id=id, label=e.label, installed=bool(e.find()), signed=self.signed(id, fresh and not busy), doing=busy, url=j.get('url') if busy else None, error=j.get('error'))
        return [one(id, e) for id, e in editors.ALL.items()]
    def do(self, id, what, how='plan'):
        if id not in KINDS: raise Refused('모르는 AI입니다')
        if what == 'stop':
            j = self.jobs.get(id)
            if j and j['on']: j['stopped'] = True; j.get('p') and editors.stop(j['p'])
            return
        cmd, k = editors.ALL[id].find(), KINDS[id]
        if what != 'install' and not cmd: raise Refused('먼저 설치해 주세요')
        if what == 'logout':
            r = sp.run([cmd, *k['logout']], stdin=sp.DEVNULL, capture_output=True, timeout=30); self.known.pop(id, None)
            if r.returncode: raise Refused('로그아웃하지 못했습니다')
            return
        if what not in ('install', 'login') or how not in k['login']: raise Refused('모르는 요청입니다')
        with self.lock:
            if (self.jobs.get(id) or {}).get('on'): return
            j = self.jobs[id] = dict(on=True, doing=what)
        threading.Thread(target=self.run, args=(id, j, lambda: self.install(j, k) if what == 'install' else self.login(id, j, k, [cmd, *k['login'][how]])), daemon=True).start()
    def run(self, id, j, work):
        try: work()
        except Refused as e: j['error'] = None if j.get('stopped') else str(e)
        except Exception as e: j['error'] = None if j.get('stopped') else f'끝내지 못했습니다: {type(e).__name__}'
        finally: self.known.pop(id, None); j['on'] = False
    def start(self, j, cmd, **o):
        # 파이썬 경고나 출력 버퍼 때문에 주소가 늦게 보이지 않게 줄 단위로 읽는다
        j['p'] = p = sp.Popen(cmd, stdout=sp.PIPE, stderr=sp.STDOUT, text=True, encoding='utf-8', errors='replace', start_new_session=True, **o)
        if j.get('stopped'): editors.stop(p)
        return p
    def install(self, j, k):
        try:
            with urllib.request.urlopen(os.environ.get('STUDIO_INSTALL_URL') or k['script'], timeout=30) as r: text = r.read(2_000_000)
        except OSError: raise Refused('설치 파일을 받지 못했습니다. 인터넷 연결을 확인해 주세요') from None
        if not text.startswith(b'#!'): raise Refused('공식 설치 파일이 예상과 달라 멈췄습니다. 잠시 뒤 다시 해 주세요')
        with tempfile.TemporaryDirectory(prefix='blockout-') as t:
            f = Path(t)/'install.sh'; f.write_bytes(text); p = self.start(j, [k['shell'], str(f)], cwd=t, stdin=sp.DEVNULL, env={**os.environ, 'CODEX_NON_INTERACTIVE': '1'})
            late = threading.Timer(900, editors.stop, [p]); late.start(); out = p.communicate()[0]; late.cancel()
        if p.returncode: raise Refused('설치하지 못했습니다: ' + (re.sub(r'\x1b\[[\d;?]*[a-zA-Z]', '', out).strip()[-200:] or '이유 없음'))
    def login(self, id, j, k, cmd):
        """공식 로그인 명령이 스스로 브라우저를 연다. 안 열릴 때를 위해 그 주소만 화면에 넘긴다. 출력은 기록하지 않는다."""
        p = self.start(j, cmd, stdin=sp.PIPE); late = threading.Timer(WAIT, lambda: (j.update(late=True), editors.stop(p))); late.start()
        try:
            for line in p.stdout:
                m = re.search(k['site'], line)
                if m: j['url'] = m[0]
            p.wait()
        finally: late.cancel(); p.stdin.close(); p.stdout.close(); j['url'] = None
        if j.get('stopped'): return
        if j.get('late'): raise Refused('10분 동안 로그인이 끝나지 않아 멈췄습니다. 다시 눌러 주세요')
        if not self.signed(id, True): raise Refused('로그인이 끝나지 않았습니다. 다시 눌러 주세요')
