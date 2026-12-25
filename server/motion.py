"""실제 사람 동작. BVH 모션캡처 파일을 이 툴의 인물이 쓰는 동작으로 바꾼다(재생은 web/engine/motion.js).

관절의 이름과 위치만 쓰므로 뼈 길이가 달라도 된다. 처음 보는 방향을 +X로 돌리고, 엉덩이 높이와 이동은 다리 길이에 대한 비율로 적는다.
한 프레임은 숫자 47개: 엉덩이 x, y, z(다리 길이 비율), 그리고 관절 11개의 회전(부모 기준 쿼터니언 x y z w).
"""
import math, re, struct
from .docs import Refused

FPS, JOINTS = 30, ('root', 'spine', 'neck', 'thigh0', 'shin0', 'shoe0', 'thigh1', 'shin1', 'shoe1', 'arm0', 'fore0', 'arm1', 'fore1')
SIZE = 3 + 4 * len(JOINTS)
# 프로그램마다 다른 관절 이름. 앞의 것부터 찾는다
NAMES = dict(hips=('hips', 'pelvis', 'hip'), spine=('spine', 'spine0', 'lowerback', 'abdomen', 'chest'), neck=('neck', 'neck1'), head=('head',), **{f'{k}{i}': tuple(side + n for side in s for n in v) for i, s in enumerate((('left', 'l', 'l_'), ('right', 'r', 'r_')))
    for k, v in dict(thigh=('upleg', 'thigh', 'hip', 'upperleg'), shin=('leg', 'shin', 'knee', 'lowerleg', 'calf'), foot=('foot', 'ankle'), toe=('toebase', 'toe', 'toes', 'ball'), arm=('arm', 'uparm', 'upperarm', 'shldr', 'shoulder'), fore=('forearm', 'elbow', 'lowerarm', 'lowarm'), hand=('hand', 'wrist')).items()})

