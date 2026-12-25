// 운동선수. body가 "athlete"인 인물이다. 발은 디딘 자리에 붙어 있고, 팔은 공이나 짚을 곳을 따라간다. 앞은 +X, 오른쪽은 +Z.
// 배우의 값: keys(위치·방향), actions(jump, look, reach), joints(자세 키). 같은 시각은 언제나 같은 자세다.
import { THREE, clamp, curve, lerp, mix, rad, smooth, add, sub, len } from './math.js';
import * as simple from './simple.js';

const G = 9.81, R = 120;
// 팔 [앞뒤로 들기, 옆으로 벌리기, 팔꿈치 접기], 다리 [앞뒤로 들기, 옆으로 벌리기, 무릎 접기], 도. run은 달릴 때 팔을 얼마나 흔드는지.
const base = { lean: 4, side: 0, twist: 0, pitch: 0, roll: 0, crouch: .05, wide: .13, armL: [6, 10, 22], armR: [6, 10, 22], legL: [22, 5, 40], legR: [-8, 5, 30], head: [0, 0], run: 1 };
export const STANCES = {
  stand: {}, run: { lean: 12, crouch: .06 },
  handle: { lean: 24, crouch: .2, wide: .27, armL: [48, 26, 80], armR: [48, 26, 80], run: .25 },          // 낮은 드리블 자세
  guard: { lean: 20, crouch: .26, wide: .36, armL: [55, 62, 38], armR: [55, 62, 38], run: .08 },            // 수비 자세
  load: { lean: 26, crouch: .34, wide: .2, armL: [-35, 14, 30], armR: [-35, 14, 30], run: .2 },             // 뛰기 직전
  shoot: { lean: -3, crouch: .02, armL: [128, 16, 50], armR: [150, 2, 20], legL: [6, 5, 14], legR: [-2, 5, 18], run: 0 },
  follow: { lean: 2, crouch: .02, armL: [105, 24, 55], armR: [158, 0, 4], legL: [10, 6, 12], legR: [2, 6, 12], run: 0 },
  glide: { lean: 10, armL: [70, 40, 30], armR: [150, 12, 20], legL: [78, 6, 96], legR: [-28, 8, 42], run: 0 },   // 한 발을 접고 날기
  spread: { lean: 6, armL: [60, 70, 10], armR: [160, 14, 15], legL: [55, 32, 60], legR: [-48, 28, 62], run: 0 },
  tuck: { lean: 14, armL: [90, 30, 50], armR: [90, 30, 50], legL: [80, 14, 112], legR: [66, 14, 118], run: 0 },
  hang: { lean: -8, armL: [165, 14, 10], armR: [165, 14, 10], legL: [38, 12, 70], legR: [22, 12, 88], run: 0 },
  contest: { lean: -4, crouch: .04, armL: [120, 24, 10], armR: [168, 6, 4], legL: [-6, 9, 26], legR: [10, 9, 16], run: 0 },
  fall: { lean: -34, pitch: -34, crouch: .62, wide: .34, armL: [-58, 34, 12], armR: [-58, 34, 12], legL: [72, 20, 40], legR: [60, 20, 50], head: [0, 28], run: 0 },
  roar: { lean: -12, crouch: .1, wide: .28, armL: [28, 56, 96], armR: [28, 56, 96], head: [0, 16], run: 0 },
  point: { lean: 0, armL: [4, 12, 20], armR: [94, 6, 4], run: 0 },
  proud: { lean: -4, wide: .22, armL: [-14, 34, 92], armR: [-14, 34, 92], run: 0 },
  bent: { lean: 52, crouch: .2, wide: .24, armL: [38, 14, 14], armR: [38, 14, 14], head: [0, -10], run: 0 },
};
const FLAT = Object.entries(base).flatMap(([k, v]) => Array.isArray(v) ? v.map((_, i) => [k, i]) : [[k]]);

/** 자세 키 사이를 끊김 없이 잇는다. as는 STANCES의 이름이고, 같이 적은 값이 그것을 덮는다. */
function jointTrack(keys) {
  const K = (keys?.length ? keys : [{ t: 0 }]).map(k => ({ t: k.t, v: { ...base, ...STANCES[k.as ?? 'stand'], ...k } })), T = K.map(k => k.t);
  const F = FLAT.map(([k, i]) => [k, i, curve(T, K.map(q => i === undefined ? q.v[k] : q.v[k][i]))]);
  return t => { const o = {}; for (const [k, i, f] of F) i === undefined ? o[k] = f(t) : (o[k] ??= [])[i] = f(t); return o; };
}

