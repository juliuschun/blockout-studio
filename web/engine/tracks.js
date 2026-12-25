// 키를 초당 120번 표로 펼친다. 같은 시각은 언제나 같은 값이라 되감기와 탐색이 자유롭다.
import { THREE, clamp, curve3, deg, lerp, rad, smooth } from './math.js';
export const RATE = 120;
const near = (from, to) => from + ((to - from + 540) % 360 + 360) % 360 - 180;   // from에서 가장 가까운 to

export function keyTrack(actor, duration) {
  const keys = actor.keys?.length ? actor.keys : [{ t: 0, pos: actor.pos ?? [0, 0, 0], yaw: actor.yaw ?? 0 }];
  let last = actor.pos ?? keys.find(k => k.pos)?.pos ?? [0, 0, 0];
  const K = keys.map(k => ({ ...k, pos: last = k.pos ?? last }));
  const path = curve3(K.map(k => k.t), K.map(k => k.pos), actor.ease), n = Math.ceil(duration * RATE) + 2;
  const pos = new Float32Array(n * 3), yaw = new Float32Array(n), speed = new Float32Array(n), dist = new Float32Array(n), phase = new Float32Array(n), heading = new Float32Array(n);
  const wheels = !!actor.def?.wheels, back = !!actor.reverse;
  for (let i = 0; i < n; i++) { const p = path(i / RATE); pos.set(p, i * 3); }
  // 이동 방향에서 얻는 자동 방향
  let h = null, first = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1) * 3, b = Math.min(n - 1, i + 1) * 3, dx = pos[b] - pos[a], dz = pos[b + 2] - pos[a + 2], v = Math.hypot(dx, dz) * RATE / Math.max(1, (b - a) / 3);
    speed[i] = v;
    if (v > .12) { const now = deg(Math.atan2(dz, dx)) + (back ? 180 : 0); if (h === null) { h = now; first = i; } const to = near(h, now); h = wheels || i === first ? to : h + (to - h) * .12; }
    heading[i] = h ?? NaN;
  }
  const start = K[0].yaw ?? actor.yaw ?? (h === null ? 0 : heading[first]);
  for (let i = 0; i < n && Number.isNaN(heading[i]); i++) heading[i] = start;
  let prev = null, j = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE; while (j < K.length - 1 && K[j + 1].t <= t) j++;
    const a = K[j], b = K[j + 1], ay = a.yaw ?? (K.length === 1 ? actor.yaw : undefined), by = t < a.t ? a.yaw : b?.yaw;
    const moving = b && (Math.hypot(b.pos[0] - a.pos[0], b.pos[2] - a.pos[2]) > .05);
    let y;
    if (ay !== undefined && by !== undefined && b) y = lerp(ay, near(ay, by), smooth((t - a.t) / (b.t - a.t)));
    else if (ay !== undefined) y = moving ? lerp(ay, near(ay, heading[i]), smooth((t - a.t) / .4)) : ay;
    else y = heading[i];
    if (ay === undefined && by !== undefined && b) y = lerp(y, near(y, by), smooth(1 - (b.t - t) / Math.min(.5, b.t - a.t)));
    if (prev !== null) y = near(prev, y);
    if (ay === undefined && by === undefined && !moving && prev !== null) y = prev;
    yaw[i] = prev = y;
  }
  for (let i = 1; i < n; i++) {
    const dx = pos[i * 3] - pos[i * 3 - 3], dz = pos[i * 3 + 2] - pos[i * 3 - 1], c = Math.cos(rad(yaw[i])), s = Math.sin(rad(yaw[i])), along = dx * c + dz * s, d = Math.hypot(dx, dz);
    dist[i] = dist[i - 1] + (wheels ? along : d);
    phase[i] = phase[i - 1] + Math.PI * Math.sign(along || 1) * d / (.62 + .16 * Math.min(speed[i], 6));
  }
  const sample = (arr, t) => { const x = clamp(t * RATE, 0, n - 1.001), i = Math.floor(x); return lerp(arr[i], arr[i + 1] ?? arr[i], x - i); };
  return {
    pos: t => { const x = clamp(t * RATE, 0, n - 1.001), i = Math.floor(x), u = x - i, a = i * 3; return [0, 1, 2].map(k => lerp(pos[a + k], pos[a + 3 + k] ?? pos[a + k], u)); },
    yaw: t => sample(yaw, t), speed: t => sample(speed, t), dist: t => sample(dist, t), phase: t => sample(phase, t), keys: K,
  };
}

/** 물리 결과(위치 3 + 회전 4, 초당 60번)를 시각 t로 읽는다. */
export const BAKE_RATE = 60;
export function bodyTrack(data) {
  const n = data.length / 7, qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
  return t => {
    const x = clamp(t * BAKE_RATE, 0, n - 1), i = Math.min(n - 1, Math.floor(x)), j = Math.min(n - 1, i + 1), u = x - i, a = i * 7, b = j * 7;
    qa.fromArray(data, a + 3).slerp(qb.fromArray(data, b + 3), u);
    return { pos: [0, 1, 2].map(k => lerp(data[a + k], data[b + k], u)), quat: qa.clone().normalize() };
  };
}
