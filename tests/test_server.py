"""python3 -m unittest discover tests   (가짜 claude·codex로 시험한다. 실제 계정은 쓰지 않는다.)"""
import http.client, json, os, shutil, socket, stat, subprocess as sp, sys, tempfile, time, unittest
from pathlib import Path
from fixtures import ROOT, copy_sample, copy_studio
sys.path.insert(0, str(ROOT))
from server import check, context, editors, media, takes
from server.docs import Refused, Store
from server.jobs import Notes

FAKE = '''#!/usr/bin/env python3
import json, os, sys
p = sys.stdin.read(); a = sys.argv[1:]; n = os.environ['FAKE_DIR']; c = os.path.join(n, 'count'); k = int(open(c).read()) if os.path.exists(c) else 0; open(c, 'w').write(str(k + 1)); open(os.path.join(n, f'prompt{k}'), 'w').write(p); open(os.path.join(n, 'args'), 'w').write(json.dumps(a))
answers = json.load(open(os.path.join(n, 'answers'))); r = answers[min(k, len(answers) - 1)]
if r == 'limit': sys.stderr.write('You hit your usage limit'); sys.exit(1)
if '-o' in a: open(a[a.index('-o') + 1], 'w').write(json.dumps(r))
else: print(json.dumps({'is_error': False, 'structured_output': r}))
'''
def edit(*ops): return dict(kind='edit', reply='바꿨습니다', ops=[dict(op=o, path=p, value='' if o == 'remove' else json.dumps(v)) for o, p, v in ops])

class Base(unittest.TestCase):
    def setUp(self):
        self.t = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.t)
        copy_sample(self.t)
        self.s = Store('sample', self.t)
        w = self.s.all(); self.assertEqual(check.world(w, ['film', *(f'scene/{k}' for k in w['scenes']), *(f'set/{k}' for k in w['sets']), *(f'asset/{k}' for k in w['assets'])]), [])
    def cam(self, i='s3'): return next(s for s in self.s.load('scene/chase')['shots'] if s['id'] == i)['camera']

class Documents(Base):
    def test_figures(self):
        self.s.commit([dict(op='set', path='film/figures', value='detailed')], '인물 모습'); self.assertEqual(self.s.load('film')['figures'], 'detailed')
        with self.assertRaises(Refused): self.s.commit([dict(op='set', path='film/figures', value='x')], '인물 모습')
        P = 'scene/chase/shots/s3/figures'; self.s.commit([dict(op='set', path=P, value='core')], '컷의 인물 모습'); self.assertEqual(next(x for x in self.s.load('scene/chase')['shots'] if x['id'] == 's3')['figures'], 'core')
        with self.assertRaises(Refused): self.s.commit([dict(op='set', path=P, value='x')], '컷의 인물 모습')
    def test_history(self):
        a = self.s.load('scene/chase'); p = 'scene/chase/shots/s3/camera/keys/0/distance'; old = a['shots'][2]['camera']['keys'][0]['distance']
        for v in (3, 4): self.s.commit([dict(op='set', path=p, value=v)], '카메라 거리')
        self.s.commit([dict(op='set', path='scene/chase/title', value='새 제목'), dict(op='set', path=p, value=5)], '제목', by='Claude')
        r = self.s.log(); top = r['rows'][0]; self.assertEqual((r['at'], [x['n'] for x in r['rows']]), (3, [3, 2, 1])); self.assertEqual((top['by'], top['docs'], top['count'], top['cams'][0]['after']['keys'][0]['distance']), ('Claude', ['scene/chase'], 1, 5))
        first = r['rows'][2]; self.assertEqual((first['docs'], first['cams'][0]['shot'], first['cams'][0]['before']['keys'][0]['distance']), ([], 's3', old)); self.assertEqual(len(self.s.log(2)['rows']), 2)
        after1 = json.loads(json.dumps(a)); after1['shots'][2]['camera']['keys'][0]['distance'] = 3
        self.s.restore(1, '되돌림'); self.assertEqual(self.s.load('scene/chase'), after1); self.assertEqual(self.s.state(), dict(at=4, top=4)); self.s.step(True); self.assertEqual(self.s.load('scene/chase')['title'], '새 제목'); self.s.step(False)
        self.s.restore(0, '처음'); self.assertEqual(self.s.load('scene/chase'), a); self.assertRaises(Refused, self.s.restore, 5, 'x'); self.assertRaises(Refused, self.s.restore, 9, 'x')
    def test_edit_undo_redo(self):
        before = self.s.load('scene/chase'); self.s.commit([dict(op='set', path='scene/chase/shots/s3/camera/keys/0/elevation', value=20)], '높이'); self.assertEqual(self.cam()['keys'][0]['elevation'], 20)
        after = self.s.load('scene/chase'); self.assertEqual([s for s in after['shots'] if s['id'] != 's3'], [s for s in before['shots'] if s['id'] != 's3'])
        self.s.step(True); self.assertEqual(self.s.load('scene/chase'), before); self.s.step(False); self.assertEqual(self.s.load('scene/chase'), after)
        self.assertRaises(Refused, self.s.step, False)
    def test_sorted_and_added(self):
        self.s.commit([dict(op='set', path='scene/chase/shots/s2b', value=dict(id='s2b', end=4, camera=self.cam('s2'))), dict(op='set', path='scene/chase/actors/dog', value=dict(asset='ball', pos=[0, 0, 0]))], '추가')
        d = self.s.load('scene/chase'); self.assertEqual([s['id'] for s in d['shots']][:3], ['s1', 's2b', 's2']); self.assertEqual(d['actors'][-1]['id'], 'dog')
    def test_bad_edits_are_refused(self):
        P = 'scene/chase/'
        for op in [dict(op='set', path=P + 'shots/s3/camera/keys/0/lens', value='넓게'), dict(op='set', path=P + 'shots/s3/camera/target', value='nobody'), dict(op='set', path=P + 'actors/x', value=dict(asset='ufo')), dict(op='remove', path=P + 'actors/red'),
                   dict(op='set', path='scene/../../x', value={}), dict(op='set', path='asset/../x', value={}), dict(op='remove', path='set/city-street'), dict(op='set', path=P + 'shots', value=[]), dict(op='set', path=P + 'shots', value=5), dict(op='set', path=P + 'actors/red/keys', value=[{'t': 1}, {'t': 1}]), dict(op='set', path=P + 'actors/red/color', value='url(x)'), dict(op='set', path=P + 'shots/s3/end', value=float('nan'))]:
            with self.subTest(op): self.assertRaises(Refused, self.s.commit, [op], 'x')
        self.assertEqual(self.s.state()['at'], 0)
    def test_shared_asset_users(self):
        w = self.s.all(); self.assertEqual(sorted(check.users(w, 'asset/red')), ['blast', 'chase', 'crash']); self.assertEqual(sorted(check.users(w, 'set/city-street')), ['chase', 'crash'])
    def test_locked_shot(self):
        self.s.commit([dict(op='set', path='scene/chase/shots/s3/status', value='locked')], '확정')
        for p, v in (('s3/action', 'x'), ('s2/end', 5)): self.assertRaises(Refused, self.s.commit, [dict(op='set', path=f'scene/chase/shots/{p}', value=v)], 'x', 'AI', True)
        self.s.commit([dict(op='set', path='scene/chase/shots/s1/action', value='x')], 'x', 'AI', True)