/** 점프. hang이 있으면 내려오는 길에 그만큼 멈춘다(림에 매달리기). */
export function jumps(a) {
  const list = (a.actions ?? []).filter(x => x.do === 'jump').map(j => { const h = j.height ?? .5, T = Math.sqrt(8 * h / G), at = j.hangAt ?? .62; return { t: j.t, h, T, at, hang: j.hang ?? 0, end: j.t + T + (j.hang ?? 0) }; });
  const inAir = t => list.find(j => t > j.t && t < j.end);
  return { list, inAir, lift: t => { const j = inAir(t); if (!j) return 0; let u = (t - j.t) / j.T; if (j.hang && u > j.at) u = Math.max(j.at, u - j.hang / j.T); return 4 * j.h * u * (1 - u); } };
}

/** 두 발이 언제 어디를 디디는지 처음부터 끝까지 미리 정한다. */
function footsteps(a, dur, joints, jump) {
  const at = t => a.track.pos(clamp(t, 0, dur)), spot = (t, s, w) => { const p = at(t), y = rad(a.track.yaw(clamp(t, 0, dur))); return [p[0] - Math.sin(y) * s * w, 0, p[2] + Math.cos(y) * s * w]; };
  const speed = t => a.track.speed(clamp(t, 0, dur)), yaw = t => a.track.yaw(clamp(t, 0, dur));
  const foot = [-1, 1].map(s => ({ s, now: spot(0, s, joints(0).wide), yaw: yaw(0), swing: null, log: [], landed: -1 }));
  foot.forEach(f => f.log.push({ t0: -1, t1: 0, from: f.now, to: f.now, y0: f.yaw, y1: f.yaw }));
  let ph = 0, air = null, still = true;
  const go = (f, t, d) => {
    let t1 = t + d; const j = jump.list.find(j => j.t > t - .001 && j.t < t1); if (j) t1 = Math.max(t + .07, j.t); // 뛰기 전에 디딘다
    const v = speed(t1), cyc = cycle(v), stance = cyc * (1 - swingPart(v)), l = spot(t1, f.s, lerp(joints(t1).wide, .07, clamp(v / 5, 0, .85))), q = at(t1 + stance * lerp(.5, .4, clamp((v - 2) / 4, 0, 1))), p = at(t1), to = v > .3 ? [l[0] + q[0] - p[0], 0, l[2] + q[2] - p[2]] : l;
    f.swing = { t0: t, t1, from: f.now, to, y0: f.yaw, y1: yaw(t1), v: speed(t) }; f.log.push(f.swing);
  };
  for (let i = 0; i <= dur * R; i++) {
    const t = i / R, v = speed(t), j = jump.inAir(t);
    for (const f of foot) if (f.swing && t >= f.swing.t1) { f.now = f.swing.to; f.yaw = f.swing.y1; f.swing = null; f.landed = t; }
    if (j) { if (air !== j) { air = j; foot.forEach(f => { f.swing = null; f.now = spot(j.end, f.s, Math.max(.16, joints(j.end).wide)); const w = f.log.at(-1); f.yaw = yaw(j.end); f.log.push({ t0: j.t, t1: j.end, from: w.to, to: f.now, y0: w.y1, y1: f.yaw, air: true }); }); } continue; }
    if (air) { air = null; ph = 0; }
    const cyc = cycle(v), part = swingPart(v);
    if (v > .5) {
      if (still && !foot[0].swing && !foot[1].swing) { const d = foot.map(f => len(sub(spot(t + .3, f.s, .1), f.now))); ph = d[0] >= d[1] ? -1e-6 : .5 - 1e-6; } still = false; // 멈춰 있다 떠나면 더 뒤에 있는 발부터 바로 내디딘다
      const was = ph;
      ph += 1 / R / cyc;
      // 두 발은 반 박자씩 엇갈린다. 뒤에 남은 발을 급히 옮길 때는 박자도 그 발에 맞춘다. 그러지 않으면 두 발이 함께 뛰거나 한 발이 끌려온다.
      const far = Math.max(.62, v * cyc * (1 - part) * .72);
      foot.forEach((f, k) => {
        const o = k * .5, begins = Math.floor(ph + o) > Math.floor(was + o); if (f.swing) { f.due ||= begins; return; }
        const d = len(sub(spot(t, f.s, .1), f.now)), late = !begins && (d > far && !foot[1 - k].swing || d > Math.max(.92, far * 1.25)); // 다리가 닿지 않을 만큼 남으면 기다리지 않는다
        if (!begins && !late && !f.due) return;
        if (!begins) ph = Math.ceil(ph + o) - o; f.due = false; go(f, t, part * cyc);
      });
    } else if (still = true, !foot[0].swing && !foot[1].swing) {
      const e = foot.map(f => len(sub(spot(t + .1, f.s, joints(t).wide), f.now)) + Math.abs(yaw(t) - f.yaw) / 150), k = e[0] > e[1] ? 0 : 1; if (e[k] > .13 && t - foot[1 - k].landed > .03) { go(foot[k], t, .2); ph = k ? .5 : 0; }
    }
  }
  return foot.map(f => t => {
    let i = f.log.length - 1; while (i > 0 && f.log[i].t0 > t) i--; const s = f.log[i], u = clamp((t - s.t0) / (s.t1 - s.t0), 0, 1), on = u < 1 && s.t0 >= 0;
    if (s.air) return { air: on, pos: u < .5 ? s.from : s.to, yaw: lerp(s.y0, s.y1, u), up: 0, tip: 0, u };
    const v = s.v ?? 0, p = mix(s.from, s.to, u < .5 ? 2 * u * u * .92 + .04 * u : 1 - 2 * (1 - u) * (1 - u) * .96); // 발은 천천히 떨어져 빠르게 지나간다
    return { pos: p, yaw: lerp(s.y0, s.y1, smooth(u)), up: on ? Math.sin(Math.PI * Math.pow(u, .72)) * lerp(.04 + .028 * v, .05 + .055 * Math.min(v, 7), smooth((v - 1.5) / 2.5)) : 0, tip: on ? -Math.sin(Math.PI * Math.min(1, u * 1.35)) * Math.min(1, v / 4) * 62 + (u > .75 ? (u - .75) * 60 * Math.min(1, v / 4) : 0) : 0, u: on ? u : 0, step: on };
  });
}
const cycle = v => clamp(1.02 - .075 * v, .5, .9), swingPart = v => clamp(.4 + .05 * v, .4, .72);

