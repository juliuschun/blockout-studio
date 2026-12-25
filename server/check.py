"""문서 검사. 통과하지 못한 수정은 저장되지 않는다. AI가 쓴 값도 여기서 걸러진다."""
import math, re

PARTS = ('hands', 'pose', 'face', 'wear', 'prop', 'place', 'light', 'etc')   # web/details.js와 같아야 한다
POSES = 'stand sit sit-floor drive ride crouch kneel lie prone crawl fall hands-up arms-crossed point reach phone carry push fight bound'.split()
STANCES = 'stand run handle guard load shoot follow glide spread tuck hang contest fall roar point proud bent'.split()   # web/engine/athlete.js와 같아야 한다
AIR = 'dash dart reach hover brace tuck plant spring cock punch kick guard palm blown cast'.split()   # web/engine/flyer.js와 같아야 한다
LIMBS = 'handL handR footL footR kneeL kneeR shinL shinR foreL foreR head face chest belly'.split()   # web/engine/flyer.js의 spots와 같아야 한다
FX = 'step shock flash splash debris puff bolt white part press split'.split()   # web/engine/sky.js와 같아야 한다
SHAPES = 'box sphere cylinder cone wedge extrude light rock ruin cloud'.split()
LIGHTS = 'day overcast dusk night indoor'.split()
COLOR = re.compile(r'^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$')
ID = re.compile(r'^[a-z0-9][a-z0-9-]{0,40}$')
WAV, MP4 = re.compile(r'^[a-z0-9-]{1,60}\.wav$'), re.compile(r'^[a-z0-9-]{1,60}\.mp4$')
SLOTS = dict(person=('face', 'front', 'side', 'back', 'outfit'), vehicle=('main', 'angle'), prop=('main', 'angle'), set=('wide', 'angle', 'day', 'night'))   # web/refs.js와 같아야 한다
IMAGE, TAG, ELEMENT = re.compile(r'^[a-z0-9-]{1,41}/[0-9a-z-]{1,40}\.(png|jpg|webp)$'), re.compile(r'^[a-z0-9][a-z0-9_-]{0,40}$'), re.compile(r'^[\w-]{1,80}$')
LANGS = ('ko', 'en', 'ja', 'zh', 'es', 'fr', 'de', 'pt', 'hi')   # web/script.js의 LANG와 같아야 한다
STATUS = ('draft', 'review', 'locked')

JOINTS = dict(lean=90, pitch=180, thigh=180, knee=180, shoulder=360, elbow=180, spread=90, head=90, armx=360, army=360, legs=60, twist=180, tilt=90, sink=.3)   # web/engine/people.js의 base와 같아야 한다
PAIRS = ('thigh', 'knee', 'shoulder', 'elbow', 'armx', 'army')