class Cut(Base):
    def setUp(self):
        super().setUp(); self.edit = dict(clips=[dict(id='c1', scene='chase', shot='s1'), dict(id='c2', scene='chase', shot='s2', **{'in': .5}, out=1.5, speed=.5), dict(id='c3', scene='blast', shot='s1')], over=[dict(id='b1', on='c2', at=.5, scene='chase', shot='s3', out=1)])
        self.s.commit([dict(op='set', path='film/edit', value=self.edit)], '편집본')
    def test_times(self):
        c = context.cuts(self.s.all()); self.assertTrue(c['저장됨']); self.assertEqual([x['시각'] for x in c['clips'][:2]], [[0, 3], [3, 5]]); self.assertEqual(c['over'][0]['시각'], [3.5, 4.5])
        self.s.commit([dict(op='remove', path='film/edit')], '처음으로'); c = context.cuts(self.s.all()); self.assertFalse(c['저장됨']); self.assertEqual(len(c['clips']), sum(len(s['shots']) for s in self.s.all()['scenes'].values()))
    def test_refused(self):
        for path, v in (('clips/c2/shot', 'none'), ('clips/c2/out', .2), ('clips/c2/speed', 0), ('over/b1/on', 'c9'), ('over/b1/at', -1), ('clips', []), ('clips/c1/id', 'c2'), ('over/b1/in', 'x')):
            with self.subTest(path): self.assertRaises(Refused, self.s.commit, [dict(op='set', path='film/edit/' + path, value=v)], 'x')
    def test_follows_removed_shot_and_clip(self):
        self.s.commit([dict(op='remove', path='scene/chase/shots/s3')], '컷 지우기'); self.assertEqual(self.s.load('film')['edit']['over'], []); self.s.step(True); self.assertEqual(self.s.load('film')['edit'], self.edit)
        self.s.commit([dict(op='remove', path='film/edit/clips/c2')], '빼기'); e = self.s.load('film')['edit']; self.assertEqual(([c['id'] for c in e['clips']], e['over']), (['c1', 'c3'], []))
    def test_takes(self):
        t = dict(start=3, end=4, action='클로즈업', camera=self.cam()); self.s.commit([dict(op='set', path='scene/chase/takes/t1', value=t), dict(op='set', path='film/edit/over/b1/shot', value='t1')], '다른 앵글'); self.assertEqual(self.s.load('scene/chase')['takes'][0]['id'], 't1')
        for bad in (dict(t, start=5), dict(t, camera=None), {k: v for k, v in t.items() if k != 'start'}): self.assertRaises(Refused, self.s.commit, [dict(op='set', path='scene/chase/takes/t2', value=bad)], 'x')
        self.assertRaises(Refused, self.s.commit, [dict(op='set', path='scene/chase/takes/s1', value=t)], 'x')

@unittest.skipUnless(shutil.which('ffmpeg'), 'ffmpeg 없음')
class Voice(unittest.TestCase):
    """가짜 OpenAI와 가짜 키체인으로 받아쓰기를 시험한다."""
    KEY = 'sk-test-' + 'a' * 30
    def setUp(self):
        from server import voice; import http.server, threading
        self.v, self.t, self.got = voice, Path(tempfile.mkdtemp()), []; got = self.got
        class H(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a): pass
            def do_POST(self):
                body = self.rfile.read(int(self.headers['Content-Length'])); got.append((self.headers['Authorization'], body)); ok = self.headers['Authorization'] == 'Bearer ' + Voice.KEY; out = json.dumps({'text': f'말 {len(got)}'} if ok else {'error': 'no'}).encode()
                self.send_response(200 if ok else 401); self.send_header('Content-Length', str(len(out))); self.end_headers(); self.wfile.write(out)
        self.web = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H); threading.Thread(target=self.web.serve_forever, daemon=True).start()
        safe = self.t/'security'; safe.write_text(f'''#!{sys.executable}
import sys, os, re
f = {str(self.t / 'chain')!r}; a = sys.argv[1:]; open({str(self.t / 'argv')!r}, 'a').write(' '.join(a) + chr(10))
if a == ['-i']: open(f, 'w').write(re.search(r'-w (\\S+)', sys.stdin.read())[1])
elif a[0].startswith('find'): sys.exit(44) if not os.path.exists(f) else print(open(f).read())
elif a[0].startswith('delete') and os.path.exists(f): os.unlink(f)
'''); safe.chmod(0o755); self.old = voice.SAFE, voice.URL; voice.SAFE, voice.URL = str(safe), f'http://127.0.0.1:{self.web.server_port}/'; voice._key[:] = [None, False]
    def tearDown(self): self.web.shutdown(); self.web.server_close(); self.v.SAFE, self.v.URL = self.old; self.v._key[:] = [None, False]; shutil.rmtree(self.t)
    def test_key_and_words(self):
        v = self.v; self.assertIsNone(v.key())
        for bad in ('', 'hello', 'sk-short', 'sk-' + 'a' * 20 + ' -x', 'sk-' + 'a' * 20 + '\nadd'): self.assertRaises(Refused, v.keep, bad)
        v.keep(self.KEY); self.assertEqual(v.key(), self.KEY); self.assertNotIn(self.KEY, (self.t/'argv').read_text())
        wav = self.t/'a.wav'; sp.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='if(between(t,1,2)+between(t,4,5.5),0.5*sin(2500*t),0)':d=7", str(wav)], check=True); a = wav.read_bytes()
        one = v.transcribe(a, ['레드', '<b>\n거리'], 'openai'); self.assertEqual(len(one), 1); self.assertEqual(one[0]['text'], '말 1'); body = self.got[0][1]; self.assertIn(b'gpt-transcribe', body); self.assertIn('레드'.encode(), body); self.assertNotIn(b'<b>', body); self.assertIn(b'RIFF', body)
        two = v.transcribe(a, [], 'openai', split=True); self.assertEqual(len(two), 2); self.assertAlmostEqual(two[0]['from'], .85, delta=.1); self.assertAlmostEqual(two[1]['from'], 3.85, delta=.1)
        v.keep('sk-other-' + 'b' * 20)
        with self.assertRaises(Refused) as e: v.transcribe(a, [], 'openai')
        self.assertNotIn('sk-', str(e.exception)); v.forget(); self.assertIsNone(v.key()); self.assertRaises(Refused, v.transcribe, a, [], 'openai')

class Connecting(unittest.TestCase):
    """가짜 설치 파일과 가짜 로그인으로 AI 연결을 시험한다."""
    def setUp(self):
        from server import connect; self.c = connect.Connect(); self.t = Path(tempfile.mkdtemp()); self.places, self.env = editors.PLACES, dict(os.environ); self.extra = editors.ALL['claude'].extra; editors.PLACES = [self.t]; editors.ALL['claude'].extra = (); os.environ['PATH'] = '/usr/bin:/bin'
        self.assertIsNone(editors.ALL['claude'].find(), '시험용 PATH에 진짜 claude가 있습니다'); self.cli = self.t/'src'; self.cli.write_text(f'''#!/bin/sh
case "$2" in
status) test -f {self.t}/in;;
login) echo "$3" > {self.t}/how; echo "visit: https://claude.ai/oauth/authorize?x=1"; echo "https://evil.example/x"; while [ ! -f {self.t}/go ]; do sleep .05; done; [ -f {self.t}/no ] || touch {self.t}/in;;
logout) rm -f {self.t}/in;;
esac'''); (self.t/'install.sh').write_text(f'#!/bin/sh\ncp {self.cli} {self.t}/claude; chmod +x {self.t}/claude'); os.environ['STUDIO_INSTALL_URL'] = (self.t/'install.sh').as_uri()
    def tearDown(self): self.c.do('claude', 'stop'); editors.PLACES = self.places; editors.ALL['claude'].extra = self.extra; os.environ.clear(); os.environ.update(self.env); shutil.rmtree(self.t)
    def one(self): return self.c.state()[0]
    def until(self, f):
        for _ in range(100):
            if f(self.one()): return self.one()
            time.sleep(.05)
        self.fail(self.one())
    def test_install_and_login(self):
        self.assertEqual((self.one()['installed'], self.one()['signed']), (False, False)); self.assertRaises(Refused, self.c.do, 'claude', 'login'); self.assertRaises(Refused, self.c.do, 'claude', 'rm'); self.assertRaises(Refused, self.c.do, 'gemini', 'login')
        self.c.do('claude', 'install'); self.assertIsNone(self.until(lambda a: not a['doing'])['error']); self.assertTrue(self.one()['installed'])
        self.c.do('claude', 'login'); a = self.until(lambda a: a['url']); self.assertEqual((a['url'], a['signed']), ('https://claude.ai/oauth/authorize?x=1', False)); (self.t/'go').touch(); a = self.until(lambda a: not a['doing']); self.assertEqual((a['signed'], a['url'], a['error']), (True, None, None)); self.assertEqual((self.t/'how').read_text(), '--claudeai\n')
        self.c.do('claude', 'logout'); self.assertFalse(self.one()['signed']); (self.t/'no').touch(); self.c.do('claude', 'login', 'api'); self.assertIn('끝나지', self.until(lambda a: not a['doing'])['error']); self.assertEqual((self.t/'how').read_text(), '--console\n')
        (self.t/'go').unlink(); self.c.do('claude', 'login'); self.until(lambda a: a['url']); self.c.do('claude', 'stop'); self.assertIsNone(self.until(lambda a: not a['doing'])['error'])
    def test_strange_installer(self):
        (self.t/'install.sh').write_text('<html>지역 제한</html>'); self.c.do('claude', 'install'); self.assertIn('예상과', self.until(lambda a: not a['doing'])['error']); self.assertFalse(self.one()['installed'])

