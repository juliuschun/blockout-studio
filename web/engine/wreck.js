// 부서지는 바위와 고리. 씬의 wrecks에 "언제, 무엇이, 어디를 맞아 부서지는지"만 적으면 진짜 모양대로 조각을 내고 Rapier로 한 번 계산해 표로 굳힌다. 같은 시각은 언제나 같은 그림이다.
// wrecks: [{ id, t, of, cut:[아래, 위], at, dir, power, radius, pieces, chips, top, tip, life, clear, lane, splash, shake, seed, float, kicks }]
// of: 부서질 물체(바위기둥 rock, 고리 ruin). cut: 잘게 부서지는 높이(m). 그 아래는 그루터기로 남고 그 위는 큰 덩어리 top개로 떨어진다. tip: 큰 덩어리가 넘어지는 쪽과 빠르기 [x, z, 도/초]
// float: { count, at, from, to, size:[작은, 큰] }이면 물체 대신 허공에 떠 있는 돌이다. kicks: [{ t, at, power, radius }] 충격이 올 때마다 바깥으로 밀려난다
import { THREE, clamp, len, rad, smooth, sub } from './math.js';
import { noise3, random, rock, rockRadius, rockRows, ruinBlocks } from './sky.js';
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), RATE = 30, SUB = 3, DT = 1 / (RATE * SUB), BIG = 2.6;
export const wreckLife = w => w.life ?? 4;

// ── 조각 내기: 씨앗마다 가까운 자리를 차지하게 평면으로 잘라 나눈다(보로노이). 모든 조각은 볼록하다
const box = (r, h) => { const p = [[-r, -h, -r], [r, -h, -r], [r, -h, r], [-r, -h, r], [-r, h, -r], [r, h, -r], [r, h, r], [-r, h, r]].map(v => V(...v)); return [[0, 1, 2, 3], [7, 6, 5, 4], [0, 4, 5, 1], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0]].map(f => ({ p: f.map(i => p[i].clone()), out: true })); };
function clip(faces, n, d, out) { // n·x <= d 쪽만 남긴다
  const res = [], rim = [];
  for (const f of faces) {
    const q = []; for (let i = 0; i < f.p.length; i++) { const a = f.p[i], b = f.p[(i + 1) % f.p.length], x = a.dot(n) - d, y = b.dot(n) - d; if (x <= 0) q.push(a); if (x < 0 && y > 0 || x > 0 && y < 0) { const c = a.clone().lerp(b, x / (x - y)); q.push(c); rim.push(c); } }
    if (q.length > 2) res.push({ p: q, out: f.out });
  }
  if (rim.length > 2) { const c = rim.reduce((s, v) => s.add(v), V()).divideScalar(rim.length), u = rim[0].clone().sub(c).normalize(), w = n.clone().cross(u), k = rim.map(v => { const e = v.clone().sub(c); return [Math.atan2(e.dot(w), e.dot(u)), v]; }).sort((a, b) => a[0] - b[0]).filter((v, i, l) => !i || v[1].distanceToSquared(l[i - 1][1]) > 1e-8); if (k.length > 2) res.push({ p: k.map(v => v[1]), out }); }
  return res;
}
/** 볼록한 조각 하나. 점은 가운데 기준, 바깥 면과 속 면의 밝기가 다르다. */
function chunk(faces, r) {
  const mid = V(); let n = 0, vol = 0; for (const f of faces) for (const p of f.p) { mid.add(p); n++; } mid.divideScalar(n);
  const pos = [], col = []; for (const f of faces) { const k = f.out ? .82 + .28 * r() : .95 + .4 * r(); for (let i = 1; i < f.p.length - 1; i++) { const a = f.p[0], b = f.p[i], c = f.p[i + 1], N = b.clone().sub(a).cross(c.clone().sub(a)), tri = N.dot(a.clone().sub(mid)) < 0 ? [a, c, b] : [a, b, c]; vol += Math.abs(N.dot(a.clone().sub(mid))) / 6; for (const v of tri) { pos.push(v.x - mid.x, v.y - mid.y, v.z - mid.z); col.push(k, k, k); } } }
  return { at: mid, pos: new Float32Array(pos), col: new Float32Array(col), vol };
}
const fromGeometry = (g, m, shade) => { const q = (g.index ? g.toNonIndexed() : g).applyMatrix4(m); q.computeBoundingBox(); const c = q.boundingBox.getCenter(V()), s = q.boundingBox.getSize(V()); q.translate(-c.x, -c.y, -c.z); const n = q.attributes.position.count; return { at: c, pos: q.attributes.position.array, col: q.attributes.color?.array ?? new Float32Array(n * 3).fill(shade ?? 1), vol: s.x * s.y * s.z * .6 }; };
/** 잔돌: 울퉁불퉁한 덩어리. */
const pebble = (at, s, r) => { const g = new THREE.IcosahedronGeometry(1, 0), p = g.attributes.position, k = r() * 99; for (let i = 0; i < p.count; i++) { const f = .55 + .8 * noise3(p.getX(i) * 1.7 + k, p.getY(i) * 1.7, p.getZ(i) * 1.7); p.setXYZ(i, p.getX(i) * f * s, p.getY(i) * f * s * .75, p.getZ(i) * f * s); } return fromGeometry(g, new THREE.Matrix4().setPosition(at), .7 + .35 * r()); };

