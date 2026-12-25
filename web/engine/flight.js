// 하늘을 나는 길. 씬의 course(함께 가는 큰 길)와 배우의 fly(그 길에서 떨어진 자리)를 초당 120번 표로 편다. 같은 시각은 언제나 같은 값이다.
// course: [{ t, pos, hard }], fly: [{ t, at:[앞, 위, 오른쪽] 또는 pos:[x,y,z], hard }]. cut인 키는 앞과 끊고 새 자리에서 다시 시작한다(컷이 바뀌는 순간에 쓴다). hard인 키에서는 꺾이고, 나머지는 멈추지 않고 휘어 지나간다.
import { THREE, clamp, deg, lerp, smooth } from './math.js';
export const RATE = 120;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), UP = V(0, 1, 0);

/** 멈추지 않고 지나가는 곡선. */
export function flow(K, get) {
  const n = K.length, T = K.map(k => k.t), P = K.map(get);
  if (n === 1) return () => [...P[0]];
  const d = T.slice(1).map((t, i) => P[i].map((v, c) => (P[i + 1][c] - v) / (t - T[i])));
  const side = (i, left) => { if (i === 0) return d[0]; if (i === n - 1) return d[n - 2]; if (K[i].hard) return left ? d[i - 1] : d[i]; const a = T[i] - T[i - 1], b = T[i + 1] - T[i]; return d[i].map((v, c) => (d[i - 1][c] * b + v * a) / (a + b)); };
  return t => {
    if (t <= T[0]) return [...P[0]]; if (t >= T[n - 1]) return [...P[n - 1]];
    let i = 0; while (T[i + 1] <= t) i++;
    const h = T[i + 1] - T[i], u = (t - T[i]) / h, u2 = u * u, u3 = u2 * u, a = side(i, false), b = side(i + 1, true);
    return P[i].map((v, c) => (2 * u3 - 3 * u2 + 1) * v + (u3 - 2 * u2 + u) * h * a[c] + (3 * u2 - 2 * u3) * P[i + 1][c] + (u3 - u2) * h * b[c]);
  };
}
const table = (n, w, f) => { const a = new Float32Array(n * w); for (let i = 0; i < n; i++) a.set(f(i / RATE, i), i * w); return a; };
const read = (a, w, n, t) => { const x = clamp(t * RATE, 0, n - 1.001), i = Math.floor(x), u = x - i, o = new Array(w); for (let k = 0; k < w; k++) o[k] = lerp(a[i * w + k], a[i * w + w + k] ?? a[i * w + k], u); return o; };

/** 가는 방향과 기울인 위쪽. bank는 도는 쪽으로 기우는 정도. */
function frames(pos, n, bank, win) {
  const at = i => V().fromArray(pos, clamp(i, 0, n - 1) * 3), dir = [], up = [];
  let last = V(1, 0, 0), u = V(0, 1, 0);
  for (let i = 0; i < n; i++) { const a = Math.max(0, i - win), b = Math.min(n - 1, i + win), d = at(b).sub(at(a)); if (d.length() * RATE / (b - a) > 2.5) last = d.normalize(); dir.push(last.clone()); }
  const g = Math.round(RATE * .1);
  for (let i = 0; i < n; i++) {
    const d = dir[i], a = Math.max(0, i - g), b = Math.min(n - 1, i + g), s = (b - a) / 2 / RATE, acc = at(b).add(at(a)).addScaledVector(at((a + b) >> 1), -2).divideScalar(s * s);
    acc.addScaledVector(d, -acc.dot(d)); if (acc.length() > 160) acc.setLength(160);
    const want = V(0, 9.8 + 14, 0).addScaledVector(acc, bank); want.addScaledVector(d, -want.dot(d));
    u.addScaledVector(d, -u.dot(d)); if (u.lengthSq() < 1e-6) u.set(-d.y, d.x, 0); u.normalize();
    const pull = clamp(want.length() / 24, 0, 1); if (want.lengthSq() > 1e-6) u.lerp(want.normalize(), i ? 1 - Math.exp(-pull * 6 / RATE) : 1).addScaledVector(d, -u.dot(d)).normalize();
    up.push(u.clone());
  }
  return { dir, up };
}
export const basis = (d, u) => new THREE.Matrix4().makeBasis(d, u, V().crossVectors(d, u));