class Exporting(unittest.TestCase):
    def test_lost_page(self):
        """화면이 사라지면 FFmpeg와 쓰다 만 파일을 치운다."""
        from server import export
        with tempfile.TemporaryDirectory() as tmp:
            t = Path(tmp)
            id = export.start(t, dict(file=['a.mp4'], w=16, h=16, width=16, height=16, fps=24))
            job = export.JOBS[id]
            export.frame(id, bytes(16 * 16 * 4))
            export.sweep()
            self.assertIn(id, export.JOBS)
            job['seen'] -= 500
            export.sweep()
            self.assertEqual((export.JOBS, list(t.iterdir())), ({}, []))
            self.assertIsNotNone(job['p'].poll())
            self.assertTrue(job['p'].stdin.closed and job['p'].stderr.closed)
            self.assertRaises(Refused, export.frame, id, b'')

class Motions(Base):
    def test_bvh(self):
        """막대 사람이 앞으로 1초 걷는 BVH. 처음 보는 쪽이 +X가 되고 거리는 다리 길이로 나뉜다."""
        from server import motion; bone = lambda n, o, *k: f'JOINT {n}\n{{\nOFFSET {o}\nCHANNELS 3 Zrotation Yrotation Xrotation\n' + (''.join(k) or 'End Site\n{\nOFFSET 0 -.1 0\n}\n') + '}\n'
        side = lambda s, x: bone(s + 'UpLeg', f'{x} 0 0', bone(s + 'Leg', '0 -4 0', bone(s + 'Foot', '0 -4 0', bone(s + 'ToeBase', '0 -.5 1')))); arm = lambda s, x: bone(s + 'Arm', f'{x} 4 0', bone(s + 'ForeArm', '0 -2.500 0', bone(s + 'Hand', '0 -2.500 0')))
        body = 'HIERARCHY\nROOT Hips\n{\nOFFSET 0 0 0\nCHANNELS 6 Xposition Yposition Zposition Zrotation Yrotation Xrotation\n' + side('Left', 1) + side('Right', -1) + bone('Spine', '0 1 0', bone('Neck', '0 5 0', bone('Head', '0 1 0')), arm('Left', 2), arm('Right', -2)) + '}\n'; n = body.count('JOINT')
        text = body + 'MOTION\nFrames: 61\nFrame Time: .0166667\n' + ''.join(f'0 8.5 {i * .1} ' + '0 ' * (3 + 3 * n) + '\n' for i in range(61)); rows, a = motion.convert(text)
        self.assertEqual((a['seconds'], a['turn'], a['loop']), (1.0, 0.0, False)); self.assertAlmostEqual(a['travel'][0], 6 / (8 * 1.068), delta=.01); self.assertAlmostEqual(a['travel'][1], 0, delta=.01); [self.assertAlmostEqual(abs(rows[9][6 + 4 * k]), 1, delta=.05) for k in range(13)]
        for bad in ('', 'HIERARCHY', text.replace('LeftLeg', 'Tail'), text[:-40]): self.assertRaises(Refused, motion.convert, bad)
    def test_use(self):
        op = lambda **m: [dict(op='set', path='scene/chase/actors/red/motions', value=[m])]; self.s.commit(op(t=1, use='punch'), 'a')
        for bad in (dict(t=1, use='nope'), dict(use='punch'), dict(t=2, use='punch', until=1)): self.assertRaises(Refused, self.s.commit, op(**bad), 'b')
        for k, m in self.s.all()['motions'].items(): self.assertEqual((self.t/f'library/motions/{k}.bin').stat().st_size, 8 + 2 * 55 * (round(m['seconds'] * 30) + 1), k)

class Athletes(Base):
    def test_joints_and_ball(self):
        op = lambda k, v, i='star': dict(op='set', path=f'scene/chase/actors/{i}/{k}', value=v); bad = lambda *o: self.assertRaises(Refused, self.s.commit, list(o), 'b')
        self.s.commit([dict(op='set', path='asset/player', value=dict(kind='person', name='선수', body='athlete')), dict(op='set', path='scene/chase/actors/star', value=dict(id='star', asset='player', pos=[0, 0, 0])), dict(op='set', path='scene/chase/actors/orb', value=dict(id='orb', asset='basketball', pos=[1, 0, 0]))], 'a')
        self.s.commit([op('joints', [dict(t=0, **{'as': 'run'}), dict(t=1, crouch=.5, armL=[90, 10, 20])]), op('actions', [dict(do='jump', t=1, height=.9, hang=.4), dict(do='reach', t=1, until=2, at='orb', hand='r')]), op('ball', [dict(t=0, by='star', at=[.4, 1, .3], go='bounce'), dict(t=2, at=[3, 3, 0])], 'orb')], 'c')
        bad(op('joints', [dict(t=0, **{'as': 'fly'})])); bad(op('joints', [dict(t=1), dict(t=1)])); bad(op('ball', [dict(t=0, by='ghost', at=[0, 1, 0])], 'orb')); bad(op('ball', [dict(t=0)], 'orb')); bad(op('motions', [dict(t=0, use='run')]))

class Details(Base):
    def test_details(self):
        P = 'scene/chase/details'; who = 'red'; one = dict(t=1, end=2, of=who, part='hands', text='both hands on the rail', note='난간을 잡는다', hide='arms')
        self.s.commit([dict(op='set', path=P + '/b', value=dict(one, t=1.5)), dict(op='set', path=P + '/a', value=one), dict(op='set', path=P + '/c', value=dict(t=0, end=9, text='Dust.', part='light'))], 'a'); self.assertEqual([d['id'] for d in self.s.load('scene/chase')['details']], ['c', 'a', 'b'])
        for x in (dict(end=.5), dict(of='ghost'), dict(part='x'), dict(hide='legs'), dict(of=None), dict(t=None), dict(text='x' * 601)):
            with self.subTest(x), self.assertRaises(Refused): self.s.commit([dict(op='set', path=P + '/z', value={**one, **x})], 'b')

class Poses(Base):
    def test_poses_made_in_a_scene(self):
        P = 'scene/chase/poses'; key = dict(op='set', path='scene/chase/actors/red/keys/0/pose', value='rail'); self.assertRaises(Refused, self.s.commit, [key], 'a')
        self.s.commit([dict(op='set', path=P + '/rail', value=dict(name='난간 잡기', lean=9, shoulder=[32, 32], armx=[10, -10])), key], 'b')
        for x in (dict(lean='a'), dict(shoulder=5), dict(armx=[1, 999]), dict(wing=1)):
            with self.subTest(x), self.assertRaises(Refused): self.s.commit([dict(op='set', path=P + '/z', value=x)], 'c')
        with self.assertRaises(Refused): self.s.commit([dict(op='set', path=P + '/sit', value=dict(lean=1))], 'd')
        with self.assertRaises(Refused): self.s.commit([dict(op='remove', path=P + '/rail')], 'e')

    def test_mouth_and_face(self):
        P = 'scene/chase/actors/red'; self.s.commit([dict(op='set', path=P + '/mouth', value=[[0, 0], [.2, .8], [.4, 0]]), dict(op='set', path=P + '/face', value=[[0, -20, 10], [2, 30, 0]])], 'a')
        for k, v in (('mouth', [[0, 2]]), ('mouth', [[0, 0], [0, 1]]), ('mouth', []), ('mouth', [[0, 0, 0]]), ('mouth', 'x'), ('face', [[0, 0]]), ('face', [[0, 120, 0]]), ('face', [['a', 0, 0]])):
            with self.subTest((k, v)), self.assertRaises(Refused): self.s.commit([dict(op='set', path=f'{P}/{k}', value=v)], 'b')
        self.s.commit([dict(op='set', path=P + '/snout', value=True)], 'scene snout')
        with self.assertRaises(Refused): self.s.commit([dict(op='set', path=P + '/snout', value='yes')], 'invalid')
        self.s.commit([dict(op='set', path='asset/red/snout', value=True)], 'c')
        with self.assertRaises(Refused): self.s.commit([dict(op='set', path='asset/red/snout', value='yes')], 'd')

