// 장면 문서(JSON) + 보관함 → 재생할 수 있는 film. 같은 시각 t는 언제나 같은 그림이다.
import { THREE, add, along, clamp, curve, deg, len, lerp, mix, rad, smooth, sub } from './math.js';
import { buildParts, buildWheels, material } from './props.js';
import { buildPerson, poseAt } from './people.js';
import { bodyTrack, keyTrack } from './tracks.js';
import { buildModel, loadModels } from './model.js';
import { load, withMotions } from './motion.js';
import { bake, fingerprint } from './physics.js';
import { solve, apply } from './camera.js';
import { buildCourse, flyTrack } from './flight.js';
import { buildFx, buildRush, plainFx, skyDome, SUN, waterMaterial } from './sky.js';
import { buildWrecks } from './wreck.js';
import { buildWarp, jolts, settle, sparks } from './duel.js';
import { buildBall, drawBall, planBall } from './ball.js';

const G = 9.81, UP = new THREE.Vector3(0, 1, 0);
const MISSING = { kind: 'prop', parts: [{ pos: [0, .5, 0], size: [1, 1, 1], color: '#ff2bd6' }] };
export const LIGHTS = {
  day: { sky: '#dfe4ea', sun: [52, 40], power: 1.9, ambient: 2.0, under: '#8a8a8a' },
  overcast: { sky: '#cdd2d6', sun: [70, 20], power: .7, ambient: 2.7, under: '#8d8f92' },
  dusk: { sky: '#d9a67c', sun: [12, 65], power: 2.4, ambient: 1.1, under: '#5b5468' },
  night: { sky: '#141b2b', sun: [48, -40], power: .7, ambient: .55, under: '#171a26' },
  indoor: { sky: '#cfcac2', sun: [62, 30], power: 1.2, ambient: 2.0, under: '#99948c' },
};

/** 자산의 대략적인 크기 [길이, 높이, 폭]. */
export function extent(def) {
  if (def.kind === 'person') return [.5, def.height ?? 1.75, .5];
  const lo = [0, 0, 0], hi = [0, 0, 0];
  for (const p of def.parts ?? []) {
    if (p.shape === 'light') continue;
    const o = p.pos ?? [0, 0, 0], s = p.size ?? [1, 1, 1];
    for (let i = 0; i < 3; i++) {
      const c = p.points && i < 2 ? p.points.map(q => q[i]) : [-s[i] / 2, s[i] / 2];
      lo[i] = Math.min(lo[i], o[i] + Math.min(...c)); hi[i] = Math.max(hi[i], o[i] + Math.max(...c));
    }
  }
  return hi.map((v, i) => Math.round((v - lo[i]) * 100) / 100);
}

/** 세트 + 씬별 변경 값 + 씬 배우를 하나의 목록으로 편다. */
export function cast(scene, lib) {
  const set = lib.sets[scene.set] ?? { items: [] }, out = [];
  const push = (raw, origin) => {
    const def = raw.parts ? { kind: 'prop', ...raw } : lib.assets[raw.asset] ?? MISSING, base = { ...raw, def, origin, item: raw.id };
    const n = raw.repeat?.count ?? 1, step = raw.repeat?.step ?? [0, 0, 0];
    for (let i = 0; i < n; i++) {
      let a = i ? { ...base, id: `${raw.id}#${i + 1}`, pos: add(raw.pos ?? [0, 0, 0], step.map(s => s * i)), ...(raw.keys ? { keys: raw.keys.map(k => k.pos ? { ...k, pos: add(k.pos, step.map(s => s * i)) } : k) } : {}) } : base; // 움직이는 묶음도 간격을 지킨다
      if (n > 1 && scene.overrides?.[a.id] && i) a = { ...a, ...scene.overrides[a.id] };
      if (!a.hide) out.push(a);
    }
  };
  for (const it of set.items ?? []) push({ ...it, ...(scene.overrides?.[it.id] ?? {}) }, 'set');
  for (const a of scene.actors ?? []) push(a, 'scene');
  // 밀거나 폭발에 휘말리는 물체는 그 순간부터 물리로 넘긴다.
  for (const e of scene.events ?? []) {
    const hit = a => { if (!a.physics || (a.physics.auto && e.t < a.physics.from)) a.physics = { from: e.t, auto: true }; };
    if (e.type === 'push') out.filter(a => a.id === e.target).forEach(hit);
    else {
      const at = Array.isArray(e.at) ? e.at : out.find(a => a.id === e.at)?.pos ?? [0, 0, 0];
      for (const a of out) if ((a.def.movable && !(a.keys?.length > 1) && len(sub(a.pos ?? [0, 0, 0], at)) <= (e.radius ?? 5)) || e.affects?.includes(a.id)) hit(a);
    }
  }
  return { set, actors: out };
}