/** 큰 길. at(t)는 { pos, dir, up, right }. */
export function buildCourse(keys, duration) {
  const n = Math.ceil(duration * RATE) + 2, path = flow(keys, k => k.pos), pos = table(n, 3, path), F = frames(pos, n, .12, 10);
  return { keys, at: t => { const x = clamp(t * RATE, 0, n - 1.001), i = Math.floor(x), u = x - i, dir = F.dir[i].clone().lerp(F.dir[i + 1], u).normalize(), up = F.up[i].clone().lerp(F.up[i + 1], u); up.addScaledVector(dir, -up.dot(dir)).normalize(); return { pos: read(pos, 3, n, t), dir, up, right: V().crossVectors(dir, up) }; } };
}

/** 배우가 나는 길. tracks.js의 keyTrack과 같은 모양에 몸의 방향(dir, up)을 더한다. */
export function flyTrack(actor, course, duration) {
  const n = Math.ceil(duration * RATE) + 2, home = { pos: [0, 0, 0], dir: V(1, 0, 0), up: V(0, 1, 0), right: V(0, 0, 1) }, at = t => course?.at(t) ?? home;
  const off = k => { if (!k.pos) return k.at; const c = at(k.t), d = V(...k.pos).sub(V(...c.pos)); return [d.dot(c.dir), d.dot(c.up), d.dot(c.right)]; };
  // 세상 좌표로 적은 키가 이어지면 길과 상관없이 그대로 잇는다
  const pieces = []; for (const k of actor.fly) { if (!pieces.length || k.cut) pieces.push([]); pieces.at(-1).push(k); }
  const ways = pieces.map(K => {
    const runs = []; for (const k of K) { const w = !!k.pos, r = runs.at(-1); if (r && r.world === w) r.keys.push(k); else runs.push({ world: w, keys: [k] }); }
    const slot = flow(K, off), free = runs.filter(r => r.world && r.keys.length > 1).map(r => ({ a: r.keys[0].t, b: r.keys.at(-1).t, f: flow(r.keys, k => k.pos) }));
    return t => { const r = free.find(r => t >= r.a && t <= r.b); if (r) return r.f(t); const c = at(t), [a, u, s] = slot(t); return [0, 1, 2].map(k => c.pos[k] + c.dir.getComponent(k) * a + c.up.getComponent(k) * u + c.right.getComponent(k) * s); };
  });
  const cuts = pieces.map((K, i) => i ? K[0].t : 0), which = t => { let i = cuts.length - 1; while (i && cuts[i] > t + 1e-4) i--; return i; };
  const pos = table(n, 3, t => ways[which(t)](t)), edge = cuts.map(t => Math.ceil(t * RATE - 1e-3)); edge.push(n);
  const F = { dir: [], up: [] }, speed = new Float32Array(n);
  for (let s = 0; s < cuts.length; s++) {
    const a = edge[s], b = edge[s + 1], G = frames(pos.subarray(a * 3, b * 3), b - a, .3, 4); F.dir.push(...G.dir); F.up.push(...G.up);
    for (let i = a; i < b; i++) { const p = Math.max(a, i - 3), q = Math.min(b - 1, i + 3); speed[i] = Math.hypot(...[0, 1, 2].map(k => pos[q * 3 + k] - pos[p * 3 + k])) * RATE / Math.max(1, q - p); }
  }
  let y = 0; const yaw = table(n, 1, (t, i) => { const d = F.dir[i]; if (Math.hypot(d.x, d.z) > .05) { const w = deg(Math.atan2(d.z, d.x)); y += ((w - y + 540) % 360 + 360) % 360 - 180; } return [y]; });
  let sum = 0; const dist = table(n, 1, (t, i) => { if (i) sum += speed[i] / RATE; return [sum]; });
  const one = a => t => read(a, 1, n, t)[0];
  return { keys: actor.fly.map(k => ({ ...k, pos: k.pos ?? read(pos, 3, n, k.t) })), pos: t => read(pos, 3, n, t), yaw: one(yaw), since: t => cuts[which(t)], until: t => (edge[which(t) + 1] - 1) / RATE, speed: one(speed), dist: one(dist), phase: () => 0,
    frame: t => { const x = clamp(t * RATE, 0, n - 1.001), i = Math.floor(x), u = x - i, dir = F.dir[i].clone().lerp(F.dir[i + 1], u).normalize(), up = F.up[i].clone().lerp(F.up[i + 1], u); up.addScaledVector(dir, -up.dot(dir)).normalize(); return { dir, up }; } };
}