class Takes(Base):
    """AI 영상. 가짜 힉스필드(tests/fake_higgsfield.py)로 시험하므로 크레딧이 들지 않는다."""
    def setUp(self):
        super().setUp(); self.d = self.t/'hf'; self.d.mkdir(); fake = ROOT/'tests/fake_higgsfield.py'; fake.chmod(0o755); (self.d/'out.mp4').write_bytes(b'v' * 4000)
        self.keep = (takes.ROOT, takes.EVERY); takes.ROOT, takes.EVERY = self.t, .05; os.environ.update(STUDIO_HIGGSFIELD=str(fake), FAKE_HF=str(self.d)); takes.ACCOUNT.at = 0; self.k = takes.Takes(self.s)
        (self.t/'library/refs/takes').mkdir(parents=True, exist_ok=True); (self.t/'library/refs/takes/a.png').write_bytes(b'png'); (self.t/'exports/sample/ai').mkdir(parents=True); (self.t/'exports/sample/ai/c.mp4').write_bytes(b'clip')
    def tearDown(self):
        self.until(lambda: not self.k.watching); takes.ROOT, takes.EVERY = self.keep; [os.environ.pop(k) for k in ('STUDIO_HIGGSFIELD', 'FAKE_HF')]; super().tearDown()
    def until(self, f):
        for _ in range(200):
            if f(): return True
            time.sleep(.05)
        self.fail('끝나지 않았습니다')
    def calls(self, *head): return [c for c in map(json.loads, (self.d/'log').read_text().splitlines()) if c[:len(head)] == list(head)]
    def ask(self, **kw):
        data = dict(resolution='720p', seconds=5, video='c.mp4',
                    images=[dict(file='takes/a.png', role='ref', at=1.5)],
                    scene='chase', shots=['s1'], **{'from': 0, 'to': 5})
        data.update(kw)
        data.setdefault('prompt', '@Video1 a "dog"; $(x)' if data['video'] or data.get('reuse') else 'a dog')
        return self.k.quote(data)

    def test_broken_references_stop_before_upload(self):
        for bad in (dict(prompt='@Video1', video=None), dict(prompt='@Video2'),
                    dict(prompt='@Image2'), dict(prompt='@Image01'), dict(prompt='@Image0'),
                    dict(prompt='@Image1', images=[dict(file='takes/a.png', role='start')]),
                    dict(images=[None]), dict(images=[{}]), dict(images=[dict(file='takes/missing.png')]),
                    dict(images=[dict(file='takes/a.png', role='other')])):
            with self.subTest(bad), self.assertRaises(Refused):
                self.ask(**bad)
        self.assertFalse((self.d/'log').exists())
        self.assertTrue((self.t/'exports/sample/ai/c.mp4').exists())
        self.assertFalse(self.k.quotes)

    def test_reference_settings_round_trip(self):
        q = self.ask(prompt='@Image1 and @Video1', set=dict(story=False, details=True, optics=False, ignored=True))
        take = self.k.quotes[q['id']]['take']
        self.assertEqual(take['set'], dict(story=False, details=True, optics=False))
        self.assertEqual(take['images'][0]['at'], 1.5)

    def test_quote_make_and_receive(self):
        q = self.ask(); self.assertEqual((q['credits'], q['account']['credits']), (15, 100.5)); self.assertEqual((self.k.all(), self.calls('generate', 'create')), ([], []))
        a = self.calls('generate', 'cost')[0]; self.assertEqual(a[a.index('--mode') + 1], 'reference-to-video'); self.assertEqual(a[-2:], ['--prompt', 'Reference @Video1 a "dog"; $(x)']); self.assertLess(a.index('--video-references'), a.index('--image-references'))
        self.assertRaises(Refused, self.k.make, q['id'], 14); t = self.k.make(q['id'], 15); self.assertRaises(Refused, self.k.make, q['id'], 15); self.assertEqual(len(self.calls('generate', 'create')), 1); self.assertEqual(t['images'][0]['at'], 1.5)
        self.until(lambda: self.k.get(t['id'])['status'] == 'done'); self.assertTrue(self.k.media(t['id'] + '.mp4').is_file() and self.k.media(t['id'] + '.ref.mp4').is_file())
        self.k.act(t['id'], 'pick'); self.assertTrue(self.k.get(t['id'])['picked']); self.k.act(t['id'], 'hide'); self.assertTrue(self.k.media(t['id'] + '.mp4').is_file()); self.assertRaises(Refused, self.k.media, '../film.json')
    def test_outside_video(self):
        """밖에서 만든 영상을 씬의 시각에 놓는다."""
        src = self.t/'내 영상.mp4'; sp.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=320x180:r=24:d=1.5', '-f', 'lavfi', '-i', 'sine=d=1.5', '-pix_fmt', 'yuv420p', str(src)], check=True); before = src.read_bytes()
        t = self.k.bring(src, src.name, 'chase', 1.5); self.assertEqual((t['from'], t['to'], t['name'], t['resolution'], t['credits'], t['status']), (1.5, 3.0, '내 영상', '180p', 0, 'done')); self.assertEqual(src.read_bytes(), before)
        v = takes.media.probe(self.k.media(t['id'] + '.view.mp4')); self.assertFalse(v['sound']); self.assertEqual(v['video']['width'], 320); self.assertTrue(takes.media.probe(self.k.media(t['id'] + '.mp4'))['sound'])
        self.k.act(t['id'], 'place', 0.25); self.assertEqual((self.k.get(t['id'])['from'], self.k.get(t['id'])['to']), (.25, 1.75)); self.k.act(t['id'], 'pick'); self.assertGreater(self.k.get(t['id'])['picked'], 1); self.k.act(t['id'], 'pick'); self.assertFalse(self.k.get(t['id'])['picked'])
        (self.t/'x.mp4').write_bytes(b'nope'); n = len(list(self.k.dir.iterdir()))
        for a in ((src, 'a', 'none', 0), (src, 'a', 'chase', -1), (src, 'a', 'chase', 999), (src, 'a', 'chase', 'x'), (self.t/'x.mp4', 'a', 'chase', 0)):
            with self.subTest(a): self.assertRaises(Refused, self.k.bring, *a)
        self.assertRaises(Refused, self.k.act, t['id'], 'place', -2); self.assertEqual((len(self.k.all()), len(list(self.k.dir.iterdir()))), (1, n))
    def test_price_rose(self):
        q = self.ask(video=None); (self.d/'mode').write_text('up'); self.assertRaises(Refused, self.k.make, q['id'], 15); self.assertEqual((self.calls('generate', 'create'), self.k.all()), ([], []))
    def test_lost_answer_is_not_sent_twice(self):
        q = self.ask(); (self.d/'mode').write_text('lost'); t = self.k.make(q['id'], 15); self.assertTrue(t['job']); self.until(lambda: self.k.get(t['id'])['status'] == 'done'); self.assertEqual(len(self.calls('generate', 'create')), 1)
    def test_failures(self):
        q = self.ask(); (self.d/'mode').write_text('refuse'); t = self.k.make(q['id'], 15); self.assertEqual(t['status'], 'failed'); self.assertIn('Something broke', t['error'])
        (self.t/'exports/sample/ai/c.mp4').write_bytes(b'clip'); (self.d/'mode').write_text('fail'); q = self.ask(); t = self.k.make(q['id'], 15); self.until(lambda: self.k.get(t['id'])['status'] == 'failed')
        for bad in (dict(seconds=2), dict(seconds=31), dict(prompt=' '), dict(resolution='4k'), dict(video='../../x.mp4'), dict(images=[dict(file='../../films/sample/film.json')]), dict(images=[dict(file='takes/a.png', role='end')] * 2)):
            with self.subTest(bad): self.assertRaises(Refused, self.ask, **bad)
    def test_restart_picks_up_the_job(self):
        q = self.ask(); takes.EVERY = 5; t = self.k.make(q['id'], 15); self.k.patch(t['id'], status='sending', job=None); takes.EVERY = .05; again = takes.Takes(self.s); self.until(lambda: again.get(t['id'])['status'] == 'done'); self.assertEqual(len(self.calls('generate', 'create')), 1); self.until(lambda: not again.watching)
    def test_modes(self):
        self.ask(video=None, images=[]); self.ask(video=None, images=[dict(file='takes/a.png', role='start')]); m = [c[c.index('--mode') + 1] for c in self.calls('generate', 'cost', 'kling4_0') if c[c.index('--resolution') + 1] == '720p']; self.assertEqual(m, ['text-to-video', 'image-to-video'])
        q = self.ask(); self.assertEqual({(o['model'], o['size']) for o in q['others']}, {('kling4_0', '1080p'), ('kling_4_5_preview', '480p'), ('kling_4_5_preview', '1080p')}); r = self.ask(video=None, reuse=q['id'], resolution='1080p'); self.assertTrue(self.k.media(r['id'] + '.ref.mp4').is_file())
        new = dict(model='kling_4_5_preview', resolution='480p'); self.assertRaises(Refused, self.ask, reuse=q['id'], video=None, **new); self.assertRaises(Refused, self.ask, video=None, images=[dict(file='takes/a.png', role=r) for r in ('ref', 'end')], **new); self.ask(video=None, seconds=45, **new); c = self.calls('generate', 'cost', 'kling_4_5_preview')[-1]; self.assertNotIn('--mode', c); self.assertNotIn('--video-references', c)
    def test_revise(self):
        old = editors.ask; seen = []; editors.ask = lambda which, prompt, image=None, **k: seen.append(prompt) or dict(kind='edit', reply='먼지를 늘렸습니다', ops=[dict(op='set', path='prompt', value='More dust.')])
        try: r = self.k.revise('claude', 'Dust.', '먼지를 더'); self.assertEqual((r['body'], r['by']), ('More dust.', 'Claude')); self.assertIn('먼지를 더', seen[0]); self.assertRaises(Refused, self.k.revise, 'claude', 'x', ' ')
        finally: editors.ask = old
        class Plain(editors.Editor):
            id = label = 'plain'; value = ''
            def find(self): return '/bin/cat'
            def args(self, cmd, stage, image): return [cmd]
            def answer(self, stage, code, out, err): return dict(kind='edit', reply='', ops=[dict(op='set', path='prompt', value=self.value)])
        editors.ALL['plain'] = e = Plain()   # 실제 claude는 따옴표 없는 글로도 답한다
        try:
            for e.value, want in (('He runs, shouting. "Go!"', 'He runs, shouting. "Go!"'), ('"He says \\"Go!\\""', 'He says "Go!"'), ('42', '42')): self.assertEqual(self.k.revise('plain', 'x', 'y')['body'], want)
            e.value = 'plain words'; self.assertRaises(ValueError, editors.ask, 'plain', 'x')
        finally: del editors.ALL['plain']