class V:
    def __init__(self): self.errors, self.own = [], []
    def bad(self, where, why): self.errors.append(f'{where}: {why}')
    def num(self, w, x, lo=-1e5, hi=1e5, need=False):
        if x is None and not need: return
        if isinstance(x, bool) or not isinstance(x, (int, float)) or not math.isfinite(x): self.bad(w, '숫자가 필요합니다')
        elif not lo <= x <= hi: self.bad(w, f'{lo}~{hi} 사이여야 합니다 (지금 {x})')
    def whole(self, w, x, lo, hi):
        self.num(w, x, lo, hi)
        if isinstance(x, float) and x != int(x): self.bad(w, '정수여야 합니다')
    def vec(self, w, x, need=False, lo=-1e4, hi=1e4):
        if x is None and not need: return
        if not isinstance(x, list) or len(x) != 3: self.bad(w, '[x,y,z] 숫자 세 개가 필요합니다')
        else: [self.num(w, v, lo, hi, True) for v in x]
    def color(self, w, x):
        if x is not None and not (isinstance(x, str) and COLOR.match(x)): self.bad(w, '색은 #rrggbb 형식입니다')
    def text(self, w, x, n=4000):
        if x is not None and (not isinstance(x, str) or len(x) > n): self.bad(w, f'{n}자 이하의 글이어야 합니다')
    def one(self, w, x, options):
        if x is not None and x not in options: self.bad(w, f'{", ".join(map(str, options))} 중 하나여야 합니다 (지금 {x!r})')
    def english(self, w, x):
        """한글로 적은 글을 옮겨 둔 영문. of는 옮길 때의 글, cast는 그때 외형들의 표시다."""
        if x is not None and not (isinstance(x, dict) and {'of', 'text'} <= set(x) <= {'of', 'text', 'cast'} and all(isinstance(v, str) and len(v) <= 1200 for v in x.values())): self.bad(w, '{of: 원래 글, text: 영문} 모양이어야 합니다')
    def curve(self, w, x, ranges):
        """[[초, 값, …], …]. 시각 순서대로."""
        if x is None: return
        if not isinstance(x, list) or not 0 < len(x) <= 2000 or not all(isinstance(k, list) and len(k) == 1 + len(ranges) for k in x): self.bad(w, f'[[초{", 값" * len(ranges)}], …] 모양이어야 합니다'); return
        last = -1
        for i, k in enumerate(x):
            self.num(f'{w}/{i}/0', k[0], 0, 600, True); [self.num(f'{w}/{i}/{n + 1}', v, lo, hi, True) for n, (v, (lo, hi)) in enumerate(zip(k[1:], ranges))]
            if isinstance(k[0], (int, float)):
                if k[0] <= last: self.bad(f'{w}/{i}', '시각이 앞의 것보다 뒤여야 합니다')
                last = k[0]
    def items(self, w, x):
        if x is None: return []
        if not isinstance(x, list) or not all(isinstance(i, dict) for i in x): self.bad(w, '객체 목록이어야 합니다'); return []
        if len(x) > 400: self.bad(w, '항목이 너무 많습니다'); return []
        return x
    def ids(self, w, xs):
        seen = set()
        for x in xs:
            i = x.get('id')
            if not isinstance(i, str) or not ID.match(i): self.bad(w, f'id가 필요합니다. 영문 소문자, 숫자, - (지금 {i!r})')
            elif i in seen: self.bad(w, f'id "{i}"가 겹칩니다')
            seen.add(i)

    def parts(self, w, xs):
        xs = self.items(w, xs)
        if len(xs) > 160: self.bad(w, '도형은 160개까지입니다')
        for i, p in enumerate(xs[:160]):
            q = f'{w}/{i}'; self.one(q, p.get('shape', 'box'), SHAPES); self.vec(q + '/pos', p.get('pos')); self.vec(q + '/size', p.get('size'), p.get('shape') != 'light', 0, 10000 if p.get('shape') == 'cloud' else 1000)
            self.vec(q + '/rot', p.get('rot')); self.vec(q + '/spin', p.get('spin')); self.color(q + '/color', p.get('color')); self.num(q + '/opacity', p.get('opacity'), .02, 1)
            self.num(q + '/intensity', p.get('intensity'), 0, 500); self.num(q + '/distance', p.get('distance'), 0, 200); self.num(q + '/bevel', p.get('bevel'), 0, 2)
            if p.get('shape') in ('rock', 'ruin', 'cloud'):
                self.num(q + '/seed', p.get('seed'), 0, 1e6); self.num(q + '/taper', p.get('taper'), .05, 3); self.num(q + '/rough', p.get('rough'), 0, 1); self.num(q + '/gap', p.get('gap'), 0, .9)
                self.num(q + '/count', p.get('count'), 1, 1200); self.num(q + '/puff', p.get('puff'), 1, 400); self.whole(q + '/fine', p.get('fine'), 1, 4); self.color(q + '/shade', p.get('shade')); hs = p.get('holes')
                if hs is not None and (not isinstance(hs, list) or len(hs) > 12): self.bad(q + '/holes', '[[x, z, 반지름], …] 12개까지입니다')
                else: [self.vec(q + '/holes', h, True) for h in hs or []]
            if p.get('shape') == 'extrude':
                pts = p.get('points')
                if not isinstance(pts, list) or not 3 <= len(pts) <= 60 or not all(isinstance(a, list) and len(a) == 2 for a in pts): self.bad(q, 'extrude에는 points [[x,y],…]가 3개 이상 필요합니다')
                else: [self.num(q, v, -500, 500, True) for a in pts for v in a]
    def worn(self, w, d, kind):
        """영상 모델에 줄 이름표, 참고 이미지, 다른 모습."""
        def one(q, x):
            im = x.get('images')
            if im is not None:
                if not isinstance(im, dict): self.bad(q + '/images', '{칸: 파일} 모양이어야 합니다')
                else:
                    for k, f in im.items():
                        if k not in SLOTS[kind]: self.bad(f'{q}/images/{k}', f"칸은 {', '.join(SLOTS[kind])} 중 하나입니다")
                        elif not isinstance(f, str) or not IMAGE.match(f): self.bad(f'{q}/images/{k}', '등록한 이미지가 아닙니다. refs 도구나 화면으로 먼저 넣으세요')
            if x.get('element') is not None and not (isinstance(x['element'], str) and ELEMENT.match(x['element'])): self.bad(q + '/element', '힉스필드에 등록한 이름은 글자, 숫자, _, - 만 씁니다')
        one(w, d); xs = self.items(w + '/looks', d.get('looks')); self.ids(w + '/looks', xs)
        if d.get('tag') is not None and not (isinstance(d['tag'], str) and TAG.match(d['tag'])): self.bad(w + '/tag', '이름표는 영문 소문자, 숫자, _, - 만 씁니다')
        for x in xs:
            q = f'{w}/looks/{x.get("id")}'; one(q, x); self.text(q + '/name', x.get('name'), 80); self.text(q + '/look', x.get('look'), 1500)
            if x.get('id') in ('base', 'etc'): self.bad(q, 'base와 etc는 쓸 수 없는 이름입니다')
        r = d.get('refs')
        if r is not None and (not isinstance(r, list) or len(r) > 60 or not all(isinstance(f, str) and IMAGE.match(f) for f in r)): self.bad(w + '/refs', '등록한 이미지 목록이어야 합니다')
    def asset(self, w, a):
        if a.get('kind') in SLOTS: self.worn(w, a, a['kind'])
        self.one(w + '/kind', a.get('kind', '?'), ('person', 'vehicle', 'prop')); self.text(w + '/name', a.get('name'), 80); self.text(w + '/look', a.get('look'), 1500); self.color(w + '/color', a.get('color'))
        self.num(w + '/mass', a.get('mass'), .01, 1e6)
        if a.get('kind') == 'person': self.num(w + '/height', a.get('height'), .3, 4); self.num(w + '/build', a.get('build'), .4, 2.5); self.one(w + '/body', a.get('body'), ('mannequin', 'pill', 'athlete', 'flyer')); self.one(w + '/snout', a.get('snout'), (True, False)); self.color(w, a.get('skin')); self.color(w, a.get('legs')); self.flyer(w, a)
        elif not a.get('parts'): self.bad(w, 'parts가 필요합니다')
        self.parts(w + '/parts', a.get('parts')); m = a.get('model')
        if m is not None:
            if not isinstance(m, dict) or a.get('kind') == 'person': self.bad(w + '/model', '소품과 탈것에만 쓸 수 있습니다')
            elif not re.match(r'^[0-9a-f]{16}\.glb$', str(m.get('file'))): self.bad(w + '/model/file', '등록한 모델이 아닙니다. model 도구나 화면으로 먼저 넣으세요')
            else: self.num(w + '/model/scale', m.get('scale'), 1e-6, 1e6, True); self.num(w + '/model/yaw', m.get('yaw'), -360, 360); self.vec(w + '/model/offset', m.get('offset'), True); self.text(w + '/model/credit', m.get('credit'), 300)
        for i, x in enumerate(self.items(w + '/wheels', a.get('wheels'))): self.vec(f'{w}/wheels/{i}', x.get('pos'), True); self.num(f'{w}/wheels/{i}', x.get('r'), .05, 5); self.num(f'{w}/wheels/{i}', x.get('w'), .02, 3)
        if not isinstance(a.get('seats', {}), dict): self.bad(w + '/seats', '객체여야 합니다')
        else: [self.vec(f'{w}/seats/{k}', v, True) for k, v in a.get('seats', {}).items()]
        self.one(w + '/pose', a.get('pose'), POSES)
    def flyer(self, w, a):
        """하늘을 나는 인물의 옷, 머리, 꼬리빛."""
        if a.get('body') != 'flyer': return
        for k in ('uniform', 'hair'):
            if a.get(k) is not None and not isinstance(a[k], dict): self.bad(f'{w}/{k}', '객체여야 합니다'); return
        for k in ('dark', 'trim', 'plate'): self.color(f'{w}/uniform/{k}', (a.get('uniform') or {}).get(k))
        h = a.get('hair') or {}; self.one(w + '/hair/style', h.get('style'), ('short', 'long')); self.color(w + '/hair/color', h.get('color')); self.color(w + '/glow', a.get('glow')); self.color(w + '/plain', a.get('plain')); self.num(w + '/trailLife', a.get('trailLife'), .02, 5); xs = self.items(w + '/cloth', a.get('cloth'))
        if len(xs) > 12: self.bad(w + '/cloth', '천은 12개까지입니다')
        for i, c in enumerate(xs[:12]):
            q = f'{w}/cloth/{i}'; self.one(q + '/at', c.get('at', '?'), ('neck', 'waist')); self.num(q + '/side', c.get('side'), -1, 1, True); self.num(q + '/width', c.get('width'), .01, 2, True); self.num(q + '/length', c.get('length'), .05, 6, True); self.num(q + '/taper', c.get('taper'), 0, 3); self.color(q + '/color', c.get('color')); self.color(q + '/lining', c.get('lining'))
    def light(self, w, l):
        if l is None: return
        if not isinstance(l, dict): return self.bad(w, '객체여야 합니다')
        self.one(w + '/preset', l.get('preset'), LIGHTS); self.color(w + '/sky', l.get('sky')); self.color(w + '/zenith', l.get('zenith')); self.color(w + '/sunColor', l.get('sunColor')); self.num(w + '/power', l.get('power'), 0, 10); self.num(w + '/ambient', l.get('ambient'), 0, 10)
        for k in ('sun', 'fog'):
            if k in l and (not isinstance(l[k], list) or len(l[k]) != 2): self.bad(f'{w}/{k}', '숫자 두 개가 필요합니다')
            elif k in l: [self.num(f'{w}/{k}', v, -360, 5000, True) for v in l[k]]
    def physics(self, w, p):
        if p is None: return
        if not isinstance(p, dict): return self.bad(w, '객체여야 합니다. 기본값은 {}')
        self.num(w + '/from', p.get('from'), 0, 600); self.num(w + '/mass', p.get('mass'), .01, 1e6); self.num(w + '/bounce', p.get('bounce'), 0, 1); self.num(w + '/friction', p.get('friction'), 0, 3); self.vec(w + '/velocity', p.get('velocity'), lo=-80, hi=80); self.vec(w + '/spin', p.get('spin'), lo=-3600, hi=3600)
    def actor(self, w, a, world, names=None):
        if 'parts' in a: self.parts(w + '/parts', a['parts'])
        elif a.get('asset') not in world['assets']: self.bad(w, f'보관함에 "{a.get("asset")}" 자산이 없습니다')
        self.vec(w + '/pos', a.get('pos')); self.num(w + '/yaw', a.get('yaw'), -7200, 7200); self.color(w + '/color', a.get('color')); self.physics(w + '/physics', a.get('physics')); self.one(w + '/pose', a.get('pose'), POSES + self.own)
        s = a.get('scale')
        if isinstance(s, list): self.vec(w + '/scale', s, lo=.01, hi=200)
        else: self.num(w + '/scale', s, .01, 200)
        if a.get('repeat') is not None:
            r = a['repeat']
            if not isinstance(r, dict): self.bad(w + '/repeat', '객체여야 합니다')
            else: self.num(w + '/repeat/count', r.get('count'), 1, 60, True); self.vec(w + '/repeat/step', r.get('step'), True)
        if a.get('wear') is not None and a['wear'] not in {l.get('id') for l in (world['assets'].get(a.get('asset')) or {}).get('looks') or []}: self.bad(w + '/wear', f'"{a["wear"]}" 모습이 이 자산의 looks에 없습니다')
        if a.get('show') is not None:
            if not isinstance(a['show'], list) or not a['show'] or not all(isinstance(r, list) and len(r) == 2 for r in a['show']): self.bad(w + '/show', '[[처음 초, 끝 초], …] 모양이어야 합니다')
            else:
                for r in a['show']:
                    [self.num(w + '/show', v, 0, 600, True) for v in r]
                    if all(isinstance(v, (int, float)) for v in r) and r[1] <= r[0]: self.bad(w + '/show', '끝이 처음보다 뒤여야 합니다')
        last = -1
        if a.get('motions') and (world['assets'].get(a.get('asset')) or {}).get('kind') != 'person': self.bad(w + '/motions', '사람만 쓸 수 있습니다')
        flies = (world['assets'].get(a.get('asset')) or {}).get('body') == 'flyer'; self.fly(w, a, names)
        if a.get('motions') and (world['assets'].get(a.get('asset')) or {}).get('body') == 'athlete': self.bad(w + '/motions', '운동선수(athlete)는 joints로 움직입니다')
        for i, m in enumerate(self.items(w + '/motions', a.get('motions'))):
            q = f'{w}/motions/{i}'; have = world.get('motions') or {}; self.num(q + '/t', m.get('t'), 0, 600, True); self.num(q + '/until', m.get('until'), 0, 600); self.num(q + '/speed', m.get('speed'), .2, 4); self.num(q + '/blend', m.get('blend'), 0, 3)
            for n, lo, hi in (('from', 0, 600), ('out', 0, 3), ('turn', -7200, 7200), ('sway0', 0, 600)):
                if m.get(n) is not None and not flies: self.bad(f'{q}/{n}', '하늘을 나는 인물(flyer)만 씁니다')
                self.num(f'{q}/{n}', m.get(n), lo, hi)
            if m.get('use') not in have: self.bad(q + '/use', f'동작 "{m.get("use")}"이(가) 없습니다. 있는 것: {", ".join(have)}')
            if isinstance(m.get('until'), (int, float)) and isinstance(m.get('t'), (int, float)) and m['until'] <= m['t']: self.bad(q + '/until', '시작보다 뒤여야 합니다')
        for i, k in enumerate(self.items(w + '/keys', a.get('keys'))):
            q = f'{w}/keys/{i}'; self.num(q + '/t', k.get('t'), 0, 600, True); self.vec(q + '/pos', k.get('pos')); self.num(q + '/yaw', k.get('yaw'), -7200, 7200); self.one(q + '/pose', k.get('pose'), POSES + self.own)
            if isinstance(k.get('t'), (int, float)):
                if k['t'] - last < .02: self.bad(q, f'키 시각이 앞 키와 겹칩니다 ({k["t"]}초)')
                last = k['t']
            if names is not None and k.get('ride') and (k['ride'] not in names or k['ride'] == a.get('id')): self.bad(q, f'탈 대상 "{k["ride"]}"이(가) 없습니다')
        for i, x in enumerate(self.items(w + '/actions', a.get('actions'))):
            q = f'{w}/actions/{i}'; self.one(q + '/do', x.get('do', '?'), ('jump', 'look', 'reach')); self.one(q + '/hand', x.get('hand'), ('l', 'r', 'both')); self.num(q + '/hang', x.get('hang'), 0, 5); self.num(q + '/hangAt', x.get('hangAt'), .1, .95); self.num(q + '/blend', x.get('blend'), .02, 5); self.num(q + '/t', x.get('t'), 0, 600, True); self.num(q + '/height', x.get('height'), .02, 20); self.num(q + '/until', x.get('until'), 0, 600)
            self.vec(q + '/off', x.get('off'), lo=-20, hi=20); self.one(q + '/part', x.get('part'), LIMBS)
            if x.get('part') is not None and not isinstance(x.get('at'), str): self.bad(q + '/part', 'at이 배우 id일 때만 씁니다')
            if x.get('do') in ('look', 'reach'): self.target(q + '/at', x.get('at'), names)
        if a.get('snout') is not None and type(a['snout']) is not bool: self.bad(w + '/snout', 'true 또는 false여야 합니다')
        self.curve(w + '/mouth', a.get('mouth'), ((0, 1),)); self.curve(w + '/face', a.get('face'), ((-90, 90), (-70, 70))); self.joints(w + '/joints', a.get('joints'), flies); self.ball(w + '/ball', a.get('ball'), names)
    def fly(self, w, a, names):
        """나는 길. at은 씬의 큰 길(course)에서 떨어진 자리, pos는 장면의 좌표."""
        last = -1
        for i, k in enumerate(self.items(w + '/fly', a.get('fly'))):
            q = f'{w}/fly/{i}'; last = self.times(q, k, last); self.vec(q + '/pos', k.get('pos')); self.vec(q + '/at', k.get('at')); [self.one(f'{q}/{n}', k.get(n), (True, False)) for n in ('hard', 'cut')]
            if (k.get('pos') is None) == (k.get('at') is None): self.bad(q, 'at과 pos 중 하나만 씁니다')
        last = -1
        for i, k in enumerate(self.items(w + '/tilt', a.get('tilt'))): q = f'{w}/tilt/{i}'; last = self.times(q, k, last); [self.num(f'{q}/{n}', k.get(n), -7200, 7200) for n in ('yaw', 'pitch', 'roll')]
        if a.get('foe') is not None and names is not None and a['foe'] not in names: self.bad(w + '/foe', f'"{a["foe"]}"이(가) 장면에 없습니다')
        t = a.get('trail')
        if isinstance(t, list):
            if not t or not all(isinstance(x, list) and len(x) == 2 for x in t): self.bad(w + '/trail', '초 하나, 또는 [[시각, 초], …] 모양이어야 합니다')
            else: [(self.num(w + '/trail', x[0], 0, 600, True), self.num(w + '/trail', x[1], .02, 5, True)) for x in t]
        else: self.num(w + '/trail', t, .02, 5)
    def hits(self, w, xs, actors, world):
        """두 사람의 합. 언제, 누가, 어느 부위로, 누구의 어디를. 닿는 자리는 web/engine/duel.js가 맞춘다."""
        fly = {a.get('id') for a in actors if a.get('fly') and (world['assets'].get(a.get('asset')) or {}).get('body') == 'flyer'}
        if len(xs) > 200: self.bad(w, '200개까지입니다')
        for i, h in enumerate(xs[:200]):
            q = f'{w}/{i}'; self.num(q + '/t', h.get('t'), 0, 600, True); self.one(q + '/with', h.get('with', '?'), LIMBS); self.one(q + '/on', h.get('on', '?'), LIMBS); self.one(q + '/block', h.get('block'), ('l', 'r', 'both')); self.num(q + '/power', h.get('power'), 0, 3); self.num(q + '/stop', h.get('stop'), 0, .5); self.num(q + '/spark', h.get('spark'), 0, 10); self.num(q + '/quake', h.get('quake'), 0, 10)
            for k in ('by', 'to'):
                if h.get(k) not in fly: self.bad(f'{q}/{k}', 'fly로 나는 인물(flyer)의 배우 id여야 합니다')
            if h.get('by') == h.get('to'): self.bad(q, '때리는 사람과 맞는 사람이 같습니다')
    def fx(self, w, xs, names):
        self.ids(w, xs)
        for x in xs:
            q = f'{w}/{x.get("id")}'; self.one(q + '/type', x.get('type', '?'), FX); self.num(q + '/t', x.get('t'), 0, 600, True); self.target(q + '/at', x.get('at'), names); self.vec(q + '/dir', x.get('dir')); self.color(q + '/color', x.get('color'))
            for n, lo, hi in (('size', .01, 2000), ('life', .02, 30), ('shake', 0, 20), ('opacity', 0, 1), ('speed', 0, 500), ('lift', 0, 3), ('depth', 0, 500), ('count', 1, 300), ('seed', 0, 1e6)): self.num(f'{q}/{n}', x.get(n), lo, hi)
            self.one(q + '/follow', x.get('follow'), (True, False)); d = x.get('dir')
            if isinstance(d, list) and d and all(v == 0 for v in d): self.bad(q + '/dir', '방향이 필요합니다')
            if x.get('type') in ('bolt', 'split'): self.target(q + '/to', x.get('to'), names)
            a, b = x.get('at'), x.get('to')
            if x.get('type') == 'split' and (a == b or all(isinstance(p, list) and len(p) == 3 for p in (a, b)) and a[0] == b[0] and a[2] == b[2]): self.bad(q + '/to', 'at과 다른 곳이어야 합니다. 구름은 옆으로 뻗은 길을 따라 갈라집니다')
    def wrecks(self, w, xs, breakable):
        """부서지는 바위와 고리. web/engine/wreck.js가 한 번 계산한다."""
        self.ids(w, xs); used = set(); total = 0
        if len(xs) > 60: self.bad(w, '60개까지입니다')
        for x in xs[:60]:
            q = f'{w}/{x.get("id")}'; self.num(q + '/t', x.get('t'), 0, 600, True); self.vec(q + '/dir', x.get('dir')); self.color(q + '/color', x.get('color')); F = x.get('float'); total += sum(v for v in (x.get('pieces', 60), x.get('chips', 0)) if isinstance(v, (int, float)))
            if F is None:
                self.vec(q + '/at', x.get('at'), True)
                if x.get('of') not in breakable: self.bad(q + '/of', '바위기둥(rock)이나 고리(ruin)인 물체의 id여야 합니다')
                elif x['of'] in used: self.bad(q + '/of', '한 물체는 한 번만 부서집니다')
                used.add(x.get('of'))
            elif not isinstance(F, dict): self.bad(q + '/float', '{count, at, from, to, size} 모양이어야 합니다')
            else:
                self.whole(q + '/float/count', F.get('count'), 1, 300); self.vec(q + '/float/at', F.get('at'), True); self.num(q + '/float/from', F.get('from'), 0, 500, True); self.num(q + '/float/to', F.get('to'), 0, 500, True); s = F.get('size')
                if not isinstance(s, list) or len(s) != 2: self.bad(q + '/float/size', '[작은, 큰] 숫자 두 개가 필요합니다')
                else: [self.num(q + '/float/size', v, .02, 30, True) for v in s]
            for n, lo, hi in (('power', 0, 400), ('radius', .5, 1000), ('life', .1, 12), ('clear', 0, 30), ('lane', 0, 40), ('shake', 0, 20), ('seed', 0, 1e6), ('grain', .1, 30), ('gravity', -60, 20)): self.num(f'{q}/{n}', x.get(n), lo, hi)
            for n, hi in (('pieces', 160), ('chips', 120), ('top', 6), ('splash', 40)): self.num(f'{q}/{n}', x.get(n), 1 if n in ('pieces', 'top') else 0, hi)
            c = x.get('cut')
            if c is not None and (not isinstance(c, list) or len(c) != 2 or not all(isinstance(v, (int, float)) for v in c) or c[0] >= c[1]): self.bad(q + '/cut', '[아래, 위] 높이 두 개가 필요합니다')
            if x.get('tip') is not None:
                self.vec(q + '/tip', x['tip'])
                if c is None: self.bad(q + '/tip', '쓰러뜨리려면 부러지는 높이 cut이 필요합니다')
            for i, k in enumerate(self.items(q + '/kicks', x.get('kicks'))): p = f'{q}/kicks/{i}'; self.num(p + '/t', k.get('t'), 0, 600, True); self.vec(p + '/at', k.get('at'), True); self.num(p + '/power', k.get('power'), 0, 400); self.num(p + '/radius', k.get('radius'), .5, 1000)
        if total > 6000: self.bad(w, '조각은 모두 합해 6000개까지입니다')
    def times(self, q, k, last):
        self.num(q + '/t', k.get('t'), 0, 600, True); t = k.get('t')
        if not isinstance(t, (int, float)): return last
        if t - last < .01: self.bad(q, f'시각이 앞 키와 겹칩니다 ({t}초)')
        return t
    def joints(self, w, xs, flies=False):
        last = -1
        for i, k in enumerate(self.items(w, xs)):
            q = f'{w}/{i}'; last = self.times(q, k, last); self.one(q + '/as', k.get('as'), AIR if flies else STANCES)
            for n in ('lean', 'side', 'twist', 'pitch', 'roll'): self.num(f'{q}/{n}', k.get(n), *((-7200, 7200) if flies else (-720, 720)))
            if flies: self.num(q + '/face', k.get('face'), 0, 1); self.num(q + '/boost', k.get('boost'), 0, 3); self.num(q + '/fist', k.get('fist'), 0, 1)
            for n in ('crouch', 'wide', 'run'): self.num(f'{q}/{n}', k.get(n), 0, 1)
            for n in ('armL', 'armR', 'legL', 'legR'): self.vec(f'{q}/{n}', k.get(n), lo=-360, hi=360)
            h = k.get('head')
            if h is not None:
                if not isinstance(h, list) or len(h) != 2: self.bad(q + '/head', '[좌우, 위아래] 숫자 두 개가 필요합니다')
                else: [self.num(q + '/head', v, -90, 90, True) for v in h]
    def ball(self, w, xs, names):
        last = -1
        for i, k in enumerate(self.items(w, xs)):
            q = f'{w}/{i}'; last = self.times(q, k, last); self.vec(q + '/at', k.get('at'), True); self.vec(q + '/through', k.get('through')); self.num(q + '/floor', k.get('floor'), .1, .9)
            self.one(q + '/go', k.get('go'), ('carry', 'bounce', 'arc', 'line')); self.one(q + '/hand', k.get('hand'), ('l', 'r', 'both')); self.one(q + '/grip', k.get('grip'), ('top', 'under', 'back', 'front'))
            if names is not None and k.get('by') is not None and k['by'] not in names: self.bad(q + '/by', f'"{k["by"]}"이(가) 장면에 없습니다')
    def target(self, w, x, names):
        if isinstance(x, str):
            if names is not None and x.split('#')[0] not in names: self.bad(w, f'"{x}"이(가) 장면에 없습니다')
        elif isinstance(x, list) and x and all(isinstance(v, str) for v in x): [self.target(w, v, names) for v in x]
        else: self.vec(w, x, True)
    def poses(self, w, xs):
        """이 씬에서 값으로 만든 자세. 배우의 키가 id로 부른다."""
        self.ids(w, xs); self.own = [x['id'] for x in xs if isinstance(x.get('id'), str)]
        for x in xs:
            q = f'{w}/{x.get("id")}'; self.text(q + '/name', x.get('name'), 60); self.num(q + '/hip', x.get('hip'), 0, 1.5)
            if x.get('id') in POSES: self.bad(q, '기본 자세와 다른 이름을 쓰세요')
            for k, v in x.items():
                if k in ('id', 'name', 'hip'): continue
                if k not in JOINTS: self.bad(f'{q}/{k}', f'쓸 수 있는 값: name hip {" ".join(JOINTS)}')
                elif k not in PAIRS: self.num(f'{q}/{k}', v, -JOINTS[k], JOINTS[k], True)
                elif not isinstance(v, list) or len(v) != 2: self.bad(f'{q}/{k}', '[왼쪽, 오른쪽] 숫자 두 개가 필요합니다')
                else: [self.num(f'{q}/{k}', n, -JOINTS[k], JOINTS[k], True) for n in v]
    def scene(self, w, s, world):
        self.poses(w + '/poses', self.items(w + '/poses', s.get('poses')))
        self.text(w + '/title', s.get('title'), 120); self.text(w + '/memo', s.get('memo'), 600); self.light(w + '/light', s.get('light')); self.num(w + '/gravity', s.get('gravity'), -60, 20); [self.one(f'{w}/{k}', s.get(k), (True, False)) for k in ('impactPaths', 'fineSplash', 'thinTrail')]
        st = world['sets'].get(s.get('set'))
        if st is None: self.bad(w + '/set', f'세트 "{s.get("set")}"이(가) 없습니다')
        if s.get('setWear') is not None and s['setWear'] not in {l.get('id') for l in (st or {}).get('looks') or []}: self.bad(w + '/setWear', '이 세트의 looks에 없는 모습입니다')
        items = self.items(w, (st or {}).get('items')); actors = self.items(w + '/actors', s.get('actors')); self.ids(w + '/actors', actors)
        inset = {i.get('id') for i in items}; names = inset | {a.get('id') for a in actors}; course = self.items(w + '/course', s.get('course')); last = -1; spots = names | {'course'} if course else names
        for i, k in enumerate(course): last = self.times(f'{w}/course/{i}', k, last); self.vec(f'{w}/course/{i}/pos', k.get('pos'), True); self.one(f'{w}/course/{i}/hard', k.get('hard'), (True, False))
        if len(course) == 1: self.bad(w + '/course', '키가 두 개 이상 필요합니다')
        self.fx(w + '/fx', self.items(w + '/fx', s.get('fx')), spots); self.hits(w + '/hits', self.items(w + '/hits', s.get('hits')), actors, world)
        solid = {a.get('id') for a in items + actors if any(isinstance(p, dict) and p.get('shape') in ('rock', 'ruin') for p in a.get('parts') or (world['assets'].get(a.get('asset')) or {}).get('parts') or [])}
        self.wrecks(w + '/wrecks', self.items(w + '/wrecks', s.get('wrecks')), solid)
        for a in actors:
            if a.get('id') == 'course': self.bad(w, 'course는 길의 이름이라 배우에 쓸 수 없습니다')
            if a.get('id') in inset: self.bad(w, f'"{a.get("id")}"은(는) 세트에 이미 있는 이름입니다. overrides로 바꾸세요')
            self.actor(f'{w}/actors/{a.get("id")}', a, world, spots)
            if not course and any(k.get('at') is not None for k in a.get('fly') or [] if isinstance(k, dict)): self.bad(f'{w}/actors/{a.get("id")}/fly', 'at은 씬에 course가 있을 때만 씁니다. 없으면 pos를 쓰세요')
        ov = s.get('overrides', {})
        if not isinstance(ov, dict): self.bad(w + '/overrides', '객체여야 합니다')
        else:
            by = {i.get('id'): i for i in items}
            for k, o in ov.items():
                if k.split('#')[0] not in by: self.bad(f'{w}/overrides/{k}', '세트에 없는 이름입니다')
                elif not isinstance(o, dict): self.bad(f'{w}/overrides/{k}', '객체여야 합니다')
                else: self.actor(f'{w}/overrides/{k}', {**by[k.split('#')[0]], **o}, world, names)
        ev = self.items(w + '/events', s.get('events')); self.ids(w + '/events', ev)
        for e in ev:
            q = f'{w}/events/{e.get("id")}'; self.one(q + '/type', e.get('type', '?'), ('push', 'blast')); self.num(q + '/t', e.get('t'), 0, 600, True)
            if isinstance(e.get('strength'), str) or e.get('strength') is None: self.one(q + '/strength', e.get('strength'), ('weak', 'medium', 'strong'))
            else: self.num(q + '/strength', e['strength'], .1, 60)
            if e.get('type') == 'push':
                self.target(q + '/target', e.get('target'), names); d = e.get('direction')
                if isinstance(d, list): self.vec(q + '/direction', d)
                elif d is not None and d not in ('up', 'forward', 'back', 'left', 'right') and d not in names: self.bad(q + '/direction', 'up/forward/back/left/right, 배우 id, [x,y,z] 중 하나여야 합니다')
            else: self.target(q + '/at', e.get('at'), names); self.num(q + '/radius', e.get('radius'), .1, 100)
        ds = self.items(w + '/details', s.get('details')); self.ids(w + '/details', ds); people = {a.get('id') for a in actors if (world['assets'].get(a.get('asset')) or {}).get('kind') == 'person'}
        for x in ds:
            q = f'{w}/details/{x.get("id")}'; self.num(q + '/t', x.get('t'), 0, 600, True); self.num(q + '/end', x.get('end'), x['t'] if isinstance(x.get('t'), (int, float)) else 0, 600, True); self.text(q + '/text', x.get('text'), 600); self.text(q + '/note', x.get('note'), 600); self.one(q + '/part', x.get('part'), PARTS); self.one(q + '/hide', x.get('hide'), ('arms', 'all'))
            if x.get('of') is not None and x['of'] not in names: self.bad(q + '/of', '이 씬에 있는 배우의 id여야 합니다')
            if x.get('hide') and x.get('of') not in (people if x['hide'] == 'arms' else {a.get('id') for a in actors}): self.bad(q + '/hide', 'of가 이 씬에 넣은 배우일 때만 씁니다. arms는 인물만 됩니다')
        shots = self.items(w + '/shots', s.get('shots')); takes = self.items(w + '/takes', s.get('takes')); self.ids(w + '/shots', shots + takes); last = 0
        if not shots: self.bad(w + '/shots', '컷이 하나 이상 필요합니다')
        for n, x in enumerate(shots + takes):   # takes: 같은 장면을 다른 앵글로 찍은 컷. 편집본에서만 쓴다
            q = f'{w}/{"shots" if n < len(shots) else "takes"}/{x.get("id")}'; self.num(q + '/end', x.get('end'), .1, 600, True)
            if n >= len(shots): last = x['start'] if isinstance(x.get('start'), (int, float)) else 0; self.num(q + '/start', x.get('start'), 0, 600, True)
            self.one(q + '/status', x.get('status'), STATUS); self.one(q + '/figures', x.get('figures'), ('simple', 'detailed', 'core')); self.text(q + '/action', x.get('action'), 600); self.english(q + '/actionEn', x.get('actionEn')); self.text(q + '/prompt', x.get('prompt'), 4000); self.one(q + '/model', x.get('model'), ('kling-4.0', 'kling-4.5'))
            if isinstance(x.get('end'), (int, float)):
                if x['end'] - last < .1: self.bad(q, '컷 길이가 0.1초보다 짧습니다')
                last = x['end']
            if x.get('refs') is not None and (not isinstance(x['refs'], list) or len(x['refs']) > 10 or not all(isinstance(r, str) and len(r) < 160 for r in x['refs'])): self.bad(q + '/refs', '직접 고른 이미지는 10장까지입니다')
            fd = x.get('fade')
            if fd is not None:
                if not isinstance(fd, dict): self.bad(q + '/fade', '{in: 초, out: 초} 모양이어야 합니다')
                else: self.num(q + '/fade/in', fd.get('in'), 0, 30); self.num(q + '/fade/out', fd.get('out'), 0, 30)
            c = x.get('camera')
            if not isinstance(c, dict): self.bad(q + '/camera', '카메라가 필요합니다'); continue
            if 'use' in c: self.bad(q + '/camera', '카메라 워크(use)는 컷을 먼저 저장한 다음 그 컷의 camera만 따로 set 하고, 스튜디오 화면이 열려 있어야 합니다'); continue
            self.one(q + '/camera/move', c.get('move'), ('track', 'pan')); self.one(q + '/camera/space', c.get('space'), ('world', 'subject', 'course') if course else ('world', 'subject')); self.vec(q + '/camera/from', c.get('from')); self.num(q + '/camera/rush', c.get('rush'), 0, 1); self.one(q + '/camera/ease', c.get('ease'), ('smooth', 'linear')); self.num(q + '/camera/handheld', c.get('handheld'), 0, 3); self.num(q + '/camera/fstop', c.get('fstop'), .7, 64)
            self.target(q + '/camera/target', c.get('target'), spots)
            if c.get('focus') is not None: self.target(q + '/camera/focus', c['focus'], spots)
            keys = self.items(q + '/camera/keys', c.get('keys')); at = -1
            if not keys: self.bad(q + '/camera/keys', '키가 하나 이상 필요합니다')
            for i, k in enumerate(keys):
                r = f'{q}/camera/keys/{i}'; self.num(r + '/at', k.get('at'), 0, 1, True); self.num(r + '/distance', k.get('distance'), .1, 400, True); self.num(r + '/azimuth', k.get('azimuth'), -7200, 7200, True); self.num(r + '/elevation', k.get('elevation'), -89, 89, True); self.num(r + '/lens', k.get('lens'), 8, 300, True); self.num(r + '/roll', k.get('roll'), -360, 360); self.vec(r + '/aim', k.get('aim'))
                if isinstance(k.get('at'), (int, float)):
                    if k['at'] - at < .005: self.bad(r, '카메라 키의 at이 앞 키와 겹칩니다')
                    at = k['at']
    def move(self, w, m):
        """카메라 워크 모음의 한 움직임. 값은 대상의 키와 방향에 대한 상대값(web/moves.js)."""
        if 'from' in m: self.bad(w, 'from은 스튜디오 화면이 열려 있어야 쓸 수 있습니다'); return
        self.text(w + '/name', m.get('name') or 0, 80); self.text(w + '/note', m.get('note'), 600); self.text(w + '/learned', m.get('learned'), 300); self.num(w + '/seconds', m.get('seconds'), .1, 600); c = m.get('camera')
        if m.get('tags') is not None and not (isinstance(m['tags'], list) and len(m['tags']) <= 12 and all(isinstance(t, str) and len(t) <= 40 for t in m['tags'])): self.bad(w + '/tags', '짧은 말 12개까지입니다')
        if not isinstance(c, dict): self.bad(w + '/camera', '카메라가 필요합니다'); return
        self.one(w + '/camera/move', c.get('move'), ('track', 'pan')); self.one(w + '/camera/space', c.get('space'), ('world', 'subject')); self.one(w + '/camera/ease', c.get('ease'), ('smooth', 'linear')); self.num(w + '/camera/handheld', c.get('handheld'), 0, 3); keys = self.items(w + '/camera/keys', c.get('keys')); at = -1
        if not keys or len(keys) > 60: self.bad(w + '/camera/keys', '키는 1개에서 60개까지입니다')
        for i, k in enumerate(keys):
            r = f'{w}/camera/keys/{i}'
            for f, a, b in (('at', 0, 1), ('size', .01, 500), ('azimuth', -7200, 7200), ('elevation', -89, 89), ('lens', 8, 300)): self.num(f'{r}/{f}', k.get(f), a, b, True)
            self.num(r + '/roll', k.get('roll'), -360, 360); self.vec(r + '/aim', k.get('aim'))
            if isinstance(k.get('at'), (int, float)):
                if k['at'] - at < .005: self.bad(r, '키의 at이 앞 키와 겹칩니다')
                at = k['at']
    def motion(self, w, m):
        """실제 사람 동작의 설명. 자료는 같은 이름의 .bin이고 server/motion.py가 만든다."""
        self.text(w + '/name', m.get('name') or 0, 80); self.text(w + '/source', m.get('source'), 300); self.num(w + '/seconds', m.get('seconds'), .1, 61, True); self.num(w + '/turn', m.get('turn'), -7200, 7200)
        if not isinstance(m.get('travel'), list) or len(m['travel']) != 2: self.bad(w + '/travel', '녹화된 이동 거리 두 개가 필요합니다. 새 동작은 화면의 동작 파일 넣기로 만드세요')
        if m.get('tags') is not None and not (isinstance(m['tags'], list) and len(m['tags']) <= 12 and all(isinstance(t, str) and len(t) <= 40 for t in m['tags'])): self.bad(w + '/tags', '짧은 말 12개까지입니다')
    def set(self, w, s, world):
        self.worn(w, s, 'set')
        self.text(w + '/name', s.get('name'), 80); self.text(w + '/look', s.get('look'), 1500); self.light(w + '/light', s.get('light')); g = s.get('ground') or {}
        if g.get('y') is not None: self.num(w + '/ground/y', g['y'])
        self.one(w + '/ground/water', g.get('water'), (True, False)); self.num(w + '/ground/size', g.get('size'), 10, 20000); vw = s.get('view')
        if vw is not None:
            if not isinstance(vw, list) or len(vw) != 2: self.bad(w + '/view', '[가까운 쪽, 먼 쪽] 숫자 두 개가 필요합니다')
            else:
                self.num(w + '/view', vw[0], .01, 10, True); self.num(w + '/view', vw[1], 50, 20000, True)
        self.color(w + '/ground/color', g.get('color')); xs = self.items(w + '/items', s.get('items')); self.ids(w + '/items', xs)
        for a in xs: self.actor(f'{w}/items/{a.get("id")}', a, world)
    def cut(self, w, e, world):
        """편집본. clips는 이어 붙이는 순서, over는 그 위에 덮는 B롤."""
        if e is None: return
        if not isinstance(e, dict): return self.bad(w, '객체여야 합니다')
        clips, over = self.items(w + '/clips', e.get('clips')), self.items(w + '/over', e.get('over')); self.ids(w, clips + over); ids = {c.get('id') for c in clips}
        if not clips: self.bad(w + '/clips', '컷이 하나 이상 필요합니다')
        for i, c in enumerate(clips + over):
            q = f'{w}/{"clips" if i < len(clips) else "over"}/{c.get("id")}'; s = world['scenes'].get(c.get('scene'))
            if not s: self.bad(q + '/scene', f'씬 "{c.get("scene")}"이(가) 없습니다')
            elif c.get('shot') not in shots_of(s): self.bad(q + '/shot', f'씬 {c["scene"]}에 컷 "{c.get("shot")}"이(가) 없습니다')
            self.num(q + '/in', c.get('in'), -600, 600); self.num(q + '/out', c.get('out'), -600, 600); self.num(q + '/speed', c.get('speed'), .1, 8)
            if s and c.get('shot') in shots_of(s) and all(isinstance(c.get(k, 0), (int, float)) for k in ('in', 'out', 'speed')):
                a, b, _ = span(s, c)
                if b - a < .04: self.bad(q, '남은 길이가 없습니다. in과 out은 컷의 시작에서 잰 초입니다')
            if i >= len(clips):
                self.num(q + '/at', c.get('at'), 0, 3600, True)
                if c.get('on') not in ids: self.bad(q + '/on', f'얹을 본편 컷 "{c.get("on")}"이(가) clips에 없습니다')
    def reference_frames(self, w, frames, world):
        """파일 자체는 로컬에만 있으므로 견적을 요청할 때 존재 여부를 확인한다."""
        frames = self.items(w, frames)
        self.ids(w, frames)
        for frame in frames:
            q = f"{w}/{frame.get('id')}"
            if not isinstance(frame.get('scene'), str) or frame['scene'] not in world['scenes']:
                self.bad(q + '/scene', '없는 씬입니다')
            if not isinstance(frame.get('file'), str) or not IMAGE.fullmatch(frame['file']):
                self.bad(q + '/file', '등록한 이미지가 아닙니다. refs 도구나 화면으로 먼저 넣으세요')
            self.num(q + '/t', frame.get('t'), 0, 36000, True)
            self.text(q + '/note', frame.get('note'), 200)
            if 'window' in frame or 'subject' in frame:
                subject, span = frame.get('subject'), frame.get('window')
                if not isinstance(subject, str) or subject not in world['assets']:
                    self.bad(q + '/subject', '없는 인물 또는 소품입니다')
                if not (isinstance(span, list) and len(span) == 2 and
                        all(type(t) in (int, float) and math.isfinite(t) for t in span) and
                        0 <= span[0] < span[1] <= 36000):
                    self.bad(q + '/window', '참고 구간은 시작과 끝을 초로 적어 주세요')

    def film(self, w, f, world):
        self.text(w + '/title', f.get('title'), 120); self.text(w + '/look', f.get('look'), 2000); self.num(w + '/fps', f.get('fps'), 12, 60, True); self.num(w + '/width', f.get('width'), 256, 3840, True); self.num(w + '/height', f.get('height'), 256, 3840, True)
        if isinstance(f.get('width'), int) and f['width'] % 2 or isinstance(f.get('height'), int) and f['height'] % 2: self.bad(w, '화면 크기는 짝수여야 합니다')
        self.reference_frames(w + '/referenceFrames', f.get('referenceFrames'), world)
        xs = self.items(w + '/sound', f.get('sound')); self.ids(w + '/sound', xs)
        for x in xs:
            q = f'{w}/sound/{x.get("id")}'; self.text(q + '/name', x.get('name'), 120); self.num(q + '/at', x.get('at'), 0, 36000, True); self.num(q + '/in', x.get('in'), 0, 36000); self.num(q + '/out', x.get('out'), 0, 36000, True); self.num(q + '/gain', x.get('gain'), 0, 1)
            if not isinstance(x.get('file'), str) or not WAV.match(x['file']): self.bad(q + '/file', '가져온 소리 파일 이름이 아닙니다. media 도구나 화면의 소리 넣기로 먼저 가져오세요')
            if isinstance(x.get('out'), (int, float)) and isinstance(x.get('in', 0), (int, float)) and x['out'] - x.get('in', 0) < .02: self.bad(q, '남은 길이가 없습니다. in과 out은 파일 안의 초입니다')
        xs = f.get('lines') or []
        if not isinstance(xs, list) or len(xs) > 4000 or not all(isinstance(x, dict) for x in xs): self.bad(w + '/lines', '대사 목록은 4000개까지입니다'); xs = []
        self.ids(w + '/lines', xs)
        for x in xs: q = f'{w}/lines/{x.get("id")}'; self.num(q + '/t', x.get('t'), 0, 36000, True); self.num(q + '/end', x.get('end'), x['t'] if isinstance(x.get('t'), (int, float)) else 0, 36000, True); self.text(q + '/who', x.get('who'), 80); [self.text(f'{q}/{k}', x.get(k), n) for k, n in (('text', 600), ('voice', 200), ('act', 400))]; self.one(q + '/lang', x.get('lang'), LANGS); self.one(q + '/off', x.get('off'), (True, False))
        for x in xs:
            if x.get('of') is not None and world['assets'].get(x['of'], {}).get('kind') != 'person': self.bad(f'{w}/lines/{x.get("id")}/of', '보관함에 있는 인물의 id여야 합니다')
        self.one(w + '/callBy', f.get('callBy'), ('image', 'element')); self.one(w + '/figures', f.get('figures'), ('simple', 'detailed', 'core')); self.one(w + '/effects', f.get('effects'), ('on', 'off'))
        r = f.get('ref')
        if r is not None:
            if not isinstance(r, dict) or not isinstance(r.get('file'), str) or not MP4.match(r['file']): self.bad(w + '/ref', '가져온 원본 영상이 아닙니다')
            else: self.text(w + '/ref/name', r.get('name'), 120); self.num(w + '/ref/at', r.get('at'), 0, 36000)
        xs = self.items(w + '/sequences', f.get('sequences')); self.ids(w + '/sequences', xs); seen = []
        for q in xs:
            if not isinstance(q.get('scenes'), list): self.bad(w, '시퀀스에 scenes 목록이 필요합니다'); continue
            for s in q['scenes']:
                if s not in world['scenes']: self.bad(w, f'씬 "{s}"이(가) 없습니다')
                if s in seen: self.bad(w, f'씬 "{s}"이(가) 두 번 들어 있습니다')
                seen.append(s)