const toonMap = (() => { let m; return () => m ??= Object.assign(new THREE.DataTexture(new Uint8Array([120, 120, 120, 255, 205, 205, 205, 255, 255, 255, 255, 255]), 3, 1), { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, needsUpdate: true }); })();
const mats = new Map(), toon = c => mats.get(c) ?? mats.set(c, new THREE.MeshToonMaterial({ color: c, gradientMap: toonMap() })).get(c);
const ink = new THREE.MeshBasicMaterial({ color: '#15121c', side: THREE.BackSide });
ink.onBeforeCompile = s => { s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', 'vec3 transformed = position + normalize(normal) * .011;'); };
function part(geo, mat, line = true) { const m = new THREE.Mesh(geo, mat); m.castShadow = m.receiveShadow = true; if (line) { const o = new THREE.Mesh(geo, ink); o.raycast = () => {}; m.add(o); } return m; }
function taper(r0, r1, l) { // y=0이 뿌리(r0), y=l이 끝(r1)
  const pts = []; for (let i = 0; i <= 5; i++) { const a = Math.PI / 2 * i / 5; pts.push(new THREE.Vector2(Math.max(1e-4, r0 * Math.sin(a)), -r0 * Math.cos(a))); }
  for (let i = 0; i <= 5; i++) { const a = Math.PI / 2 * i / 5; pts.push(new THREE.Vector2(Math.max(1e-4, r1 * Math.cos(a)), l + r1 * Math.sin(a))); }
  return new THREE.LatheGeometry(pts, 18);
}
const lathe = pts => new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(...p)), 28);
function plate(text, sub, color, bg) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256; const g = c.getContext('2d'); g.clearRect(0, 0, 256, 256); g.textAlign = 'center'; g.fillStyle = color;
  g.font = '900 150px Arial, sans-serif'; g.fillText(text, 128, 226); g.font = '800 36px Arial, sans-serif'; g.fillText(sub ?? '', 128, 74, 230);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return new THREE.MeshBasicMaterial({ map: t, transparent: true, polygonOffset: true, polygonOffsetFactor: -2 });
}
const UP = new THREE.Vector3(0, 1, 0), tmp = new THREE.Vector3();
const place = (m, a, b) => { m.position.copy(a); m.quaternion.setFromUnitVectors(UP, tmp.copy(b).sub(a).normalize()); };