class Flyers(Base):
    def test_wrecks_and_effects_switch(self):
        P = 'scene/chase/'; op = lambda k, v: dict(op='set', path=P + k, value=v); rock = dict(id='cliff', pos=[0, 20, 0], parts=[dict(shape='rock', size=[12, 40, 12])]); w = dict(id='w1', t=1, of='cliff', at=[6, 20, 0], cut=[10, 30], power=40, tip=[1, 0, 50])
        self.s.commit([op('actors/cliff', rock), op('wrecks', [w, dict(id='w2', t=2, float=dict(count=9, at=[0, 9, 0], **{'from': 2, 'to': 8}, size=[.2, 1]), kicks=[dict(t=2.5, at=[0, 9, 0], power=20)])]), dict(op='set', path='film/effects', value='off')], 'a')
        self.assertEqual(len(self.s.load('scene/chase')['wrecks']), 2); self.assertEqual(self.s.load('film')['effects'], 'off')
        for o in [op('wrecks', [{**w, 'of': 'ghost'}]), op('wrecks', [{**w, 'cut': [30, 10]}]), op('wrecks', [w, {**w, 'id': 'w3'}]), op('wrecks', [{**w, 'pieces': 9999}]), op('wrecks', [{'id': 'x', 't': 1, 'float': {'count': 5}}]), dict(op='set', path='film/effects', value='x')]:
            with self.subTest(o): self.assertRaises(Refused, self.s.commit, [o], 'b')
    def test_course_flight_and_effects(self):
        P = 'scene/chase/'; op = lambda k, v: dict(op='set', path=P + k, value=v); bad = lambda *o: self.assertRaises(Refused, self.s.commit, list(o), 'b')
        self.s.commit([dict(op='set', path='asset/wing', value=dict(kind='person', name='나는 사람', body='flyer', plain='#12a5a6')), dict(op='set', path=P + 'actors/wing', value=dict(id='wing', asset='wing', pos=[0, 5, 0]))], 'a')
        bad(op('actors/wing/fly', [dict(t=0, at=[0, 0, 0]), dict(t=1, at=[1, 0, 0])])); bad(op('course', [dict(t=0, pos=[0, 9, 0])]))
        self.s.commit([op('course', [dict(t=0, pos=[0, 9, 0]), dict(t=3, pos=[90, 9, 0])]), op('actors/wing/fly', [dict(t=0, at=[0, 0, 0]), dict(t=1, at=[1, 0, 2], hard=True), dict(t=2, pos=[60, 9, 0], cut=True)]), op('actors/wing/joints', [dict(t=0, **{'as': 'dart'}, roll=1440)]), op('fx', [dict(id='f1', type='flash', t=1, at='wing', size=2)]), op('shots/s3/camera/space', 'course'), op('shots/s3/camera/target', 'course')], 'c')
        for o in [op('actors/wing/fly', [dict(t=0, at=[0, 0, 0], pos=[0, 0, 0])]), op('actors/wing/joints', [dict(t=0, **{'as': 'run'})]), op('actors/wing/foe', 'ghost'), op('fx', [dict(id='f1', type='boom', t=1, at='wing')]), op('fx', [dict(id='f1', type='bolt', t=1, at='wing')]), op('actors/wing/motions', [dict(t=0, use='no-such')]), op('actors/wing/tilt', [dict(t=0, roll='x')])]:
            with self.subTest(o): bad(o)
    def test_close_fight(self):
        P = 'scene/chase/'; op = lambda k, v: dict(op='set', path=P + k, value=v); who = lambda i: dict(id=i, asset='wing', fly=[dict(t=0, pos=[0, 9, 0]), dict(t=2, pos=[4, 9, 0])], motions=[dict(t=.5, use='run', **{'from': .2}, until=1.2, speed=1.4, blend=.1, out=.1, turn=20)], tilt=[dict(t=0, roll=0), dict(t=1, roll=360)])
        self.s.commit([dict(op='set', path='asset/wing', value=dict(kind='person', name='나는 사람', body='flyer')), op('actors/w1', who('w1')), op('actors/w2', who('w2'))], 'a')
        hit = dict(t=1, by='w1', to='w2', on='face', block='l', power=1.2, stop=.08, spark=1, **{'with': 'handR'}); self.s.commit([op('hits', [hit]), dict(op='set', path='film/figures', value='core')], 'b'); self.assertEqual(self.s.load('film')['figures'], 'core')
        for x in (dict(by='ghost'), dict(to='w1'), dict(on='tail'), dict(block='x'), dict(stop=3), dict(t=None)):
            with self.subTest(x), self.assertRaises(Refused): self.s.commit([op('hits', [{**hit, **x}])], 'c')
        self.s.commit([op('hits', [{**hit, 'quake': 1.5}])], 'd')
        for v in (-1, 11, 'x', True):
            with self.subTest(v), self.assertRaises(Refused): self.s.commit([op('hits', [{**hit, 'quake': v}])], 'e')
    def test_cloud_moves_and_scene_switches(self):
        op = lambda k, v: dict(op='set', path='scene/chase/' + k, value=v); press = dict(id='p', type='press', t=1, at=[0, 9, 0], size=85, depth=43, life=.8); split = dict(id='s', type='split', t=1, at=[0, 9, 0], to=[40, 9, 5], size=14, life=.2, lift=.3)
        self.s.commit([op('fx', [press, split]), op('impactPaths', True), op('fineSplash', True), op('thinTrail', True)], 'a'); s = self.s.load('scene/chase'); self.assertEqual([x['type'] for x in s['fx']], ['press', 'split']); self.assertTrue(s['impactPaths'] and s['fineSplash'] and s['thinTrail'])
        for o in [op('fx', [{**press, 'depth': -1}]), op('fx', [{**press, 'depth': 501}]), op('fx', [{**press, 'size': 0}]), op('fx', [{**press, 'at': None}]), op('fx', [{k: v for k, v in split.items() if k != 'to'}]), op('fx', [{**split, 'to': [0, 40, 0]}]), op('fx', [{**split, 'to': 'ghost'}]), op('fx', [{**split, 'lift': 4}]), op('impactPaths', 1.5), op('fineSplash', 'on'), op('thinTrail', 'on')]:
            with self.subTest(o): self.assertRaises(Refused, self.s.commit, [o], 'b')

