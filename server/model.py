"""바깥에서 만든 3D 모델(GLB)을 보관함의 자산으로 만든다. 화면은 web/engine/model.js가 그린다.

크기는 모델 안의 값으로 재고, 바닥 가운데가 원점이 되게 맞춘다. parts에는 같은 크기의 상자를 넣어
크기 계산과 물리가 다른 소품과 똑같이 돌게 한다.
"""
import hashlib, json, re, struct
from .docs import ROOT, Refused

LIMIT = 120_000_000
CANT = {'KHR_draco_mesh_compression': 'Draco 압축', 'EXT_meshopt_compression': 'Meshopt 압축', 'KHR_texture_basisu': 'KTX2 그림'}

def scene(data):
    """GLB의 설명 부분(JSON). 그대로 화면에 넘겨도 되는 파일인지도 본다."""
    if data[:4] != b'glTF': raise Refused('GLB 파일만 넣을 수 있습니다. FBX, OBJ, Blender 파일은 Blender에서 glTF Binary(.glb)로 내보내 주세요')
    if len(data) > LIMIT: raise Refused('3D 모델은 120MB까지입니다')
    try:
        _, version, total, size, kind = struct.unpack_from('<IIIII', data)
        if version != 2 or total > len(data) or kind != 0x4e4f534a: raise ValueError
        g = json.loads(data[20:20 + size])
    except (struct.error, ValueError): raise Refused('GLB 파일이 깨졌거나 버전 2가 아닙니다') from None
    hard = [CANT[x] for x in g.get('extensionsRequired') or [] if x in CANT]
    if hard: raise Refused(f"{', '.join(hard)}을(를) 쓴 모델은 읽지 못합니다. 압축을 끄고 다시 내보내 주세요")
    if any(x.get('uri') and not x['uri'].startswith('data:') for k in ('buffers', 'images') for x in g.get(k) or []): raise Refused('그림이나 자료가 파일 밖에 있습니다. 한 파일(GLB)로 묶어 내보내 주세요')
    return g

def times(a, b): return [sum(a[k * 4 + r] * b[c * 4 + k] for k in range(4)) for c in range(4) for r in range(4)]   # 열 우선 4x4
def local(n):
    if n.get('matrix'): return n['matrix']
    t, (x, y, z, w), s = n.get('translation', [0, 0, 0]), n.get('rotation', [0, 0, 0, 1]), n.get('scale', [1, 1, 1])
    R = [[1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w)], [2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w)], [2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)]]
    return [*[v * s[0] for v in R[0]], 0, *[v * s[1] for v in R[1]], 0, *[v * s[2] for v in R[2]], 0, *t, 1]
def bounds(g):
    """모델 전체를 감싸는 상자 (작은 쪽, 큰 쪽)."""
    lo, hi, seen = [1e30] * 3, [-1e30] * 3, 0; nodes = g.get('nodes') or []
    todo = [(i, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]) for i in ((g.get('scenes') or [{}])[g.get('scene', 0)].get('nodes') or [])]
    while todo:
        i, up = todo.pop(); seen += 1
        if seen > 100_000: raise ValueError
        n = nodes[i]; m = times(up, local(n)); todo += [(k, m) for k in n.get('children') or []]
        for p in (g['meshes'][n['mesh']]['primitives'] if 'mesh' in n else []):
            a = g['accessors'][p['attributes']['POSITION']]
            for c in range(8):
                v = [(a['max'] if c >> k & 1 else a['min'])[k] for k in range(3)]
                for r in range(3): q = sum(m[k * 4 + r] * v[k] for k in range(3)) + m[12 + r]; lo[r], hi[r] = min(lo[r], q), max(hi[r], q)
    if lo[0] > hi[0] or max(h - l for l, h in zip(lo, hi)) <= 0: raise ValueError
    return lo, hi

def add(data, name, kind='prop', size=None, yaw=0, taken=()):
    """파일을 보관함에 두고 (자산 id, 자산 문서)를 준다. size는 가장 긴 쪽의 실제 길이(m), yaw는 앞을 +X로 돌리는 각도(GLB의 앞은 보통 +Z라 270)."""
    g = scene(data)
    try: lo, hi = bounds(g)
    except (KeyError, IndexError, ValueError, TypeError): raise Refused('모델에서 모양을 찾지 못했습니다') from None
    if kind not in ('prop', 'vehicle'): raise Refused('모델은 소품이나 탈것으로만 넣을 수 있습니다')
    long = max(h - l for l, h in zip(lo, hi)); k = size / long if size else 1; yaw = round((yaw or 0) / 90) * 90 % 360
    if not .01 <= long * k <= 500: raise Refused(f'모델의 긴 쪽이 {long * k:.3g}m입니다. 실제 크기(m)를 함께 정해 주세요')
    d = [(h - l) * k for l, h in zip(lo, hi)]; box = [round(max(.01, v), 3) for v in (d if yaw % 180 == 0 else [d[2], d[1], d[0]])]
    file = hashlib.sha256(data).hexdigest()[:16] + '.glb'; p = ROOT/'library/models'/file; p.parent.mkdir(parents=True, exist_ok=True)
    if not p.exists(): p.write_bytes(data)
    name = (str(name or '').strip() or '3D 모델')[:80]; base = re.sub(r'[^a-z0-9]+', '-', name.lower()).strip('-')[:30] or 'model'; id, n = base, 2
    while id in taken: id, n = f'{base}-{n}', n + 1
    made = (g.get('asset') or {}); info = ' · '.join(str(v)[:120] for v in (made.get('copyright'), (made.get('extras') or {}).get('author') if isinstance(made.get('extras'), dict) else None, (made.get('extras') or {}).get('license') if isinstance(made.get('extras'), dict) else None) if v)
    return id, dict(id=id, kind=kind, name=name, model=dict(file=file, scale=round(k, 6), yaw=yaw, offset=[round(-(l + h) / 2 * k, 4) if i != 1 else round(-l * k, 4) for i, (l, h) in enumerate(zip(lo, hi))], **({'credit': info[:300]} if info else {})), parts=[dict(pos=[0, round(box[1] / 2, 3), 0], size=box, color='#9a9a9a')])