/** 부서질 물체를 조각으로 나눈다. { pieces, stump, color } 자리는 모두 세상 기준. */
export function shatter(film, w) {
  const r = random((w.seed ?? 1) * 31 + w.id.length * 7 + w.id.charCodeAt(w.id.length - 1)), out = [], add = (p, o = {}) => { let q = 0; for (let i = 0; i < p.pos.length; i += 3) q = Math.max(q, Math.hypot(p.pos[i], p.pos[i + 1], p.pos[i + 2])); if (p.vol > 1e-4) out.push({ ...p, r: q, ...o }); };
  if (w.float) { const F = w.float, c = V(...F.at); for (let i = 0; i < F.count; i++) { const a = r() * 6.283, e = Math.asin(r() * 1.7 - .85), d = F.from + (F.to - F.from) * r() ** .7, s = F.size[0] + (F.size[1] - F.size[0]) * r() ** 3; add(pebble(V(Math.cos(a) * Math.cos(e) * d, Math.sin(e) * d, Math.sin(a) * Math.cos(e) * d).add(c), s, r)); } return { pieces: out, stump: null, color: w.color ?? '#a5746a' }; }
  const a = film.byId.get(w.of), part = a?.def.parts?.find(p => ['rock', 'ruin'].includes(p.shape)); if (!part) return { pieces: [], stump: null, color: '#a5746a' };
  const o = V(...(a.pos ?? [0, 0, 0])).add(V(...(part.pos ?? [0, 0, 0]))), M = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...(part.rot ?? [0, 0, 0]).map(rad))).setPosition(o), color = part.color, hit = V(...w.at);
  let stump = null;
  if (part.shape === 'ruin') for (const g of ruinBlocks(part)) add(fromGeometry(g, M, .8 + .3 * r()));
  else {
    const [W, H, D] = part.size, rows = rockRows(part), R = rockRadius(part), row = y => clamp(Math.round(((y - o.y) / H + .5) * rows), 0, rows), i0 = row(w.cut?.[0] ?? -1e9), i1 = row(w.cut?.[1] ?? 1e9), y0 = (i0 / rows - .5) * H, y1 = (i1 / rows - .5) * H;
    if (i0 > 0) stump = rock({ ...part, cut: [0, i0] }).applyMatrix4(M);
    if (i1 < rows) { const n = Math.min(w.top ?? 1, rows - i1); for (let k = 0; k < n; k++) add(fromGeometry(rock({ ...part, cut: [i1 + Math.round((rows - i1) * k / n), i1 + Math.round((rows - i1) * (k + 1) / n)] }), M), { top: true }); }
    if (i1 > i0) {
      const n = w.pieces ?? 60, sites = [], m = 14, inside = p => { const u = p.y / H + .5, q = Math.atan2(p.z / D, p.x / W); return Math.hypot(p.x / W, p.z / D) * 2 < R(u, q) * .96; }, h = hit.clone().sub(o); h.y = clamp(h.y, y0, y1);
      for (let g = 0; sites.length < n && g < n * 40; g++) { const near = r() < .62, s = .1 + .34 * r(), p = near ? V(h.x * .7 + (r() + r() - 1) * W * s * 1.6, h.y + (r() + r() - 1) * W * s * 2.4, h.z * .7 + (r() + r() - 1) * D * s * 1.6) : V((r() - .5) * W * 1.3, y0 + (y1 - y0) * r(), (r() - .5) * D * 1.3); if (p.y > y0 && p.y < y1 && inside(p) && sites.every(q => q.distanceToSquared(p) > .04)) sites.push(p); }
      const walls = Array.from({ length: m }, (_, i) => { const q = i / m * Math.PI * 2, c = Math.cos(q), s = Math.sin(q), far = u => { let d = 0; for (let j = -3; j <= 3; j++) { const e = q + j * Math.PI / m, k = R(u, e); d = Math.max(d, Math.cos(e) * k * W / 2 * c + Math.sin(e) * k * D / 2 * s); } return d; }, a0 = far(i0 / rows + .01), a1 = far(i1 / rows - .01), nn = V(c, -(a1 - a0) / (y1 - y0), s); return [nn, a0 + nn.y * y0]; }).map(([nn, a0]) => { const l = nn.length(); return [nn.divideScalar(l), a0 / l]; });
      sites.forEach((s, i) => {
        let f = clip(clip(box(W + D, H), V(0, -1, 0), -y0, false), V(0, 1, 0), y1, i1 === rows); for (const [nn, d] of walls) f = clip(f, nn, d, true);
        const L = sites.map((q, j) => [s.distanceTo(q), q, j]).filter(x => x[2] !== i).sort((x, y) => x[0] - y[0]).slice(0, 40); for (const [, q] of L) { const nn = q.clone().sub(s).normalize(); f = clip(f, nn, nn.dot(q.clone().add(s).multiplyScalar(.5)), false); if (!f.length) return; }
        const c = chunk(f, r); c.at.add(o); add(c);
      });
    }
  }
  for (let i = 0; i < (w.chips ?? 0); i++) add(pebble(hit.clone().add(V(r() - .5, r() - .5, r() - .5).multiplyScalar((part.size[0] ?? 8) * .5)), (.12 + .5 * r() ** 2) * (w.grain ?? 1), r), { chip: true });
  return { pieces: out, stump, color };
}