def glb(g, extra=b''):
    import struct; j = json.dumps(g).encode(); j += b' ' * (-len(j) % 4); b = struct.pack('<9f', 0, 0, 0, 2, 0, 0, 0, 4, 0) + extra; body = struct.pack('<II', len(j), 0x4e4f534a) + j + struct.pack('<II', len(b), 0x4e4942) + b; return struct.pack('<4sII', b'glTF', 2, 12 + len(body)) + body
TRI = dict(asset=dict(version='2.0', copyright='CC0'), scene=0, scenes=[dict(nodes=[0])], nodes=[dict(children=[1], scale=[2, 2, 2]), dict(mesh=0, translation=[1, 1, 0])], meshes=[dict(primitives=[dict(attributes=dict(POSITION=0))])], accessors=[dict(bufferView=0, componentType=5126, count=3, type='VEC3', min=[0, 0, 0], max=[2, 4, 0])], bufferViews=[dict(buffer=0, byteLength=36)], buffers=[dict(byteLength=36)])
class Models(Base):
    def test_glb(self):
        from server import model; old, model.ROOT = model.ROOT, self.t
        try:
            id, d = model.add(glb(TRI), 'Old Chair', size=2, taken=['old-chair']); self.assertEqual((id, d['parts'][0]['size'], d['model']['scale'], d['model']['offset'], d['model']['credit']), ('old-chair-2', [1.0, 2.0, .01], .25, [-1.0, -.5, 0], 'CC0')); self.assertTrue((self.t/'library/models'/d['model']['file']).is_file())
            self.s.commit([dict(op='set', path=f'asset/{id}', value=d)], 'a'); self.assertEqual(model.add(glb(TRI), '의자', size=2, yaw=90)[1]['parts'][0]['size'], [.01, 2.0, 1.0])
            for bad in (b'', b'glTF', glb(TRI)[:40], glb({**TRI, 'extensionsRequired': ['KHR_draco_mesh_compression']}), glb({**TRI, 'images': [dict(uri='../../x.png')]}), glb({**TRI, 'nodes': [dict(children=[0])]}), glb({**TRI, 'scenes': [{}]})): self.assertRaises(Refused, model.add, bad, 'x')
            self.assertRaises(Refused, model.add, glb(TRI), 'x', 'person'); self.assertRaises(Refused, self.s.commit, [dict(op='set', path=f'asset/{id}/model/file', value='../x.glb')], 'b')
        finally: model.ROOT = old

class Moves(Base):
    def test_moves_are_shared_documents(self):
        s = self.s; m = s.load('move/follow-behind'); self.assertTrue(m); w = s.all(); self.assertEqual(check.world(w, [f'move/{k}' for k in w['moves']]), []); self.assertIn('뒤에서', context.moves(w)['follow-behind'])
        s.commit([dict(op='set', path='move/mine', value=dict(m, name='내 것'))], 'x'); self.assertEqual(s.load('move/mine')['id'], 'mine'); s.step(True); self.assertIsNone(s.load('move/mine'))
        for bad in (dict(m, name=''), dict(name='a', **{'from': 'scene/chase/shots/s1'}), dict(m, camera={}), dict(m, camera=dict(keys=[dict(at=0, distance=3)]))):
            if bad.get('name') == '': bad.pop('name')
            with self.assertRaises(Refused): s.commit([dict(op='set', path='move/bad', value=bad)], 'x')
        with self.assertRaises(Refused) as e: s.commit([dict(op='set', path='scene/chase/shots/s3/camera', value=dict(use='follow-behind', target='red'))], 'x')
        self.assertIn('화면이 열려', str(e.exception))

class Script(Base):
    def test_prompt_gets_old_only_when_its_picture_changes(self):
        s, C = self.s, lambda *o: self.s.commit([dict(op='set', path=p, value=v) for p, v in o], 'x'); me = 'scene/chase/shots/s3'
        C((me + '/prompt', 'A man runs.')); self.assertEqual(s.old(), []); C(('scene/chase/title', '다른 제목')); self.assertEqual(s.old(), [])
        C((me + '/action', '넘어진다')); self.assertEqual(s.old(), ['chase/s3']); self.assertEqual(s.labels()['old'], ['chase/s3'])
        C((me + '/promptOf', 'deadbeef00')); self.assertEqual(s.old(), ['chase/s3'])   # 지문은 밖에서 꾸미지 못한다
        C((me + '/promptOf', 'now')); self.assertEqual(s.old(), []); s.step(True); self.assertEqual(s.old(), ['chase/s3'])
        C((me + '/prompt', 'A man falls.')); self.assertEqual(s.old(), []); s.commit([dict(op='remove', path=me + '/prompt')], 'x'); self.assertNotIn('promptOf', self.cam())
    def test_lines(self):
        ok = dict(t=1, end=2, of='red', text='가지 마', voice='low', act='looks away', lang='ko', off=True); self.s.commit([dict(op='set', path='film/lines/l1', value=ok), dict(op='set', path='film/lines/l2', value=dict(t=3, end=4, who='man', act='nods'))], 'x')
        for bad in (dict(ok, of='sedan'), dict(ok, of='none'), dict(ok, lang='xx'), dict(ok, off='yes'), dict(ok, act='x' * 401), dict(ok, end=0)):
            with self.assertRaises(Refused): self.s.commit([dict(op='set', path='film/lines/l3', value=bad)], 'x')