export async function compile(scene, lib, { fps = 24, width = 1280, height = 720, baked = null, onBake = null, figures, effects: glow } = {}) {
  const { set, actors } = cast(scene, lib), shots = (scene.shots ?? []).map((s, i, a) => ({ ...s, index: i, start: i ? a[i - 1].end : 0 }));
  const duration = shots.at(-1)?.end ?? scene.duration ?? 5;
  const f = { scene, set, fps, width, height, shots, duration, frames: Math.max(1, Math.round(duration * fps)), events: scene.events ?? [], gravity: scene.gravity, wrecks: scene.wrecks ?? [],
    ground: { y: set.ground?.y === undefined ? 0 : set.ground.y, color: set.ground?.color ?? '#8f8f8f' }, actors, byId: new Map(actors.map(a => [a.id, a])) };

  await loadModels(actors.map(a => a.def));
  await load(actors.flatMap(a => (a.motions ?? []).map(m => m.use)), lib.motions);
  f.motions = lib.motions; f.hits = (scene.hits ?? []).map(h => ({ ...h })).sort((x, y) => x.t - y.t); f.warp = buildWarp(f.hits);
  f.course = scene.course?.length ? buildCourse(scene.course, duration) : null;
  for (const a of actors) { a.track = a.fly?.length ? flyTrack(a, f.course, duration) : keyTrack(a, duration); if (a.def.kind === 'person' && !['athlete', 'flyer'].includes(a.def.body)) withMotions(a, lib.motions, duration); a.rides = a.keys?.some(k => k.ride); }

  // 물리: 저장된 계산 결과의 지문이 같으면 그대로 쓰고, 아니면 한 번 계산한다.
  // impactPaths면 접점과 멈춤까지 맞춘 실제 자리를 알아야 하므로 자리를 맞춘 뒤에 계산한다.
  f.physical = actors.some(a => a.physics) || f.wrecks.length > 0; f.fingerprint = null; f.baked = null; f.impactPaths = !!scene.impactPaths && f.wrecks.length > 0;
  const physics = async () => {
    if (!f.physical) return; f.fingerprint = fingerprint(f);
    if (baked?.fingerprint === f.fingerprint) f.baked = baked;
    else { const t0 = performance.now(); f.baked = { fingerprint: f.fingerprint, tracks: await bake(f) }; f.bakeMs = performance.now() - t0; onBake?.(f.baked); }
    for (const a of actors) if (f.baked.tracks[a.id]) a.body = bodyTrack(f.baked.tracks[a.id]);
  };
  if (!f.impactPaths) await physics();

  /** 배우의 위치와 방향. 물리로 넘어간 물체는 굳힌 표에서 읽는다. */
  f.at = (a, t) => {
    if (a.body && t >= (a.physics.from ?? 0) - 1e-6) return { ...a.body(t), yaw: null, physical: true };
    const yaw = a.track.yaw(t), r = { pos: a.track.pos(t), yaw, quat: new THREE.Quaternion().setFromAxisAngle(UP, -rad(yaw)) };
    if (!a.rides) return r;
    const K = a.track.keys; let i = -1; while (i + 1 < K.length && K[i + 1].t <= t) i++;
    const seat = (k, tt) => { const v = f.byId.get(k.ride); if (!v || v === a) return null; const p = f.at(v, tt), s = v.def.seats?.[k.seat] ?? Object.values(v.def.seats ?? {})[0] ?? [0, .5, 0], S = Array.isArray(v.scale) ? v.scale[1] : v.scale ?? 1; return { pos: new THREE.Vector3(...s).multiplyScalar(S).applyQuaternion(p.quat).add(new THREE.Vector3(...p.pos)).toArray(), quat: p.quat }; };
    const k = K[i]; if (!k?.ride) return r;
    const s = seat(k, t); if (!s) return r;
    const nxt = K[i + 1], same = i > 0 && K[i - 1].ride === k.ride && K[i - 1].seat === k.seat; let w = (i === 0 && k.t <= 0) || same ? 1 : smooth((t - k.t) / .7), from = k.pos;
    if (nxt && !nxt.ride && t > nxt.t - .7) { w = Math.min(w, 1 - smooth((t - nxt.t + .7) / .7)); from = nxt.pos; }
    return { pos: mix(from, s.pos, w), quat: r.quat.clone().slerp(s.quat, w), yaw, riding: w };
  };
  const chest = a => (a.def.kind === 'person' ? (a.def.height ?? 1.75) * .78 : extent(a.def)[1] * .5) * (typeof a.scale === 'number' ? a.scale : 1);
  const point = (id, t) => {
    if (id === 'course' && f.course) return f.course.at(t).pos;
    if (Array.isArray(id)) return typeof id[0] === 'number' ? id : id.map(x => point(x, t)).reduce(add).map(v => v / id.length);
    const a = f.byId.get(id); if (!a) return [0, 1.2, 0];
    const p = [0, 0, 0], r = clamp(Math.min(t, duration - t) / .2, 0, 1), N = [-.2, -.1, 0, .1, .2].map(d => d * r * (a.fly ? .1 : 1)); // 카메라가 걸음 진동을 따라가지 않게 앞뒤 0.2초를 평균낸다. 씬의 처음과 끝에서는 앞뒤 폭을 함께 줄인다
    for (const d of N) { const q = f.at(a, clamp(t + d, a.fly ? a.track.since(t) : 0, a.fly && scene.impactPaths ? Math.max(t, a.track.until(t)) : duration)); const c = a.play || a.fly ? [0, 0, 0] : q.physical ? new THREE.Vector3(0, chest(a), 0).applyQuaternion(q.quat).toArray() : [0, chest(a), 0]; for (let i = 0; i < 3; i++) p[i] += (q.pos[i] + c[i] + (i === 1 && a.air ? a.air.lift(clamp(t + d, 0, duration)) : 0)) / N.length; }
    if (a.def.kind === 'person' && f.at(a, t).riding) p[1] -= chest(a) * .45 * f.at(a, t).riding;
    return p;
  };
  f.target = (id, t) => point(id ?? [0, 1.2, 0], t);
  f.heading = (id, t) => { const a = f.byId.get(Array.isArray(id) ? id.find(x => typeof x === 'string') : id); return a ? [-.15, 0, .15].reduce((s, d) => s + a.track.yaw(clamp(t + d, a.fly ? a.track.since(t) : 0, duration)), 0) / 3 : 0; };
  f.shotAt = t => { const i = shots.findIndex(s => t < s.end - 1e-6); return i < 0 ? shots.length - 1 : i; };

  // ── 화면
  const plain = glow === 'off'; f.thinTrail = plain && !!scene.thinTrail; // 효과를 끈 판에서만 켜지는 것들
  const S = f.three = new THREE.Scene(), L = { ...LIGHTS[scene.light?.preset ?? set.light?.preset ?? 'day'], ...set.light, ...scene.light };
  S.background = new THREE.Color(L.sky); S.fog = new THREE.Fog(L.sky, L.fog?.[0] ?? 45, L.fog?.[1] ?? 320);
  S.add(new THREE.HemisphereLight('#ffffff', L.under, L.ambient));
  const sun = new THREE.DirectionalLight(L.sunColor ?? '#ffffff', L.power); S.add(sun, sun.target); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -.0005; sun.shadow.normalBias = .04; sun.shadow.radius = 2.5;
  const sunDir = new THREE.Vector3(Math.cos(rad(L.sun[0])) * Math.cos(rad(L.sun[1])), Math.sin(rad(L.sun[0])), Math.cos(rad(L.sun[0])) * Math.sin(rad(L.sun[1])));
  if (L.zenith) S.add(skyDome(L, sunDir)); // 노을처럼 위아래가 다른 하늘
  const wide = set.ground?.size ?? 900; f.water = set.ground?.water ? waterMaterial(L, f.ground.color, sunDir, plain && !!(scene.fineSplash || scene.thinTrail)) : null;
  if (f.ground.y !== null) { const g = new THREE.Mesh(new THREE.PlaneGeometry(wide, wide).rotateX(-Math.PI / 2), f.water ?? material(f.ground.color)); g.position.y = f.ground.y; g.receiveShadow = true; g.userData.actor = null; S.add(g); }

  // 인물의 모습은 작품이 정하고, 컷에 figures가 있으면 그 컷에서만 바뀐다. 뼈와 동작은 같고 겉만 다르다
  const usual = figures ?? 'simple', looks = [...new Set([usual, ...[...shots, ...(scene.takes ?? [])].map(s => s.figures ?? usual)])];
  const wear = (a, look) => { const r = a.rigs?.[look]; if (r && r !== a.rig) { a.rig.group.removeFromParent(); a.rig = r; a.group.add(r.group); } };
  for (const a of actors) {
    const color = a.color ?? a.def.color, root = a.group = new THREE.Group(); root.userData.actor = a.id; S.add(root);
    if (a.ball?.length) { a.rig3 = buildBall(a.def, color ?? '#e0762f'); root.add(a.rig3.group); }
    else if (a.def.kind === 'person') { a.rigs = Object.fromEntries(looks.map(k => [k, buildPerson(a.snout == null ? a.def : { ...a.def, snout: a.snout }, color ?? '#e11', k)])); a.rig = a.rigs[looks[0]]; root.add(a.rig.group); }
    else { const b = buildModel(a.def) ?? buildParts(a.def.parts ?? [], color); a.spin = b.spin; a.inner = b.group; root.add(b.group); if (a.def.wheels) a.roll = buildWheels(b.group, a.def.wheels); }
    if (a.scale) Array.isArray(a.scale) ? root.scale.set(...a.scale) : root.scale.setScalar(a.scale);
    a.poses = (a.keys ?? []).filter(k => k.pose || k.ride).map(k => ({ t: k.t, blend: k.blend, pose: k.pose ?? (f.byId.get(k.ride)?.def.pose ?? 'drive') }));
    // 내리는 키에 자세가 없으면 서게 한다
    (a.keys ?? []).forEach((k, i) => { if (i && a.keys[i - 1].ride && !k.ride && !k.pose) a.poses.push({ t: k.t - .5, pose: 'stand' }); }); a.poses.sort((x, y) => x.t - y.t);
    if (!a.poses.length && a.pose) a.poses = [{ t: 0, pose: a.pose }];
    a.jumps = (a.actions ?? []).filter(x => x.do === 'jump'); a.looks = (a.actions ?? []).filter(x => x.do === 'look'); a.seed = a.id.length * 1.7 + a.id.charCodeAt(0);
  }

  // 운동선수의 발자국과 공의 길은 한 번만 계산한다. 공이 사람을 따라가므로 사람이 먼저다.
  for (const a of actors) for (const r of Object.values(a.rigs ?? {})) r.plan?.(a, duration, f);
  for (const a of actors) if (a.ball?.length) { a.play = planBall(f, a); a.track = { ...a.track, pos: a.play.pos }; }
  // 두 사람의 합: 닿는 순간마다 자리를 맞추고, 멈춤을 넣은 시간으로 바꾼다
  // 몸의 방향은 자리를 맞추기 전의 길로 정한다. 맞춘 자리를 쓰면 서로 밀어내며 몸이 돌아간다
  f.foeOf = (a, t) => { const T = f.byId.get(a.foe)?.flight; return T ? (T.plain ?? T.pos)(t) : null; }; for (const a of actors) if (a.fly) a.flight = a.track;
  f.stance = (a, t) => { a.group.position.set(...a.track.pos(t)); a.group.quaternion.identity(); return a.rig.stance(a, t, { film: f, look: [0, 0], foe: f.foeOf(a, t) }); };
  if (f.hits.length) { settle(f, f.hits); for (const id of new Set(f.hits.flatMap(h => [h.by, h.to]))) { const a = f.byId.get(id), T = a.flight = a.track; a.track = { ...T, pos: t => T.pos(f.warp(t)), speed: t => T.speed(f.warp(t)), frame: t => T.frame(f.warp(t)), yaw: t => T.yaw(f.warp(t)) }; } }
  if (f.impactPaths) await physics();
  const wrecks = f.wrecks.length ? buildWrecks(f) : null, list = [...(scene.fx ?? []), ...sparks(f.hits), ...jolts(f.hits), ...(wrecks?.fx() ?? [])].map(x => x.type === 'splash' && scene.fineSplash && glow === 'off' ? { ...x, fine: true } : x); f.wreckage = wrecks;
  const effects = buildFx(f, glow === 'off' ? plainFx(list) : list), rush = glow !== 'off' && (scene.course || scene.fx) ? buildRush(f) : null;
  const balls = actors.filter(a => a.play);
  const handsOf = (a, t) => {
    const out = [null, null]; for (const b of balls) b.play.hands(a, t).forEach((h, i) => { if (h && h.w > (out[i]?.w ?? 0)) out[i] = h; });
    for (const x of a.reaches) { const w = smooth((t - x.t) / (x.blend ?? .16)) * (1 - smooth((t - (x.until ?? x.t + .5)) / .2)); if (w > 0) { const to = Array.isArray(x.at) && typeof x.at[0] === 'number' ? x.at : f.target(x.at, t); for (const i of x.hand === 'both' ? [0, 1] : x.hand === 'l' ? [0] : [1]) if (w > (out[i]?.w ?? 0)) out[i] = { pos: x.hand === 'both' ? add(to, [-Math.sin(rad(a.track.yaw(t))) * (i ? .16 : -.16), 0, Math.cos(rad(a.track.yaw(t))) * (i ? .16 : -.16)]) : to, w }; } }
    return out;
  };

  // 디테일을 글로만 적기로 한 것은 그동안 그리지 않는다. 틀린 손이나 불꽃 도형을 영상 모델이 따라 하지 않게 한다. all은 배우를 통째로, arms는 팔만
  const own = Object.fromEntries((scene.poses ?? []).map(p => [p.id, p])); // 이 씬에서 값으로 만든 자세
  const omit = kind => (scene.details ?? []).filter(d => d.hide === kind), cut = { all: omit('all'), arms: omit('arms') }, off = (kind, id, t) => cut[kind].some(d => d.of === id && t >= d.t - 1e-6 && t < d.end - 1e-6);

  f.poseWorld = t => {
    if (looks.length > 1) for (const a of actors) wear(a, f.shotOf(t).figures ?? usual);
    for (const { of } of cut.arms) for (const o of f.byId.get(of)?.rig?.arms ?? []) o.visible = !off('arms', of, t);
    for (const { of } of cut.all) { const a = f.byId.get(of); if (a) a.group.visible = true; }
    SUN.value.copy(sunDir); effects.draw(t); if (f.water) f.water.uniforms.t.value = t;
    if (rush) { const s = f.shotOf(t), e = f.camera(t).eye, b = f.camera(Math.max(s.start, t - .02)).eye, c = f.camera(Math.max(s.start, t - .02) + .02).eye; rush(s.camera?.rush ?? 0, e, sub(c, b).map(v => v / .02)); }
    wrecks?.draw(t, f.cam.position);
    for (const a of actors) {
      if (a.broken !== undefined && !(a.group.visible = t < a.broken - 1e-6)) continue;
      if (a.show) { a.group.visible = a.show.some(([from, to]) => t >= from - 1e-6 && t < to - 1e-6); if (!a.group.visible) continue; }
      if (cut.all.length && off('all', a.id, t)) { a.group.visible = false; continue; }
      const p = f.at(a, t); a.group.position.set(...p.pos); a.group.quaternion.copy(p.quat);
      if (a.play) { drawBall(a, t); continue; }
      if (a.rig) {
        let lift = 0, air = 0;
        for (const j of a.jumps) { const h = j.height ?? .5, T = Math.sqrt(8 * h / G), u = (t - j.t) / T; if (u > 0 && u < 1) { lift = 4 * h * u * (1 - u); air = smooth(Math.min(u, 1 - u) * 5); } }
        let look = [0, 0];
        for (const l of a.looks) {
          const w = smooth((t - l.t) / .35) * (l.until === undefined ? 1 : 1 - smooth((t - l.until) / .35)); if (!w) continue;
          const to = f.target(l.at, t), d = sub(to, add(p.pos, [0, (a.def.height ?? 1.75) * .93, 0])), yaw = ((deg(Math.atan2(d[2], d[0])) - (p.yaw ?? 0) + 540) % 360 + 360) % 360 - 180;
          look = mix(look, [rad(clamp(yaw, -80, 80)), rad(clamp(deg(Math.atan2(d[1], Math.hypot(d[0], d[2]))), -45, 45))], w);
        }
        if (a.face?.length) look = along(a.face, t).map(rad); // 고개를 시각마다 정하면 look보다 먼저다
        if (a.rig.flyer) { a.group.quaternion.identity(); a.rig.play(a, t, { film: f, look, foe: a.foe ? (f.hits.length ? f.foeOf(a, f.warp(t)) : f.target(a.foe, t)) : null }); continue; }
        if (a.rig.play) { a.rig.play(a, t, { look, hands: handsOf(a, t) }); continue; }
        const gone = p.physical, sp = gone || p.riding ? 0 : a.track.speed(t);
        a.rig.pose(gone ? poseAt([{ t: -9, pose: 'fall' }], t) : poseAt(a.poses, t, own), { t, speed: sp, phase: a.track.phase(t), lift, air, look, mouth: a.mouth?.length ? along(a.mouth, t)[0] : undefined, seed: a.seed, clips: gone || p.riding ? null : a.clips?.(t) });
      }
      if (a.spin) a.spin(t);
      if (a.roll) {
        const d = .12, v0 = a.track.speed(t - d), v1 = a.track.speed(t + d), v = a.track.speed(t), turn = (a.track.yaw(t + d) - a.track.yaw(t - d)) / (2 * d);
        a.roll(p.physical ? a.track.dist(a.physics.from ?? 0) : a.track.dist(t), v > .3 ? clamp(Math.atan(2.7 * rad(turn) / v), -.6, .6) : 0);
        const live = p.physical ? 0 : 1;
        a.inner.rotation.z = live * clamp((v1 - v0) / (2 * d) * .0035, -.045, .045); a.inner.rotation.x = live * clamp(rad(turn) * v * .006, -.06, .06);
      }
    }
  };
  f.light = (look, dist) => {
    const r = clamp(Math.ceil(dist * 1.1 / 8) * 8, 16, 56), c = sun.shadow.camera, q = r / 16, at = new THREE.Vector3(...look.map(v => Math.round(v / q) * q));
    if (c.right !== r) { Object.assign(c, { left: -r, right: r, top: r, bottom: -r, near: 1, far: 190 }); c.updateProjectionMatrix(); }
    sun.target.position.copy(at); sun.position.copy(at).addScaledVector(sunDir, 90); sun.target.updateMatrixWorld();
  };
  f.cam = new THREE.PerspectiveCamera(40, width / height, set.view?.[0] ?? .05, set.view?.[1] ?? 900);
  f.forced = null; // 편집본에서는 시각과 상관없이 이 컷의 카메라로 본다
  f.shotOf = t => f.forced ?? shots[f.shotAt(t)];
  f.camera = t => { const c = solve(f, f.shotOf(t), t), s = effects.shake(t, c.eye), d = len(sub(c.look, c.eye)); f.camLens = c.lens; if (s[0] || s[1]) { c.look = add(c.look, [s[0] * d * .02, s[1] * d * .02, s[0] * d * -.02]); c.roll += s[2]; } return c; };
  const veil = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0, transparent: true, depthTest: false, depthWrite: false, fog: false, toneMapped: false })); veil.renderOrder = 1e6; veil.position.z = -.1; veil.scale.set(9, 9, 1); veil.raycast = () => {}; veil.visible = false; veil.userData.veil = true; f.veil = veil; f.cam.add(veil); S.add(f.cam);
  /** 컷의 처음과 끝을 검은 화면으로 잇는다. */
  const dark = (s, t) => { const i = s.fade?.in ?? 0, o = s.fade?.out ?? 0; return clamp(1 - Math.min(i ? (t - s.start) / i : 1, o ? (s.end - 1 / fps - t) / o : 1), 0, 1); };
  f.pose = t => { f.now = t; const c = f.camera(t), k = dark(f.shotOf(t), t); veil.visible = k > .001; veil.material.opacity = k; apply(f.cam, c, width / height); f.poseWorld(t); f.light(c.look, len(sub(c.look, c.eye))); return c; };
  f.dispose = () => [S, ...actors.flatMap(a => Object.values(a.rigs ?? {}).filter(r => r !== a.rig).map(r => r.group))].forEach(x => x.traverse(o => { for (let p = o; p; p = p.parent) if (p.userData.shared) return; /* 모델은 여러 장면이 함께 쓴다 */ o.geometry?.dispose(); if (o.material?.map) { o.material.map.dispose(); o.material.dispose(); } o.shadow?.map?.dispose(); }));
  return f;
}