/** 접점과 멈춤까지 맞춘 두 사람의 실제 자리(cm). 때리는 자세나 멈춤만 바꿔도 조각이 비킬 길이 달라진다. */
const walked = f => { const out = []; for (const a of f.actors) if (a.fly) for (let t = 0; t < f.duration; t += 1 / 30) out.push(...a.track.pos(t).map(v => Math.round(v * 100))); return out; };
/** 계산에 영향을 주는 것의 목록. 카메라는 들어가지 않는다. */
export const wreckKey = f => f.wrecks.length ? [...(f.impactPaths ? ['impact', walked(f)] : []), f.wrecks, f.scene.course, f.actors.filter(a => a.fly).map(a => a.fly), f.actors.filter(a => a.def.parts?.some(p => ['rock', 'ruin'].includes(p.shape))).map(a => [a.id, a.pos, a.def.parts])] : [];

/** 하나씩 따로 계산한다. 결과는 조각마다 초당 30번의 [x, y, z, qx, qy, qz, qw]. */
export async function bakeWrecks(film) {
  const R = (await import('../vendor/rapier.js')).default; await R.init(); const out = {}, flyers = film.actors.filter(a => a.fly), water = film.set.ground?.water ? film.ground.y : null, xyz = v => ({ x: v.x, y: v.y, z: v.z });
  const pillars = film.actors.filter(a => a.def.parts?.[0]?.shape === 'rock').map(a => { const [W, H, D] = a.def.parts[0].size, k = a.def.parts[0].taper ?? .6; return { id: a.id, c: a.pos, H, r: (W + D) / 4 * (1 + k) / 2 * .94, w: film.wrecks.find(x => x.of === a.id) }; });
  for (const w of film.wrecks) {
    const { pieces } = shatter(film, w), r = random((w.seed ?? 1) * 77 + 5), world = new R.World({ x: 0, y: w.gravity ?? (w.float ? 0 : -9.81), z: 0 }); world.timestep = DT; const at = V(...(w.at ?? w.float.at)), dir = V(...(w.dir ?? [0, 0, 0]));
    for (const p of pillars) { if (Math.hypot(p.c[0] - at.x, p.c[2] - at.z) > 130) continue; let top = p.c[1] + p.H / 2, low = p.c[1] - p.H / 2; if (p.w && (p.w === w || p.w.t < w.t)) top = p.w.cut?.[0] ?? low; if (top - low > 2) world.createCollider(R.ColliderDesc.cylinder((top - low) / 2, p.r).setTranslation(p.c[0], (top + low) / 2, p.c[2]).setFriction(.7).setCollisionGroups(0x0001ffff)); }
    if (film.ground.y !== null && water === null) world.createCollider(R.ColliderDesc.cuboid(900, .5, 900).setTranslation(at.x, film.ground.y - .5, at.z).setCollisionGroups(0x0001ffff));
    const reach = w.radius ?? 14, B = pieces.map(p => {
      const e = p.at.clone().sub(at), l = e.length(), b = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(p.at.x, p.at.y, p.at.z).setCcdEnabled(!p.chip && p.r < 3)), hull = p.pos.map(v => v * .8), c = R.ColliderDesc.convexHull(hull) ?? R.ColliderDesc.ball(p.r * .6);
      world.createCollider(c.setMass(Math.max(.01, p.vol)).setFriction(.6).setRestitution(.15).setCollisionGroups(p.chip ? 0x00040001 : 0x00020003), b);
      const v = V(r() - .5, r() - .5, r() - .5); if (w.float) { b.setLinearDamping(1.1); b.setLinvel(xyz(v.multiplyScalar(.9)), true); b.setAngvel(xyz(V(r() - .5, r() - .5, r() - .5).multiplyScalar(1.4)), true); return b; }
      if (p.top && w.tip) { const [x, z, s] = w.tip, n = Math.hypot(x, z) || 1, a = rad(s), base = w.cut[1]; if (p === pieces.find(q => q.top)) { const o = film.byId.get(w.of).pos, h = V(o[0], base, o[2]), post = world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(h.x, h.y, h.z)); world.createImpulseJoint(R.JointData.revolute({ x: 0, y: 0, z: 0 }, xyz(h.sub(p.at)), { x: z / n, y: 0, z: -x / n }), post, b, true); b.setAngularDamping(0); }
        b.setAngvel({ x: z / n * a, y: 0, z: -x / n * a }, true); b.setLinvel({ x: x / n * a * (p.at.y - base), y: 0, z: z / n * a * (p.at.y - base) }, true); return b; } // 맨 아래 덩어리는 부러진 자리에 경첩처럼 걸려 넘어진다
      const s = (w.power ?? 20) * Math.exp(-l / reach) * clamp((1.6 / p.r) ** .5, .3, 1.7) * (.6 + .8 * r()); // 가까울수록, 작을수록 빠르다
      b.setLinvel(xyz(e.divideScalar(l || 1).add(v.multiplyScalar(.7)).add(dir).multiplyScalar(s)), true); b.setAngvel(xyz(V(r() - .5, r() - .5, r() - .5).multiplyScalar(Math.min(14, s / p.r * .8))), true); return b;
    });
    const n = Math.ceil(wreckLife(w) * RATE) + 1, table = new Float32Array(B.length * n * 7), kicks = (w.kicks ?? []).map(k => ({ ...k }));
    for (let i = 0; i < (n - 1) * SUB + 1; i++) {
      const s = i * DT, T = w.t + s;
      if (i % SUB === 0) B.forEach((b, j) => { const p = b.translation(), q = b.rotation(); table.set([p.x, p.y, p.z, q.x, q.y, q.z, q.w], (i / SUB * B.length + j) * 7); });
      for (const k of kicks) if (!k.done && T >= k.t - 1e-6) { k.done = true; B.forEach((b, j) => { const p = b.translation(), e = V(p.x - k.at[0], p.y - k.at[1], p.z - k.at[2]), l = e.length(), v = b.linvel(), u = (k.power ?? 20) * Math.exp(-l / (k.radius ?? 14)) * clamp((1 / pieces[j].r) ** .5, .4, 1.5); e.multiplyScalar(u / (l || 1)); b.setLinvel({ x: v.x + e.x, y: v.y + e.y, z: v.z + e.z }, true); const o = b.angvel(); b.setAngvel({ x: o.x + e.z * .12, y: o.y, z: o.z - e.x * .12 }, true); }); }
      // impactPaths면 지나간 바로 뒤도 비우고, 몸을 가릴 만큼 큰 조각은 더 멀리 비킨다
      // 나는 두 사람과 큰 길 앞은 비켜 준다: 곧 지나갈 자리에 있는 조각을 길 밖으로 민다
      const way = []; for (const a of flyers) for (const d of film.impactPaths ? [-.16, -.08, 0, .04, .09, .15, .22, .3] : [0, .04, .09, .15, .22, .3]) { const t = T + d; if (t >= 0 && t < film.duration) way.push([a.track.pos(t), w.clear ?? 1.8, Math.max(0, d), a.track.frame(t).dir, film.impactPaths]); }
      if (w.lane && film.course) for (let d = -.1; d < .75; d += .05) { const c = film.course.at(T + d); way.push([c.pos, w.lane, Math.max(0, d), c.dir]); }
      B.forEach((b, j) => {
        const p = b.translation(), q = pieces[j]; let v = b.linvel(), moved = false; if (q.r < 9) for (const [c, clear, d, along, wide] of way) { const e = V(p.x - c[0], p.y - c[1], p.z - c[2]), need = clear + q.r * (wide && q.r > BIG ? 1.4 : 1); if (Math.abs(e.x) > need || Math.abs(e.y) > need || Math.abs(e.z) > need) continue; const l = e.length(); if (l >= need) continue; e.addScaledVector(along, -e.dot(along)); if (e.lengthSq() < 1e-4) e.set(0, 1, 0); e.normalize(); const has = v.x * e.x + v.y * e.y + v.z * e.z, want = Math.min(70, (need - l) / Math.max(d, .05)); if (has < want) { v = { x: v.x + e.x * (want - has), y: v.y + e.y * (want - has), z: v.z + e.z * (want - has) }; moved = true; } }
        if (water !== null && p.y < water) { const k = 1 - 5 * DT; v = { x: v.x * k, y: v.y * k, z: v.z * k }; moved = true; } if (moved) b.setLinvel(v, true);
      });
      world.step();
    }
    out[`wreck:${w.id}`] = table; world.free();
  }
  return out;
}