class Sound(Base):
    def bring(self, *cmd, name='x.mp4', **k):
        src = self.t/name; sp.run(['ffmpeg', '-v', 'error', '-y', *cmd, str(src)], check=True); id = media.start(self.s, src, name, **k)
        for _ in range(200):
            if media.JOBS[id]['done']: return media.JOBS[id]
            time.sleep(.05)
    BEEP = ['-f', 'lavfi', '-i', "aevalsrc='if(between(t,1,1.2),0.8*sin(5000*t),0)':d=2"]
    def test_video_brings_picture_and_sound(self):
        j = self.bring('-f', 'lavfi', '-i', 'color=red:s=360x640:r=30:d=2', *self.BEEP, setup=True); self.assertIsNone(j['error']); f = self.s.load('film')
        self.assertEqual((f['width'], f['height'], f['fps']), (720, 1280, 30)); self.assertAlmostEqual(f['sound'][0]['out'], 2, delta=.05); self.assertTrue(media.shot(self.s, 1).startswith(b'\xff\xd8'))
        w = json.loads(media.find(self.s, f['sound'][0]['file'].replace('.wav', '.json')).read_text()); self.assertEqual([i for i, v in enumerate(w['peaks']) if v > 50][0], 50); self.s.step(True); self.assertNotIn('ref', self.s.load('film'))
    def test_export_puts_sound_in_place(self):
        f = self.bring(*self.BEEP, name='x.wav')['made']['sound']['file']; ins, out = media.mix(self.s, [{'file': f, 'from': .5, 'at': 1, 'len': 1.5, 'gain': 1}], 3); mp4 = self.t/'o.mp4'
        sp.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=s=64x64:d=3', *ins, *out, str(mp4)], check=True); r = sp.run(['ffmpeg', '-i', str(mp4), '-af', 'silencedetect=n=-30dB:d=0.3', '-f', 'null', '-'], capture_output=True, text=True).stderr
        self.assertAlmostEqual(float(r.split('silence_end: ')[1].split()[0]), 1.5, delta=.03)
    def test_refused(self):
        for v in (dict(file='../x.wav', at=0, out=1), dict(file='a.wav', at=-1, out=1), dict(file='a.wav', at=0, out=1, gain=9), {'file': 'a.wav', 'at': 0, 'in': 2, 'out': 1}):
            with self.assertRaises(Refused): self.s.commit([dict(op='set', path='film/sound/a1', value=v)], 'x')
        with self.assertRaises(Refused): self.s.commit([dict(op='set', path='film/lines/l1', value=dict(t=2, end=1, text='아'))], 'x')
        self.s.commit([dict(op='set', path='film/lines/l1', value=dict(t=2, end=3, who='레드', text='가자'))], 'x'); self.assertIn('lines', context.cuts(self.s.all()))
        with self.assertRaises(Refused): media.find(self.s, '../film.json')
        self.assertIn('읽을 수 없는', self.bring(*self.BEEP, name='y.wav') and self.broken())
    def broken(self):
        p = self.t/'z.mp3'; p.write_text('#EXTM3U\nhttp://example.com/a'); id = media.start(self.s, p, 'z.mp3')
        while not media.JOBS[id]['done']: time.sleep(.05)
        return media.JOBS[id]['error']

class References(Base):
    frame = dict(id='still', scene='chase', file='red/1.png', t=1.5)

    def save_frames(self, *frames):
        self.s.commit([dict(op='set', path='film/referenceFrames', value=list(frames))], 'still')

    def test_timed_stills(self):
        self.save_frames(self.frame, dict(self.frame, id='second', subject='red', window=[0, 2]))
        for bad in (dict(scene='missing'), dict(file='../escape.png'), dict(t=-1), dict(t=None),
                    dict(t=True), dict(t=float('inf')), dict(note='x' * 201), dict(subject='red'),
                    dict(window=[0, 2]), dict(subject='missing', window=[1, 2]),
                    *(dict(subject='red', window=w) for w in ([1], [1, 1], [3, 1], [-1, 1], [0, True]))):
            with self.subTest(bad), self.assertRaises(Refused):
                self.save_frames(dict(self.frame, **bad))
        with self.assertRaises(Refused):
            self.save_frames(self.frame, self.frame)

    def test_first_frame_by_id(self):
        self.s.commit([dict(op='set', path='film/referenceFrames/still',
                            value=dict(scene='chase', file='red/1.png', t=1.5))], '첫 사진')
        self.assertEqual(self.s.load('film')['referenceFrames'], [self.frame])
        self.s.commit([dict(op='remove', path='film/referenceFrames/still')], '사진 빼기')
        self.assertEqual(self.s.load('film')['referenceFrames'], [])

    def test_removed_scene_and_undo(self):
        other = dict(self.frame, id='other', scene='crash')
        self.save_frames(self.frame, other)
        self.s.commit([dict(op='remove', path='scene/chase'),
                       dict(op='set', path='film/sequences/q1/scenes', value=['crash'])], '씬 지우기')
        self.assertEqual(self.s.load('film')['referenceFrames'], [other])
        self.s.step(True)
        self.assertEqual(self.s.load('film')['referenceFrames'], [self.frame, other])

    def test_referenced_asset_must_exist(self):
        self.s.commit([dict(op='set', path='asset/guest', value=self.s.load('asset/red'))], '새 인물')
        self.save_frames(dict(self.frame, subject='guest', window=[0, 2]))
        with self.assertRaisesRegex(Refused, 'referenceFrames/still/subject'):
            self.s.commit([dict(op='remove', path='asset/guest')], '인물 지우기')

    def test_reference_images(self):
        ok = 'red/1700000000000-ab12.png'; put = lambda p, v: self.s.commit([dict(op='set', path=p, value=v)], 'x')
        put('asset/red/images/face', ok); put('asset/red/looks/wet', dict(name='젖은 옷', images=dict(outfit=ok))); put('scene/chase/actors/red/wear', 'wet'); put('asset/red/tag', 'hero')
        for p, v in (('asset/red/images/wide', ok), ('asset/red/images/face', '../../x.png'), ('scene/chase/actors/red/wear', 'none'), ('asset/blue/tag', 'hero'), ('asset/red/element', 'a b')):
            with self.assertRaises(Refused): put(p, v)
        with self.assertRaises(Refused): self.s.commit([dict(op='remove', path='asset/red/looks/wet')], 'x')
        with self.assertRaises(Refused): media.image('red', b'<svg>')