/** 두 마디 팔다리. 끝이 to에 오게 접고 관절은 pole 쪽으로 내민다. 닿지 않으면 편 채로 향한다. */
function bend(from, to, l1, l2, pole) {
  const d = to.clone().sub(from), L = clamp(d.length(), Math.abs(l1 - l2) + .02, (l1 + l2) * .998); d.normalize();
  const x = (l1 * l1 - l2 * l2 + L * L) / (2 * L), h = Math.sqrt(Math.max(0, l1 * l1 - x * x)), n = pole.clone().addScaledVector(d, -pole.dot(d)).normalize();
  return [from.clone().addScaledVector(d, x).addScaledVector(n, h), from.clone().addScaledVector(d, L)];
}

export function buildAthlete(asset, tint, figures) {
  const H = asset.height ?? 1.9, k = H / 1.9, b = asset.build ?? 1, g = new THREE.Group(), U = asset.uniform ?? {}, skin = toon(asset.skin ?? '#c98f68'), shirt = toon(tint), trim = toon(U.trim ?? '#ffffff'), short = toon(U.shorts ?? tint), shoeM = toon(U.shoes ?? '#f4f1ea'), sole = toon(U.trim ?? '#222222'), hairM = toon(asset.hair?.color ?? '#231f26'), sock = toon(U.socks ?? '#f4f1ea');
  const thighL = .475 * k, shinL = .47 * k, ank = .085 * k, armL = .315 * k, foreL = .285 * k, torso = .5 * k, hipW = .095 * k * b, shW = .205 * k * b;
  const add1 = (m, to = g) => { to.add(m); return m; };
  // 몸통: 엉덩이에서 어깨까지. 방향은 매 순간 계산한 틀(chest)로 준다
  const pelvis = add1(new THREE.Group()), chest = add1(new THREE.Group());
  const head = add1(new THREE.Group()), hr = .108 * k; let neck, L, tail = null;
  if (figures !== 'detailed') { // 단순한 몸: 마디의 끝이 다음 마디의 뿌리와 같은 굵기라 관절이 매끈하게 이어진다
    const m = simple.plain(tint), none = () => add1(new THREE.Group()), w = .5 + b * .5;
    add1(simple.hips(.135 * k * w, .2 * k, m), pelvis); add1(simple.trunk(.5 * k, .15 * k * w, m), chest); add1(simple.skull(hr * 1.04, m), head).position.y = hr * 1.1; neck = add1(simple.segment(.05 * k, .046 * k, .09 * k, m));
    L = [-1, 1].map(s => ({ s, thigh: add1(simple.segment(.088 * k * w, .06 * k * w, thighL, m, .006 * k)), shin: add1(simple.segment(.06 * k * w, .04 * k * w, shinL, m, .012 * k)), foot: add1(new THREE.Group()), arm: add1(simple.segment(.056 * k * w, .042 * k * w, armL, m)), fore: add1(simple.segment(.042 * k * w, .032 * k * w, foreL, m, .004 * k)), hand: add1(new THREE.Group()), leg: none(), hem: none(), sock: none(), wrist: none() }));
    for (const j of L) { add1(simple.foot(.27 * k, ank, .1 * k * w, m), j.foot); add1(simple.segment(.032 * k * w, .03 * k * w, .1 * k, m, .006 * k), j.hand); }
  } else {
    add1(part(lathe([[.001, -.13 * k], [.12 * k * b, -.11 * k], [.155 * k * b, -.02 * k], [.14 * k * b, .1 * k], [.001, .12 * k]]), short), pelvis).scale.z = 1.18;
    const body = add1(part(lathe([[.001, -.05 * k], [.138 * k * b, -.04 * k], [.128 * k * b, .1 * k], [.15 * k * b, .28 * k], [.158 * k * b, .39 * k], [.12 * k * b, .485 * k], [.065 * k, .53 * k], [.001, .54 * k]]), shirt), chest); body.scale.z = 1.32;
    const collar = add1(part(new THREE.TorusGeometry(.078 * k, .013 * k, 8, 24).rotateX(Math.PI / 2), trim, false), chest); collar.position.y = .515 * k;
    for (const s of [-1, 1]) { const st = add1(part(new THREE.BoxGeometry(.05 * k, .4 * k, .02 * k), trim, false), chest); st.position.set(0, .16 * k, s * .186 * k * b); st.rotation.x = s * .06; const hole = add1(part(new THREE.TorusGeometry(.075 * k, .012 * k, 8, 20), trim, false), chest); hole.position.set(0, .41 * k, s * .19 * k * b); hole.rotation.x = -s * .35; }
    if (asset.number !== undefined) for (const s of [1, -1]) {
      const w = 1.5, p = new THREE.Mesh(new THREE.CylinderGeometry(.166 * k * b, .148 * k * b, .3 * k, 20, 1, true, Math.PI / 2 - w / 2, w), plate(String(asset.number), s > 0 ? asset.team : asset.back, U.number ?? '#ffffff')); p.position.y = .26 * k; p.scale.z = 1.32; const q = new THREE.Group(); q.add(p); if (s < 0) q.rotation.y = Math.PI; add1(q, chest);
    }
    neck = add1(part(taper(.055 * k, .052 * k, .09 * k), skin));
    const skull = add1(part(new THREE.SphereGeometry(hr, 28, 20), skin), head); skull.scale.set(1.02, 1.2, .9); skull.position.y = hr * 1.05;
    const jaw = add1(part(new THREE.SphereGeometry(hr * .66, 20, 14), skin, false), head); jaw.scale.set(1, .85, .92); jaw.position.set(hr * .28, hr * .34, 0);
    const nose = add1(part(new THREE.ConeGeometry(hr * .12, hr * .34, 8), skin, false), head); nose.position.set(hr * 1.02, hr * .92, 0); nose.rotation.z = -.5;
    for (const s of [-1, 1]) {
      const e = add1(part(new THREE.SphereGeometry(hr * .17, 12, 8), toon('#ffffff'), false), head); e.scale.set(.5, .62, 1.2); e.position.set(hr * .9, hr * 1.16, s * hr * .36); e.rotation.y = -s * .35;
      const i = add1(part(new THREE.SphereGeometry(hr * .1, 10, 8), toon(asset.eyes ?? '#2a1c18'), false), head); i.scale.set(.5, 1, .9); i.position.set(hr * .975, hr * 1.16, s * hr * .33);
      const w = add1(part(new THREE.BoxGeometry(hr * .1, hr * .09, hr * .42), hairM, false), head); w.position.set(hr * .95, hr * 1.38, s * hr * .37); w.rotation.set(s * .22, -s * .35, 0);
      const ear = add1(part(new THREE.SphereGeometry(hr * .2, 10, 8), skin, false), head); ear.scale.set(.7, 1.1, .4); ear.position.set(-.02 * k, hr * 1.02, s * hr * .92);
    }
    // 머리 모양
    const style = asset.hair?.style ?? 'short', cap = (y, sc, from = 0, to = 1.25) => { const m = add1(part(new THREE.SphereGeometry(hr * 1.09, 28, 14, 0, Math.PI * 2, from, to), hairM), head); m.position.y = y; m.scale.set(...sc); m.rotation.z = .3; return m; };
    if (style !== 'bald') cap(hr * 1.1, [1.04, 1.2, .98]);
    if (style === 'bun' || style === 'tail') { const kn = add1(part(new THREE.SphereGeometry(hr * .36, 14, 10), hairM), head); kn.position.set(-hr * .92, hr * 1.75, 0); if (style === 'tail') tail = [.17, .15, .12].map((l, i) => add1(part(taper(hr * [.34, .3, .2][i], hr * [.3, .2, .04][i], l * k), hairM))); }
    if (style === 'locs') for (let i = 0; i < 16; i++) { const a = i * 2.399, q = Math.sqrt(i / 16), m = add1(part(taper(hr * .15, hr * .1, hr * .75), hairM), head); m.position.set(-hr * .25 + Math.cos(a) * hr * .85 * q, hr * 1.95 - q * q * hr * .35, Math.sin(a) * hr * .85 * q); m.rotation.set(Math.sin(a) * q * 1.5, 0, -Math.cos(a) * q * 1.5 + .35); }
    if (style === 'flat') { const m = add1(part(new THREE.CylinderGeometry(hr * .98, hr * .92, hr * .75, 24), hairM), head); m.position.set(-hr * .06, hr * 2.05, 0); m.scale.z = .92; }
    if (style === 'mohawk') for (let i = 0; i < 7; i++) { const a = -.6 + i * .42, m = add1(part(new THREE.ConeGeometry(hr * .26, hr * .85, 8), hairM), head); m.position.set(Math.cos(a + Math.PI / 2 - .7) * -hr * -1.05, hr * 1.1 + Math.sin(a + Math.PI / 2 - .7) * hr * 1.35, 0); m.rotation.z = a - .7; m.scale.z = .6; }
    if (asset.band) { const m = add1(part(new THREE.CylinderGeometry(hr * 1.12, hr * 1.13, hr * .3, 28, 1, true), toon(asset.band), false), head); m.material.side = THREE.DoubleSide; m.position.y = hr * 1.55; m.scale.z = .92; m.rotation.z = .12; }
    if (asset.beard) { const m = add1(part(new THREE.SphereGeometry(hr * .72, 18, 12, 0, Math.PI * 2, Math.PI * .5, Math.PI * .5), hairM, false), head); m.position.set(hr * .27, hr * .5, 0); m.scale.set(1.02, 1, .98); }

    L = [-1, 1].map(s => ({ s,
      thigh: add1(part(taper(.085 * k * b, .058 * k * b, thighL), skin)), leg: add1(part(lathe([[.105 * k * b, -.02 * k], [.118 * k * b, .1 * k], [.125 * k * b, .3 * k], [.118 * k * b, .3 * k]]), short)), hem: add1(part(new THREE.CylinderGeometry(.127 * k * b, .127 * k * b, .025 * k, 24, 1, true), trim, false)),
      shin: add1(part(taper(.056 * k * b, .036 * k * b, shinL), skin)), sock: add1(part(taper(.043 * k * b, .042 * k * b, .13 * k), sock, false)), foot: add1(new THREE.Group()),
      arm: add1(part(taper(.054 * k * b, .043 * k * b, armL), skin)), fore: add1(part(taper(.042 * k * b, .029 * k * b, foreL), asset.sleeve === (s > 0 ? 'r' : 'l') ? toon(U.trim) : skin)), wrist: add1(part(new THREE.CylinderGeometry(.036 * k * b, .036 * k * b, .045 * k, 16), toon(asset.wrist ?? U.trim ?? '#ffffff'), false)), hand: add1(new THREE.Group()),
    }));
    for (const j of L) {
      const up = add1(part(new THREE.CapsuleGeometry(.048 * k, .17 * k, 6, 14).rotateZ(Math.PI / 2), shoeM), j.foot); up.position.set(.055 * k, -.035 * k, 0); up.scale.set(1, .92, 1.05);
      const an = add1(part(new THREE.CylinderGeometry(.046 * k, .054 * k, .1 * k, 16), shoeM), j.foot); an.position.set(-.012 * k, .015 * k, 0);
      const so = add1(part(new THREE.BoxGeometry(.285 * k, .024 * k, .098 * k), sole, false), j.foot); so.position.set(.055 * k, -.074 * k, 0);
      const pl = add1(part(new THREE.SphereGeometry(.047 * k, 14, 10), skin), j.hand); pl.position.y = .04 * k; pl.scale.set(.55, 1.1, .95);
      for (let i = 0; i < 4; i++) { const f = add1(part(taper(.0125 * k, .01 * k, .072 * k), skin, false), j.hand); f.position.set(0, .078 * k, (i - 1.5) * .024 * k); f.rotation.x = (i - 1.5) * .13; f.rotation.z = -.12; }
      const th = add1(part(taper(.014 * k, .011 * k, .055 * k), skin, false), j.hand); th.position.set(.01 * k, .035 * k, -j.s * .04 * k); th.rotation.x = -j.s * .9;
    }
  }
  const rig = { group: g, height: H, athlete: true, arms: L.flatMap(j => [j.arm, j.fore, j.hand, j.wrist]), pose() {} };

  /** 장면이 만들어질 때 한 번. 점프, 자세, 발자국을 미리 계산한다. */
  rig.plan = (a, dur) => { a.air = jumps(a); a.joint = jointTrack(a.joints); a.feet = footsteps(a, dur, a.joint, a.air); a.reaches = (a.actions ?? []).filter(x => x.do === 'reach'); };
  /** look은 [좌우, 위아래] 라디안, hands는 [왼손, 오른손]마다 { pos: 배우 기준 좌표, w, n: 손바닥이 볼 방향 } */
  rig.play = (a, t, { look, hands }) => {
    const S = typeof a.scale === 'number' ? a.scale : 1, J = a.joint(t), p = a.track.pos(t), yaw = rad(a.track.yaw(t)), lift = a.air.lift(t), j = a.air.inAir(t), v = a.track.speed(t), run = smooth((v - 1.5) / 3.5) * (j ? 0 : 1);
    const c = Math.cos(yaw), s = Math.sin(yaw), local = w => { const x = (w[0] - p[0]) / S, z = (w[2] - p[2]) / S; return new THREE.Vector3(x * c + z * s, (w[1] - p[1]) / S, -x * s + z * c); };
    const F = a.feet.map(f => f(t)), air = j ? smooth(Math.min(t - j.t, j.end - t) / .13) : 0;
    // 두 발 앞뒤 차이에서 달리는 흔들림을 얻는다
    const at = F.map(f => local([f.pos[0], p[1], f.pos[2]])), fore = j ? 0 : clamp((at[1].x - at[0].x) / .9, -1, 1);
    const full = thighL + shinL + ank, bob = run * .035 * (F[0].step && F[1].step ? 1 : -.4), squat = j ? 0 : J.crouch;
    let hip = full * (1 - squat) - .012 + lift / S + bob * k;
    if (!j) for (let i = 0; i < 2; i++) if (!F[i].step) { const d = Math.hypot(at[i].x, at[i].z - (i ? 1 : -1) * hipW); if (d < (thighL + shinL) * .96) hip = Math.min(hip, ank + Math.sqrt(((thighL + shinL) * .995) ** 2 - d * d) + .02 * k); }
    // 뛰어오르고 내려앉을 때 무릎을 쓴다
    for (const q of a.air.list) { const b0 = q.t - t, b1 = t - q.end; if (b0 > 0 && b0 < .22) hip -= .16 * k * Math.sin(Math.PI * (1 - b0 / .22) * .75 + .1) * clamp(q.h, .4, 1); if (b1 >= 0 && b1 < .42) hip -= .26 * k * Math.sin(Math.PI * Math.pow(b1 / .42, .6)) * clamp(q.h, .3, 1); }
    const lean = J.lean + run * 7 * (J.run > .5 ? 1 : .5), tw = J.twist + (j ? 0 : fore * -16 * J.run);
    const Q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rad(J.roll), 0, -rad(J.pitch), 'ZXY')), P = new THREE.Vector3(0, hip, 0);
    if (J.pitch || J.roll) P.add(new THREE.Vector3(0, -.12 * k, 0).applyQuaternion(Q)).y += .12 * k;
    pelvis.position.copy(P); pelvis.quaternion.copy(Q).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(rad(J.side * .4), -rad(tw * .35 - fore * 8 * run), -rad(lean * .45), 'YXZ')));
    const C = Q.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(rad(J.side), -rad(tw), -rad(lean + Math.sin(t * 2.1 + a.seed) * .7), 'YXZ')));
    chest.position.copy(P).add(new THREE.Vector3(0, .05 * k, 0).applyQuaternion(pelvis.quaternion)); chest.quaternion.copy(C);
    const on = (x, y, z) => new THREE.Vector3(x, y, z).applyQuaternion(C).add(chest.position), top = on(0, torso - .01 * k, 0);
    place(neck, top, on(.012 * k, torso + .08 * k, 0));
    head.position.copy(on(.014 * k, torso + .065 * k, 0));
    const face = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -(look?.[0] ?? 0) - rad(J.head[0]), (look?.[1] ?? 0) + rad(J.head[1]), 'YZX')); head.quaternion.copy(C.clone().slerp(new THREE.Quaternion(), .72)).multiply(face);
    if (tail) { const dir = new THREE.Vector3(-.75 - Math.min(1.4, v * .28), -1 + Math.min(.9, v * .16) - (j ? (lift - a.air.lift(t - .06)) * 9 : 0), Math.sin(t * 9) * .1 * Math.min(1, v)).normalize(); let q = new THREE.Vector3(-hr * 1.15, hr * 1.75, 0).applyQuaternion(head.quaternion).add(head.position); tail.forEach((m, i) => { const l = [.17, .15, .12][i] * k, e = q.clone().addScaledVector(dir.clone().add(new THREE.Vector3(0, -i * .16, Math.sin(t * 9 - i) * .12)).normalize(), l); place(m, q, e); q = e; }); }

    L.forEach((m, i) => {
      // 다리
      const h0 = new THREE.Vector3(0, -.03 * k, m.s * hipW).applyQuaternion(pelvis.quaternion).add(P), f = F[i], leg = i ? J.legR : J.legL;
      let foot = at[i].clone(); foot.y = ank + f.up; if (f.up) foot.y = ank + f.up * (1 + .4 * (1 - f.u));
      let tip = rad(f.tip), turn = -(rad(f.yaw) - yaw), knee = new THREE.Vector3(1, .1, m.s * (.12 + J.wide * .9 * (1 - run)));
      if (j) { // 공중에서는 자세 값대로
        const A = rad(leg[0] - J.pitch * 0), B = rad(leg[1]) * m.s, d1 = new THREE.Vector3(Math.sin(A), -Math.cos(A) * Math.cos(B), Math.sin(B)).normalize().applyQuaternion(Q), kn = h0.clone().addScaledVector(d1, thighL), A2 = A - rad(leg[2]), d2 = new THREE.Vector3(Math.sin(A2), -Math.cos(A2), Math.sin(B) * .4).normalize().applyQuaternion(Q), fly = kn.clone().addScaledVector(d2, shinL);
        foot = at[i].clone().setY(ank).lerp(fly, air); tip = lerp(0, A2 * .8 - .45, air); turn *= 1 - air; knee = kn.clone().sub(h0).addScaledVector(d2, -.4).normalize().lerp(new THREE.Vector3(1, .1, m.s * .2), 1 - air); if (foot.y < ank - lift) foot.y = ank;
      }
      const reach = thighL + shinL, gap = foot.clone().sub(h0); if (gap.length() > reach) { const up = Math.min(.16, gap.length() - reach); foot.y += up; tip -= up * 3.2; } // 닿지 않으면 뒤꿈치가 들린다
      const [K, E] = bend(h0, foot, thighL, shinL, knee);
      place(m.thigh, h0, K); place(m.shin, K, E); place(m.leg, h0, K); m.hem.quaternion.copy(m.leg.quaternion); m.hem.position.copy(h0).lerp(K, .3 * k / thighL * .97);
      place(m.sock, E.clone().lerp(K, .3), E); m.foot.position.copy(E); m.foot.quaternion.setFromEuler(new THREE.Euler(0, turn, tip, 'YZX'));
      // 팔
      const sh = on(0, torso - .075 * k, m.s * shW), q = i ? J.armR : J.armL, swing = -m.s * fore * run * 46 * J.run, A = rad(q[0] + swing), B = rad(q[1]) * m.s, fold = rad(lerp(q[2], Math.max(q[2], 88), run * J.run));
      const d1 = new THREE.Vector3(Math.sin(A) * Math.cos(B), -Math.cos(A) * Math.cos(B), Math.sin(B)).applyQuaternion(C), el = sh.clone().addScaledVector(d1, armL), A2 = A + fold, d2 = new THREE.Vector3(Math.sin(A2) * Math.cos(B * .5), -Math.cos(A2) * Math.cos(B * .5), Math.sin(B * .5) * (fold > 1 ? .2 : 1)).normalize().applyQuaternion(C), wr = el.clone().addScaledVector(d2, foreL);
      const hd = hands?.[i]; let E2 = wr, K2 = el, palm = d2;
      if (hd?.w > .001) {
        const to = local(hd.pos), n = hd.n ? new THREE.Vector3(hd.n[0] * c + hd.n[2] * s, hd.n[1], -hd.n[0] * s + hd.n[2] * c) : null, back = n ? to.clone().addScaledVector(n, -.035 * k) : to, away = back.clone().sub(sh).normalize(), goal = back.clone().addScaledVector(away, -.055 * k);
        const mid = wr.clone().lerp(goal, hd.w), pole = new THREE.Vector3(-.45, -.55, m.s * .75).applyQuaternion(C).lerp(el.clone().sub(sh.clone().lerp(wr, .5)).normalize(), 1 - hd.w); [K2, E2] = bend(sh, mid, armL, foreL, pole);
        palm = d2.clone().lerp(to.clone().sub(E2).normalize(), hd.w).normalize();
      }
      place(m.arm, sh, K2); place(m.fore, K2, E2); m.wrist.position.copy(E2).lerp(K2, .12); m.wrist.quaternion.copy(m.fore.quaternion);
      place(m.hand, E2, E2.clone().add(palm));
    });
  };
  return rig;
}