/** 계산된 표로 그린다. 조각은 부서짐 하나에 메시 하나로 묶고, 보일 때만 점을 옮긴다. */
export function buildWrecks(film) {
  const list = film.wrecks.filter(w => film.baked.tracks[`wreck:${w.id}`]?.length).map(w => {
    const S = shatter(film, w), tab = film.baked.tracks[`wreck:${w.id}`], N = S.pieces.length, frames = tab.length / 7 / N, count = S.pieces.reduce((n, p) => n + p.pos.length, 0), g = new THREE.BufferGeometry(), base = new Float32Array(count), nor = new Float32Array(count), col = new Float32Array(count), from = []; let k = 0;
    const flat = new THREE.BufferGeometry(); for (const p of S.pieces) { from.push(k); base.set(p.pos, k); col.set(p.col, k); k += p.pos.length; } flat.setAttribute('position', new THREE.BufferAttribute(base, 3)); flat.computeVertexNormals(); nor.set(flat.attributes.normal.array); from.push(k);
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(count), 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mat = new THREE.MeshLambertMaterial({ color: S.color, vertexColors: true }), m = new THREE.Mesh(g, mat); m.frustumCulled = false; m.castShadow = m.receiveShadow = true; m.raycast = () => {}; m.visible = false; film.three.add(m);
    let stump = null; if (S.stump) { stump = new THREE.Mesh(S.stump, mat); stump.castShadow = stump.receiveShadow = true; stump.visible = false; film.three.add(stump); }
    const whole = film.byId.get(w.of); if (whole) whole.broken = w.t; return { w, S, tab, N, frames, base, nor, from, m, stump, g };
  });
  const A = V(), B = V(), Q = new THREE.Quaternion(), Q2 = new THREE.Quaternion(), M = new THREE.Matrix4();
  const at = (L, j, s) => { const x = clamp(s * RATE, 0, L.frames - 1.001), i = Math.floor(x), u = x - i, a = (i * L.N + j) * 7, b = a + L.N * 7, T = L.tab; A.fromArray(T, a).lerp(B.fromArray(T, b), u); Q.fromArray(T, a + 3).slerp(Q2.fromArray(T, b + 3), u); return A; };
  return {
    list, at,
    draw(t, eye) {
      const seen = film.actors.filter(a => a.fly).map(a => V(...a.track.pos(t)));
      for (const L of list) {
        const s = t - L.w.t, on = s >= -1e-6 && s < wreckLife(L.w); L.m.visible = on; if (L.stump) L.stump.visible = s >= -1e-6; if (!on) continue; const P = L.g.attributes.position.array, O = L.g.attributes.normal.array;
        for (let j = 0; j < L.N; j++) {
          const p = at(L, j, s), r = L.S.pieces[j].r; let k = smooth((p.distanceTo(eye) - r * .9 - .6) / 1.4); // 렌즈에 붙은 조각과, 두 사람을 가리는 작은 조각은 줄여서 감춘다. 떠 있는 돌은 뒤에서도 겹치지 않게 한다
          if (r < BIG) for (const h of seen) { const d = h.clone().sub(eye), l = d.length(); d.divideScalar(l); const e = p.clone().sub(eye), u = e.dot(d); if (u > 0 && (u < l + r || L.w.float)) k = Math.min(k, smooth((e.addScaledVector(d, -u).length() - (r + (L.w.float ? 1.3 * u / l : 1.1 * Math.min(1, u / l))) + .15) / .5)); }
          M.makeRotationFromQuaternion(Q); const e = M.elements, b = L.base, n = L.nor;
          for (let i = L.from[j]; i < L.from[j + 1]; i += 3) { const x = b[i] * k, y = b[i + 1] * k, z = b[i + 2] * k, X = n[i], Y = n[i + 1], Z = n[i + 2]; P[i] = e[0] * x + e[4] * y + e[8] * z + p.x; P[i + 1] = e[1] * x + e[5] * y + e[9] * z + p.y; P[i + 2] = e[2] * x + e[6] * y + e[10] * z + p.z; O[i] = e[0] * X + e[4] * Y + e[8] * Z; O[i + 1] = e[1] * X + e[5] * Y + e[9] * Z; O[i + 2] = e[2] * X + e[6] * Y + e[10] * Z; }
        }
        L.g.attributes.position.needsUpdate = L.g.attributes.normal.needsUpdate = true;
      }
    },
    /** 흔들림과 물기둥. 물기둥은 조각이 실제로 물에 닿는 때와 자리에 선다. */
    fx() {
      const out = []; for (const L of list) {
        if (L.w.shake) out.push({ id: `quake-${L.w.id}`, type: 'quake', t: L.w.t, at: L.w.at ?? L.w.float.at, shake: L.w.shake, life: .7 });
        if (!film.set.ground?.water || L.w.float) continue; const hit = [];
        for (let j = 0; j < L.N; j++) for (let i = 1; i < L.frames; i++) { const a = L.tab[((i - 1) * L.N + j) * 7 + 1], c = (i * L.N + j) * 7, y = film.ground.y + L.S.pieces[j].r * .35; if (a > y && L.tab[c + 1] <= y) { hit.push({ t: L.w.t + i / RATE, r: L.S.pieces[j].r, p: [L.tab[c], film.ground.y + .2, L.tab[c + 2]], v: (a - L.tab[c + 1]) * RATE }); break; } }
        const keep = []; for (const h of hit.sort((a, b) => b.r - a.r)) { if (keep.length >= (L.w.splash ?? 10)) break; if (h.r > .5 && keep.every(q => len(sub(q.p, h.p)) > 5 || Math.abs(q.t - h.t) > .4)) keep.push(h); }
        keep.forEach((h, i) => out.push({ id: `drop-${L.w.id}-${i}`, type: 'splash', t: h.t, at: h.p, size: clamp(3 + h.r * 2.6 + h.v * .12, 4, 46), life: clamp(1.2 + h.r * .18, 1.2, 2.8) }));
      } return out;
    },
  };
}