class Editors(Base):
    def setUp(self):
        super().setUp(); self.bin = self.t/'bin'; self.bin.mkdir(); self.old = dict(os.environ); os.environ.update(FAKE_DIR=str(self.bin), PATH=f"{self.bin}:{os.environ['PATH']}")
        for c in ('claude', 'codex'): p = self.bin/c; p.write_text(FAKE); p.chmod(p.stat().st_mode | stat.S_IXUSR)
        self.which = 'claude'; self.n = Notes(self.s, lambda: self.which)
    def tearDown(self): os.environ.clear(); os.environ.update(self.old); super().tearDown()
    def go(self, answers, text='좀 더 위에서', **kw):
        (self.bin/'answers').write_text(json.dumps(answers)); (self.bin/'count').unlink(missing_ok=True); id = self.n.add(dict(scene='chase', shot='s3', t=6.1, text=text, kind='request', **kw))['id']
        for _ in range(100):
            n = next(x for x in self.n.all() if x['id'] == id)
            if n['status'] not in ('queued', 'running'): return n
            time.sleep(.05)
        self.fail('끝나지 않음')
    def test_both_editors(self):
        for self.which in ('claude', 'codex'):
            n = self.go([edit(('set', 'scene/chase/shots/s3/camera/keys/0/elevation', 20 if self.which == 'claude' else 25))], still='data:image/jpeg;base64,AAAA'); self.assertEqual((n['status'], n['by']), ('done', editors.ALL[self.which].label))
            args = json.loads((self.bin/'args').read_text()); self.assertNotIn('Bash', ' '.join(args)); p = (self.bin/'prompt0').read_text(); self.assertIn('좀 더 위에서', p); self.assertIn('frame.jpg', p)
        self.assertEqual(self.cam()['keys'][0]['elevation'], 25)
    def test_retry_then_success(self):
        n = self.go([edit(('set', 'scene/chase/shots/s3/camera/target', 'nobody')), edit(('set', 'scene/chase/shots/s3/camera/target', 'red'))]); self.assertEqual(n['status'], 'done'); self.assertIn('nobody', (self.bin/'prompt1').read_text()); self.assertEqual(self.cam()['target'], 'red')
    def test_failure_leaves_scene_alone(self):
        before = self.s.load('scene/chase'); n = self.go([edit(('set', 'scene/chase/shots/s3/camera/target', 'nobody'))]); self.assertEqual(n['status'], 'failed'); self.assertEqual(self.s.load('scene/chase'), before)
        n = self.go(['limit']); self.assertIn('한도', n['reply'])
    def test_shared_change_asks_first(self):
        n = self.go([edit(('set', 'asset/red/height', 1.9))], '레드는 항상 더 크게'); self.assertEqual((n['status'], sorted(n['affects'])), ('confirm', ['blast', 'chase', 'crash'])); self.assertEqual(self.s.load('asset/red')['height'], 1.78)
        self.n.confirm(n['id'], True); self.assertEqual(self.s.load('asset/red')['height'], 1.9)
    def test_answers_in_the_chosen_language(self):
        self.n.lang = lambda: 'en'; n = self.go([dict(kind='question', reply='Who?', ops=[])], 'higher'); p = (self.bin/'prompt0').read_text(); self.assertIn('# 답하는 말\n영어(English)', p); self.assertLess(p.index('# 답하는 말'), p.index('<감독>\nhigher'))
        self.n.lang = lambda: 'ko'; self.go([dict(kind='question', reply='누구요?', ops=[])]); self.assertIn('# 답하는 말\n한국어', (self.bin/'prompt0').read_text())
    def test_question(self): n = self.go([dict(kind='question', reply='누구를 말하나요?', ops=[])]); self.assertEqual((n['status'], n['reply']), ('open', '누구를 말하나요?'))
    def test_talk_continues_in_the_same_note(self):
        n = self.go([dict(kind='question', reply='얼마나요?', ops=[]), edit(('set', 'scene/chase/shots/s3/action', 'x'))], '더 망설이게'); self.n.ask(n['id'], '한 박자')
        for _ in range(100):
            n = self.n.get(n['id'])
            if n['status'] not in ('queued', 'running'): break
            time.sleep(.05)
        self.assertEqual([m['by'] for m in n['msgs']], ['감독', 'Claude', '감독', 'Claude']); p = (self.bin/'prompt1').read_text(); self.assertIn('Claude: 얼마나요?', p); self.assertIn('<감독>\n한 박자', p)
    def test_only_the_pointed_part_is_sent_until_asked(self):
        m = {'scene': 'chase', 'from': 3, 'to': 5, 'shots': [{'id': 's2'}], 'objects': [{'id': 'red'}, {'id': 'crates#2'}]}; self.n.peek = lambda n: dict(moment=m, picture=None)
        n = self.go([dict(kind='more', reply='', ops=[]), edit(('set', 'scene/chase/shots/s2/action', 'x'))], range=[3, 5]); self.assertEqual(n['status'], 'done'); a, b = ((self.bin/f'prompt{i}').read_text() for i in (0, 1)); self.assertIn('이름만 적은 나머지', a); self.assertNotIn('이름만 적은 나머지', b)
        d = context.scene(self.s.all(), 'chase', m)['씬_관련_부분']; self.assertEqual({x['id'] for x in d['actors']}, {'red', 'crates'}); self.assertEqual([c['id'] for c in d['shots']], ['s2'])

class Bridge(unittest.TestCase):
    """진짜 서버와 MCP 연결. 화면은 열지 않는다."""
    @classmethod
    def setUpClass(c):
        c.t = Path(tempfile.mkdtemp())
        copy_studio(c.t/'s')
        with socket.socket() as s: s.bind(('127.0.0.1', 0)); c.port = s.getsockname()[1]
        c.srv = sp.Popen([sys.executable, '-m', 'server.app', '--no-open', '--no-page', '--port', str(c.port)], cwd=c.t/'s', stdout=sp.DEVNULL)
        for _ in range(100):
            try: socket.create_connection(('127.0.0.1', c.port), .2).close(); break
            except OSError: time.sleep(.05)
        c.mcp = sp.Popen(['/bin/sh', str(c.t/'s/studio'), 'mcp'], stdin=sp.PIPE, stdout=sp.PIPE, env={**os.environ, 'STUDIO_PORT': str(c.port)}, cwd=c.t); c.n = 0
        c.info = c.rpc('initialize', protocolVersion='2025-06-18', clientInfo=dict(name='codex-mcp-client'))
    @classmethod
    def tearDownClass(c):
        c.mcp.stdin.close(); c.mcp.wait(5); c.mcp.stdout.close(); c.srv.terminate(); c.srv.wait(); shutil.rmtree(c.t)
    @classmethod
    def rpc(c, method, **p):
        c.n += 1; c.mcp.stdin.write(json.dumps(dict(jsonrpc='2.0', id=c.n, method=method, params=p)).encode() + b'\n'); c.mcp.stdin.flush(); r = json.loads(c.mcp.stdout.readline()); assert r['id'] == c.n; return r['result']
    def tool(self, name, **a): r = self.rpc('tools/call', name=name, arguments=a); return r.get('isError', False), r['content'][0]['text']
    def web(self, method, path, body=None, **h):
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=5)
        try:
            c.request(method, path, body, {k.replace('_', '-'): v for k, v in h.items()})
            with c.getresponse() as response:
                response.read()
                return response.status
        finally:
            c.close()
    def test_language(self):
        page = lambda **h: self.text('GET', '/', **h); self.assertNotIn('data-lang="en"', page())   # 언어를 안 밝힌 손님은 정하지 않는다
        for lang in ('en', 'ko'): self.assertEqual(self.web('POST', '/api/lang', json.dumps(dict(lang=lang)), X_Studio='1', Content_Type='application/json'), 200); self.assertIn(f'data-lang="{lang}"', page())
        self.assertEqual(self.web('POST', '/api/lang', json.dumps(dict(lang='xx')), X_Studio='1', Content_Type='application/json'), 400)
    def text(self, method, path, **h):
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=5); c.request(method, path, None, {k.replace('_', '-'): v for k, v in h.items()}); s = c.getresponse().read().decode(); c.close(); return s
    def test_tools(self):
        self.assertEqual([t['name'] for t in self.rpc('tools/list')['tools']], ['look', 'guide', 'library', 'edit', 'films', 'media', 'video', 'refs', 'model', 'undo', 'go', 'notes'])
        self.assertEqual(json.loads(self.tool('refs', do='list')[1])['장면별_참고_사진'], [])
        bad, t = self.tool('look'); self.assertFalse(bad); self.assertIn('"red"', t); self.assertTrue(self.tool('guide')[1].startswith('주소'))
        path = 'scene/chase/shots/s3/camera/keys/0/elevation'; self.assertFalse(self.tool('edit', label='위로', ops=[dict(op='set', path=path, value='33')])[0]); f = self.t/'s/films/sample'; self.assertIn('"elevation": 33', (f/'scenes/chase.json').read_text()); self.assertEqual(json.loads((f/'.history/000001.json').read_text())['by'], 'Codex')
        self.assertIn('위로', self.tool('undo')[1]); self.assertNotIn('"elevation": 33', (f/'scenes/chase.json').read_text())
        for op, why in ((dict(op='set', path='asset/red/height', value='1.9'), '감독에게 물어보고'), (dict(op='set', path='scene/../../x', value='{}'), '')): bad, t = self.tool('edit', label='x', ops=[op]); self.assertTrue(bad); self.assertIn(why, t)
        self.assertTrue(self.tool('nope')[0]); self.assertTrue(self.tool('go', t=1)[0])
    def test_other_sites_are_refused(self):
        me = f'127.0.0.1:{self.port}'; body = json.dumps(dict(tool='undo', args={}))
        self.assertEqual(self.web('POST', '/api/hello', '{}', X_Studio='1'), 200)
        for path in ('/api/ai', '/api/edit', '/api/answer', '/api/note/say'):
            self.assertEqual(self.web('POST', path, body), 403); self.assertEqual(self.web('POST', path, body, X_Studio='1', Origin='https://evil.example'), 403)
            self.assertEqual(self.web('POST', path, body, X_Studio='1', Host='evil.example'), 403); self.assertEqual(self.web('POST', path, body, X_Studio='1', Sec_Fetch_Site='cross-site'), 403)
        for path in ('/api/state', '/api/notes', '/api/live/0123456789abcdef'): self.assertEqual(self.web('GET', path, Host='evil.example:80'), 403); self.assertEqual(self.web('GET', path, Origin='https://evil.example'), 403); self.assertEqual(self.web('GET', path, Sec_Fetch_Site='cross-site'), 403)

if __name__ == '__main__': unittest.main()