add = lambda a, b: [a[i] + b[i] for i in range(3)]
sub = lambda a, b: [a[i] - b[i] for i in range(3)]
mul = lambda a, k: [v * k for v in a]
dot = lambda a, b: sum(x * y for x, y in zip(a, b))
cross = lambda a, b: [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
def unit(a, other=(0, 1, 0)): n = math.sqrt(dot(a, a)); return [v / n for v in a] if n > 1e-9 else list(other)
def mm(a, b): return [[sum(a[i][k] * b[k][j] for k in range(3)) for j in range(3)] for i in range(3)]
def mv(m, v): return [dot(r, v) for r in m]
def turn(axis, d):
    c, s = math.cos(math.radians(d)), math.sin(math.radians(d))
    return {'X': [[1, 0, 0], [0, c, -s], [0, s, c]], 'Y': [[c, 0, s], [0, 1, 0], [-s, 0, c]], 'Z': [[c, -s, 0], [s, c, 0], [0, 0, 1]]}[axis]
flip = lambda m: [list(r) for r in zip(*m)]
def quat(m):
    t = m[0][0] + m[1][1] + m[2][2]
    if t > 0: s = math.sqrt(t + 1) * 2; return [(m[2][1] - m[1][2]) / s, (m[0][2] - m[2][0]) / s, (m[1][0] - m[0][1]) / s, s / 4]
    i = max(range(3), key=lambda k: m[k][k]); j, k = (i + 1) % 3, (i + 2) % 3; s = math.sqrt(max(1e-12, 1 + m[i][i] - m[j][j] - m[k][k])) * 2; q = [0, 0, 0, (m[k][j] - m[j][k]) / s]; q[i] = s / 4; q[j] = (m[j][i] + m[i][j]) / s; q[k] = (m[k][i] + m[i][k]) / s
    return q
def frame(y, z):
    """위 방향 y를 지키고 오른쪽이 z에 가까운 축."""
    y = unit(y); x = unit(cross(y, z), (1, 0, 0)); return flip([x, y, cross(x, y)])

def read(text):
    """BVH를 읽는다: 관절 목록 [(이름, 부모, 오프셋, 채널)], 프레임 시간, 프레임들."""
    head, _, tail = text.partition('MOTION'); joints, stack, name = [], [], None
    for line in head.splitlines():
        w = line.split()
        if not w: continue
        if w[0] in ('ROOT', 'JOINT'): name = re.sub(r'^.*:', '', w[-1])
        elif w[0] == 'End': name = '#'
        elif w[0] == '{': stack.append(len(joints)); joints.append([name, stack[-2] if len(stack) > 1 else -1, [0, 0, 0], []])
        elif w[0] == '}': stack.pop()
        elif w[0] == 'OFFSET': joints[stack[-1]][2] = [float(v) for v in w[1:4]]
        elif w[0] == 'CHANNELS': joints[stack[-1]][3] = [c.lower() for c in w[2:]]
    m = re.match(r'\s*Frames:\s*(\d+)\s*Frame Time:\s*([\d.eE+-]+)', tail)
    if not joints or not m: raise Refused('BVH 모션 파일이 아닙니다')
    rows = [[float(v) for v in l.split()] for l in tail[m.end():].splitlines() if l.strip()]; n = sum(len(j[3]) for j in joints)
    if not rows or any(len(r) != n for r in rows): raise Refused('BVH 파일의 숫자 개수가 맞지 않습니다')
    return joints, float(m[2]), rows

def convert(text, start=0.0, end=None, loop=False, turned=0):
    """[프레임], 설명값. start와 end는 원본의 초. loop면 처음과 끝이 이어지는 구간을 스스로 고른다."""
    joints, dt, rows = read(text); low = {j[0].lower(): i for i, j in reversed(list(enumerate(joints))) if j[0] != '#'}; at = {}
    for k, names in NAMES.items():
        at[k] = next((low[n] for n in names if n in low), None)
    lost = [k for k, v in at.items() if v is None and k[:3] not in ('toe', 'han', 'hea', 'nec')]
    if lost: raise Refused('사람 뼈대로 읽지 못했습니다. 없는 관절: ' + ', '.join(lost))
    kids = lambda i: [k for k, j in enumerate(joints) if j[1] == i]
    for i in '01':
        for a, b in (('toe', 'foot'), ('hand', 'fore')): at[a + i] = at[a + i] if at[a + i] is not None else (kids(at[b + i]) or [at[b + i]])[0]
    at['head'] = at['head'] if at['head'] is not None else at['neck']; at['neck'] = at['neck'] if at['neck'] is not None else at['head']
    if at['head'] is None: raise Refused('사람 뼈대로 읽지 못했습니다. 머리 관절이 없습니다')
    def world(row=None):
        P, M, c = [], [], 0
        for name, up, off, ch in joints:
            p, m = list(off), [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
            for k in ch:
                v = row[c] if row else 0; c += 1; a = k[0].upper()
                if k.endswith('position'):
                    if row: p['XYZ'.index(a)] = v if up < 0 else p['XYZ'.index(a)] + v
                else: m = mm(m, turn(a, v))
            if up >= 0: p = add(P[up], mv(M[up], p)); m = mm(M[up], m)
            P.append(p); M.append(m)
        return P, M
    step = 1 / FPS / dt; first = max(0, start / dt); last = min(len(rows) - 1, end / dt if end is not None else len(rows) - 1); count = int((last - first) / step) + 1
    if count < 5: raise Refused('동작이 너무 짧습니다')
    if count > FPS * 60: raise Refused('동작은 60초까지 넣을 수 있습니다. 시작과 끝을 정해 주세요')
    rest, _ = world(); between = lambda a, b: math.sqrt(dot(sub(rest[a], rest[b]), sub(rest[a], rest[b]))); leg = sum(between(at['thigh' + i], at['shin' + i]) + between(at['shin' + i], at['foot' + i]) for i in '01') / 2 * 1.068   # 발바닥까지
    front = unit(cross([0, 1, 0], sub(rest[at['thigh1']], rest[at['thigh0']])))
    raw = []
    for n in range(count):
        P, M = world(rows[min(len(rows) - 1, round(first + n * step))]); p = lambda k: P[at[k]]; mid = mul(add(p('thigh0'), p('thigh1')), .5); chest = mul(add(p('arm0'), p('arm1')), .5)
        # 뼈대의 앞뒤 굽음과 상관없게 몸통은 엉덩이와 어깨의 가운데를 잇는 선으로 본다
        root = frame(sub(p('spine'), mid) if dot(sub(p('spine'), mid), sub(p('spine'), mid)) > (leg * .02) ** 2 else sub(chest, mid), sub(p('thigh1'), p('thigh0'))); spine = frame(sub(chest, mid), sub(p('arm1'), p('arm0')))
        # 허리 관절이 짧은 뼈대는 엉덩이 기울기가 과장되므로 몸통 쪽으로 반쯤 맞춘다
        root = frame(add(flip(root)[1], flip(spine)[1]), flip(root)[2])
        R = M[at['head']]; head = flip([mv(R, front), mv(R, [0, 1, 0]), cross(mv(R, front), mv(R, [0, 1, 0]))]); G = dict(root=root, spine=spine, neck=head)
        for i in '01':
            for a, b, c, parent, sign in (('thigh', 'shin', 'foot', root, 1), ('arm', 'fore', 'hand', spine, -1)):
                d1, d2 = unit(sub(p(b + i), p(a + i))), unit(sub(p(c + i), p(b + i))); side = flip(parent)[2]
                hinge = add(mul(cross(d2, d1), sign), mul(side, .12)); G[a + i] = frame(mul(d1, -1), hinge); G[b + i] = frame(mul(d2, -1), hinge)
            toe = sub(p('toe' + i), p('foot' + i)); z = flip(G['shin' + i])[2]; x = unit(toe, flip(G['shin' + i])[0]); y = unit(cross(z, x)); G['shoe' + i] = flip([x, y, cross(x, y)])
        raw.append((mid, G, min(p('foot0')[1], p('foot1')[1], p('toe0')[1], p('toe1')[1])))
    a, b = 0, count - 1
    if loop:   # 자세가 가장 비슷하면서 0.5초 넘게 떨어진 두 프레임
        far = lambda i, j: sum(1 - abs(dot(quat(raw[i][1][k]), quat(raw[j][1][k]))) for k in G) + sum(1 - abs(dot(quat(raw[i + 1][1][k]), quat(raw[j + 1][1][k]))) for k in G)
        a, b = min(((i, j) for i in range(0, count - 2, 1) for j in range(i + max(12, int(loop) if loop > 1 else 12), min(count - 1, i + (int(loop * 1.6) if loop > 1 else 75)))), key=lambda x: far(*x), default=(0, count - 1))
    raw = raw[a:b + 1]; go = sub(raw[-1][0], raw[0][0]); fx = flip(raw[0][1]['root'])[0]; ahead = go if loop and math.hypot(go[0], go[2]) > leg * .3 else fx
    yaw = math.degrees(math.atan2(ahead[2], ahead[0])) + turned; Y = turn('Y', yaw); floor = sorted(r[2] for r in raw)[len(raw) // 20]; sole = floor - leg * .06; out, was = [], None
    for mid, G, _ in raw:
        d = mv(Y, sub(mid, raw[0][0])); row = [d[0] / leg, (mid[1] - sole) / leg, d[2] / leg]; W = {k: mm(Y, m) for k, m in G.items()}
        for n, k in enumerate(JOINTS):
            up = dict(root=None, spine='root', neck='spine').get(k, {'thigh': 'root', 'shin': 'thigh' + k[-1], 'shoe': 'shin' + k[-1], 'arm': 'spine', 'fore': 'arm' + k[-1]}.get(k[:-1])); q = quat(mm(flip(W[up]), W[k]) if up else W[k])
            if was and dot(was[n], q) < 0: q = mul4(q)
            row += q
        was = [row[3 + 4 * n:7 + 4 * n] for n in range(len(JOINTS))]; out.append(row)
    if loop:   # 끝의 차이를 전체에 나눠 이음매를 없앤다
        n = len(out) - 1
        for c in [1, *range(3, SIZE)]:
            gap = out[-1][c] - out[0][c]
            if c >= 3 and dot(out[-1][3 + (c - 3) // 4 * 4:][:4], out[0][3 + (c - 3) // 4 * 4:][:4]) < 0: continue
            for i, r in enumerate(out): r[c] -= gap * (i / n - .5)
    ahead = lambda r: (1 - 2 * (r[4] ** 2 + r[5] ** 2), 2 * (r[3] * r[5] - r[4] * r[6])); facing = lambda r: math.degrees(math.atan2(*ahead(r)[::-1]))   # 엉덩이의 앞(+X)이 향하는 쪽
    twist, was = 0.0, facing(out[0])
    for r in out[1:]:
        if math.hypot(*ahead(r)) < .6: continue   # 거꾸로 섰거나 누워서 앞을 알 수 없는 순간
        f = facing(r); twist += (f - was + 540) % 360 - 180; was = f
    return out, dict(seconds=round((len(out) - 1) / FPS, 3), travel=[round(out[-1][0], 3), round(out[-1][2], 3)], turn=0 if loop else round(twist, 1), loop=bool(loop), top=round(max(r[1] for r in out), 3), used=[round((first + a * step) * dt, 2), round((first + b * step) * dt, 2)])
def mul4(q): return [-v for v in q]
def pack(rows): return b'BLM1' + struct.pack('<I', len(rows)) + b''.join(struct.pack(f'<{SIZE}h', *(max(-32767, min(32767, round(v * (2000 if i < 3 else 32767)))) for i, v in enumerate(r))) for r in rows)