def shots_of(s):
    """컷 id → (시작, 끝). 다른 앵글(takes)도 함께."""
    out, at = {}, 0
    for x in s.get('shots') or []: out[x.get('id')] = (at, x.get('end', at)); at = x.get('end', at)
    for x in s.get('takes') or []: out[x.get('id')] = (x.get('start', 0), x.get('end', 0))
    return out
def span(s, c):
    """편집 컷이 쓰는 씬의 시각 [처음, 끝]과 편집본에서의 길이."""
    a, b = shots_of(s)[c['shot']]; lo = max(0, a + c.get('in', 0)); hi = min(s['shots'][-1]['end'], a + c['out'] if 'out' in c else b); return lo, hi, max(0, hi - lo) / (c.get('speed') or 1)

def world(w, docs):
    """바뀐 문서와, 그 문서를 쓰는 씬까지 함께 검사한다."""
    v = V(); shared = False; scenes = set()
    try:
        for d in docs:
            kind, _, id = d.partition('/')
            if kind == 'film': continue
            shared |= kind in ('set', 'asset'); value = w[kind + 's'].get(id)
            if kind == 'scene': scenes.add(id)
            elif value is not None: v.move(d, value) if kind == 'move' else v.motion(d, value) if kind == 'motion' else v.asset(d, value) if kind == 'asset' else v.set(d, value, w)
        if 'film' in docs or scenes:
            v.film('film', w['film'], w)
        elif any(d.startswith('asset/') for d in docs):
            v.reference_frames('film/referenceFrames', w['film'].get('referenceFrames'), w)
        if 'film' in docs:
            v.cut('film/edit', w['film'].get('edit'), w)
        if shared: scenes |= set(w['scenes']); [v.set(f'set/{k}', s, w) for k, s in w['sets'].items() if f'set/{k}' not in docs]
        for s in scenes:
            if s in w['scenes']: v.scene(f'scene/{s}', w['scenes'][s], w)
        if any(d.split('/')[0] in ('asset', 'set') for d in docs):   # 프롬프트에서 부르는 이름은 하나만 가리켜야 한다
            seen = {}
            for kind in ('assets', 'sets'):
                for k, d in w[kind].items():
                    t = d.get('tag') or k; here = f'{kind[:-1]}/{k}'
                    if t in seen and (here in docs or seen[t] in docs): v.bad(here + '/tag', f'이름표 @{t}을(를) {seen[t]}에서 이미 씁니다')
                    seen[t] = here
    except (TypeError, AttributeError, KeyError, ValueError) as e: v.bad('문서', f'모양이 잘못됐습니다 ({e})')
    return v.errors

def users(w, doc):
    """세트나 자산을 쓰는 씬 목록."""
    kind, _, id = doc.partition('/')
    sets = {k for k, s in w['sets'].items() if (kind == 'set' and k == id) or (kind == 'asset' and any(i.get('asset') == id for i in s.get('items', [])))}
    return [k for k, s in w['scenes'].items() if s.get('set') in sets or (kind == 'asset' and any(a.get('asset') == id for a in s.get('actors', [])))]
