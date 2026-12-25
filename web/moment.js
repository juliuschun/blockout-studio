// 가리킨 순간이나 구간을 AI가 읽을 값으로 바꾼다. 누가 어디서 어디로 움직였고, 화면 어디에 보이고, 카메라가 어떻게 바뀌었는지.
import { THREE, clamp, len, sub } from './engine/math.js';

const r2 = v => Math.round(v * 100) / 100, V = v => v.map(r2), T = t => Math.round(t * 1000) / 1000;

/** 화면 기준 오른쪽(바닥 평면 위). */
export const right = c => { const d = sub(c.look, c.eye), l = Math.hypot(d[0], d[2]) || 1; return [r2(-d[2] / l), 0, r2(d[0] / l)]; };
export const project = (p, cam) => { const v = new THREE.Vector3(...p).project(cam); return v.z < 1 && v.z > -1 ? [(v.x + 1) / 2, (1 - v.y) / 2] : null; };

/** 구간에서 볼 만한 시각. 처음, 걸친 컷마다 가운데, 끝. */
export function moments(f, from, to) {
  if (!(to > from)) return [T(from)];
  const last = Math.min(to, f.duration) - 1 / f.fps, cuts = f.shots.filter(s => s.start < last && s.end > from).map(s => (Math.max(s.start, from) + Math.min(s.end, last)) / 2);
  const mid = cuts.length > 2 ? [cuts[Math.floor(cuts.length / 3)], cuts[Math.floor(cuts.length * 2 / 3)]] : cuts; return [...new Set([from, ...mid, Math.max(from, last)].map(T))];
}

export function moment(f, { scene, from, to, object, point }) {
  const ranged = to > from, end = ranged ? Math.min(to, f.duration) - 1 / f.fps : from, n = ranged ? clamp(Math.ceil((end - from) / .5) + 1, 3, 9) : 1, times = Array.from({ length: n }, (_, i) => T(n === 1 ? from : from + (end - from) * i / (n - 1)));
  const shots = f.shots.filter(s => ranged ? s.start < end && s.end > from : s === f.shotOf(from)).concat(!ranged && f.forced?.take ? [f.forced] : []), camera = [], seen = new Map(), box = new THREE.Box3(), fr = new THREE.Frustum(), M = new THREE.Matrix4(); let dir;
  for (const t of [...new Set([...times, ...shots.filter(s => s.start > from).map(s => T(s.start))])].sort((a, b) => a - b)) {
    const c = f.pose(t), k = c.key; f.three.updateMatrixWorld(true); f.cam.updateMatrixWorld(true); fr.setFromProjectionMatrix(M.multiplyMatrices(f.cam.projectionMatrix, f.cam.matrixWorldInverse)); if (t <= (from + end) / 2 || !dir) dir = right(c);
    camera.push({ t, shot: f.shotOf(t).id, eye: V(c.eye), look: V(c.look), distance: r2(k.distance), azimuth: r2(k.azimuth), elevation: r2(k.elevation), lens: r2(k.lens) });
    for (const a of f.actors) {
      const p = V(f.at(a, t).pos), o = seen.get(a) ?? { path: [], seen: null }; seen.set(a, o); if (times.includes(t)) o.path.push([t, ...p]);
      box.setFromObject(a.group); if (box.isEmpty() || !fr.intersectsBox(box)) continue;
      const m = box.getCenter(new THREE.Vector3()).toArray(), far = len(sub(m, c.eye)), s = project(m, f.cam); if (far < 90 && (!o.seen || (o.seen.off && s))) o.seen = { far: r2(far), screen: s?.map(v => clamp(Math.round(v * 100), -50, 150)), off: !s };
    }
  }
  const same = (a, b) => a.shot === b.shot && ['eye', 'look'].every(k => len(sub(a[k], b[k])) < .02) && Math.abs(a.lens - b.lens) < .1, cams = camera.filter((c, i) => !i || !same(c, camera[i - 1]));
  const rows = [...seen].map(([a, o]) => { const moved = Math.max(...o.path.map(p => len(sub(p.slice(1), o.path[0].slice(1))))) > .05; return { a, o, moved, picked: a.id === object }; }).filter(x => x.o.seen || x.moved || x.picked)
    .sort((x, y) => y.picked - x.picked || y.moved - x.moved || (y.a.def.kind === 'person') - (x.a.def.kind === 'person') || (x.o.seen?.far ?? 99) - (y.o.seen?.far ?? 99));
  // 줄지어 놓인 같은 물건은 하나로 묶고, 물리로 흩어진 조각은 처음과 끝만 적는다
  const kept = [], groups = new Map(); for (const x of rows) { const key = x.a.item, still = !x.moved && !x.picked; if (still && groups.has(key)) { groups.get(key).same++; continue; } if (still) groups.set(key, x); x.same = 1; kept.push(x); }
  const main = kept.filter(x => x.picked || x.moved || x.a.def.name), rest = kept.filter(x => !main.includes(x)).concat(main.slice(16)), brief = x => x.a.body && !x.picked && x.a.def.kind !== 'person' ? [x.o.path[0], x.o.path.at(-1)] : x.o.path;
  const poseAt = (a, t) => (a.keys ?? []).filter(k => k.pose && k.t <= t + .01).at(-1)?.pose;
  return {
    scene, from: T(from), to: T(ranged ? to : from), duration: f.duration, shots: shots.map(s => ({ id: s.id, ...(s.take ? { 다른_앵글: true } : { number: s.index + 1 }), start: s.start, end: s.end })), picked: object ?? undefined, point: point ? V(point) : undefined, 화면_오른쪽: dir, camera: cams,
    objects: main.slice(0, 16).map(x => [x, x.a, x.o, x.moved, x.picked]).map(([x, a, o, moved, picked]) => ({
      id: a.id, ...(x.same > 1 ? { 같은_것: x.same } : {}), name: a.def.name, kind: a.def.kind, ...(a.origin === 'set' ? { 세트: true } : {}), ...(picked ? { picked: true } : {}), ...(moved ? { path: brief(x) } : { pos: o.path[0].slice(1), yaw: r2(f.at(a, from).yaw ?? 0) }), ...(o.seen ? { screen: o.seen.screen, far: o.seen.far } : { 화면_밖: true }),
      ...(poseAt(a, end) ? { pose: poseAt(a, end) } : {}), ...(ranged && a.keys?.some(k => k.t >= from && k.t <= to) ? { keys: a.keys.map((k, i) => [i, k.t]).filter(k => k[1] >= from && k[1] <= to) } : {}), ...(a.body && end >= (a.physics?.from ?? 0) ? { 물리: a.physics?.from ?? 0 } : {}) })),
    ...(rest.length ? { 그밖에_보이는: [...new Set(rest.map(x => x.a.item))] } : {}),
  };
}
