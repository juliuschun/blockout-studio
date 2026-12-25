// 실제 사람 동작의 재생. 자료는 server/motion.py가 만든 library/motions/<id>.bin이다.
// 배우의 motions: [{ t, use, until?, speed?, blend? }]. 돌아가는 동작(loop)은 배우가 움직인 거리에 맞춰 발을 구른다.
import { tr } from '../lang.js';
import { THREE, clamp, deg, lerp, rad, smooth } from './math.js';

const FPS = 30, JOINTS = 13, SIZE = 3 + 4 * JOINTS, kept = new Map();
export const LEG = .95 / 1.75;   // 키에 대한 다리 길이(엉덩이에서 발바닥까지). people.js의 뼈 길이와 같다
/** 동작 자료를 읽는 방법. 시험할 때 바꿀 수 있다. */
export const source = { get: async (id, m) => { const r = await fetch(`/motions/${id}.bin?v=${m.v ?? 0}`); if (!r.ok) throw new Error(tr`동작 "${id}"의 자료가 없습니다`); return r.arrayBuffer(); } };
export function unpack(buffer) {
  const v = new DataView(buffer); if (v.getUint32(0) !== 0x424c4d31) throw new Error(tr('동작 자료가 아닙니다'));
  const n = v.getUint32(4, true), a = new Float32Array(n * SIZE); for (let i = 0; i < a.length; i++) a[i] = v.getInt16(8 + i * 2, true) / (i % SIZE < 3 ? 2000 : 32767); return { n, a };
}
export async function load(ids, lib) {
  await Promise.all([...new Set(ids)].map(id => { const m = lib?.[id], key = `${id}:${m?.v ?? 0}`; if (!m) return; if (!kept.has(key)) { const job = source.get(id, m).then(unpack); kept.set(key, job); job.catch(() => kept.delete(key)); } return kept.get(key).then(d => { m.data = d; }, () => {}); }));
}
const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0);
/** x번째 프레임의 숫자들. */
function read({ n, a }, x) {
  x = clamp(x, 0, n - 1); const i = Math.min(n - 1, Math.floor(x)), j = Math.min(n - 1, i + 1), u = x - i, out = new Float32Array(SIZE);
  for (let c = 0; c < 3; c++) out[c] = lerp(a[i * SIZE + c], a[j * SIZE + c], u);
  for (let c = 3; c < SIZE; c += 4) qa.fromArray(a, i * SIZE + c).slerp(qb.fromArray(a, j * SIZE + c), u).toArray(out, c);
  return out;
}
/** 배우의 track에 동작의 이동과 방향을 더하고, a.clips(t)로 그 시각의 동작들을 준다. */
export function withMotions(a, lib, duration) {
  const list = (a.motions ?? []).map(m => ({ ...m, clip: lib?.[m.use] })).filter(m => m.clip?.data).sort((x, y) => x.t - y.t); if (!list.length) return;
  const base = a.track, K = base.keys, leg = LEG * (a.def.height ?? 1.75) * (typeof a.scale === 'number' ? a.scale : 1);
  list.forEach((m, i) => {
    const c = m.clip, long = (c.data.n - 1) / FPS, speed = m.speed ?? 1; m.long = long; m.rate = speed; m.natural = m.t + long / speed;
    m.end = m.until ?? (c.loop ? list[i + 1]?.t ?? duration + 9 : m.natural); m.blend ??= .25;
    const far = base.dist(Math.min(duration, m.end)) - base.dist(m.t), stride = Math.hypot(c.data.a[(c.data.n - 1) * SIZE], c.data.a[(c.data.n - 1) * SIZE + 2]) * leg;
    m.stride = c.loop && far > .2 && stride > .3 * leg ? stride : 0;
    // 움직이는 키가 이 동작과 겹치면 이동은 키가 맡고, 아니면 녹화된 만큼 실제로 움직인다
    m.go = !c.loop && !(K.length > 1 && base.dist(Math.min(m.natural, duration)) - base.dist(m.t) > .1); m.next = K.find(k => k.t > m.natural - 1e-6 && k.t > m.t)?.t;
  });
  const at = (m, t) => m.stride ? ((base.dist(t) - base.dist(m.t)) / m.stride % 1 + 1) % 1 * m.long : m.clip.loop ? Math.max(0, t - m.t) * m.rate % m.long : clamp((t - m.t) * m.rate, 0, m.long);
  const left = (m, t) => m.next === undefined ? 1 : 1 - smooth((t - m.natural) / Math.max(.05, m.next - m.natural)), turn = (m, t) => m.go ? (m.clip.turn ?? 0) * clamp(at(m, t) / m.long, 0, 1) : 0;
  const yaw = (t, n = list.length) => { let y = base.yaw(t); for (let i = 0; i < n; i++) { const m = list[i]; if (m.go && t > m.t) y += turn(m, t) * left(m, t); } return y; };
  a.track = { ...base, yaw: t => yaw(t), pos: t => {
    const p = base.pos(t);
    list.forEach((m, i) => { if (!m.go || t <= m.t) return; const f = read(m.clip.data, at(m, t) * FPS), y = rad(yaw(m.t, i)), w = left(m, t) * leg, c = Math.cos(y), s = Math.sin(y); p[0] += (f[0] * c - f[2] * s) * w; p[2] += (f[0] * s + f[2] * c) * w; });
    return p;
  } };
  a.clips = t => list.flatMap(m => {
    const w = (m.t <= 0 ? 1 : smooth((t - m.t) / m.blend)) * (1 - smooth((t - m.end) / m.blend)); if (t < m.t || w <= 0) return [];
    const f = read(m.clip.data, at(m, t) * FPS); if (m.go) qa.setFromAxisAngle(UP, rad(turn(m, t))).multiply(qb.fromArray(f, 3)).toArray(f, 3); return [{ w, f }];
  });
}

/** 하늘을 나는 인물의 동작들. 이동은 fly가 맡고 자세만 준다. from은 자료 안의 시작 초, turn은 몸을 돌려 세우는 각도. 뒤의 동작이 앞의 동작을 덮는다. */
export function airMotions(a, lib) {
  const list = (a.motions ?? []).map(m => ({ ...m, clip: lib?.[m.use] })).filter(m => m.clip?.data).sort((x, y) => x.t - y.t);
  list.forEach((m, i) => {
    const long = (m.clip.data.n - 1) / FPS, speed = m.speed ?? 1, from = m.from ?? 0, next = list[i + 1]; m.at = t => m.clip.loop ? (from + Math.max(0, t - m.t) * speed) % long : clamp(from + (t - m.t) * speed, 0, long);
    m.blend ??= .12; m.end = m.until ?? (m.clip.loop ? next?.t ?? 1e9 : m.t + (long - from) / speed); m.meets = !!next && next.t < m.end + .05; m.gone = m.meets ? next.t + (next.blend ?? .12) : m.end + (m.out ?? .2);
    const A = read(m.clip.data, m.at(m.t) * FPS), B = read(m.clip.data, m.at(m.end) * FPS); m.sway = t => { const f = read(m.clip.data, m.at(t) * FPS), u = clamp((t - m.t) / (m.end - m.t), 0, 1); return [0, 1, 2].map(k => f[k] - lerp(A[k], B[k], u)); }; m.frame = t => read(m.clip.data, m.at(t) * FPS);
  });
  return t => list.filter(m => t >= m.t && t < m.gone).map(m => ({ m, w: (m.t <= 0 ? 1 : smooth((t - m.t) / m.blend)) * (m.meets ? 1 : 1 - smooth((t - m.end) / (m.out ?? .2))), f: m.frame(t), sway: m.sway(t) }));
}
