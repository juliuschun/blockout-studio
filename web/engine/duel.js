// 두 사람의 합. 씬의 hits에 "언제, 누가, 어느 부위로, 누구의 어디를"만 적으면 그 순간 정확히 닿게 두 사람의 자리를 맞춘다.
// hits: [{ t, by, with, to, on, block, power, stop, spark, quake }]
// with: 치는 부위(handL·R, footL·R, shinL·R, kneeL·R). on: 맞는 부위. block: 막는 손(l, r, both)이면 몸 앞에서 팔뚝으로 받는다.
// power: 맞은 쪽이 꺾이는 정도. stop: 닿은 채 멈추는 초. spark: 충돌 표시의 크기. quake: 닿는 순간 카메라가 튀는 세기(네 프레임 안에 사라진다).
import { THREE, curve, curve3, smooth } from './math.js';
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
/** 부위의 겉면까지 거리(키 1.85 기준). */
const SKIN = { chest: .15, belly: .14, face: .125, head: .125, handL: .045, handR: .045, footL: .045, footR: .045, shinL: .05, shinR: .05, kneeL: .07, kneeR: .07, foreL: .04, foreR: .04 };
const GUARD = .15; // 막은 팔뚝이 몸에서 떨어진 거리

/** 닿는 순간 잠깐 멈췄다가 0.2초 안에 따라잡는 시간. 다음에 닿는 시각은 바뀌지 않는다. */
export function buildWarp(hits) {
  const H = hits.filter(h => h.stop > 0).map(h => { const next = Math.min(...hits.filter(x => x.t > h.t + 1e-6).map(x => x.t), 1e9), stop = Math.min(h.stop, (next - h.t) * .5); return { t: h.t, stop, end: h.t + stop + Math.min(.22, Math.max(.03, next - h.t - stop - .02)) }; });
  if (!H.length) return t => t;
  const F = H.map(h => curve([0, h.stop, h.end - h.t], [0, h.stop * .08, h.end - h.t], 'linear'));
  return t => { const i = H.findIndex(h => t > h.t && t < h.end); return i < 0 ? t : H[i].t + F[i](t - H[i].t); };
}

/** 자리 맞추기. film.stance(배우, 시각)로 두 사람의 뼈를 세우고, 치는 부위와 맞을 자리의 차이만큼 둘을 옮긴다. */
export function settle(film, hits) {
  const fix = new Map(), last = new Map(); if (!hits.length) return;
  for (const h of hits) for (const id of [h.by, h.to]) if (!fix.has(id)) { const a = film.byId.get(id), base = a.track; fix.set(id, { keys: [], move: () => [0, 0, 0] }); const f = fix.get(id); a.track = a.flight = { ...base, plain: base.pos, pos: t => { const p = base.pos(t), m = f.move(t); return [p[0] + m[0], p[1] + m[1], p[2] + m[2]]; } }; }
  const spot = (a, k) => a.rig.spots[k].getWorldPosition(V()), size = a => (a.def.height ?? 1.85) / 1.85;
  const both = (h, t) => { film.stance(film.byId.get(h.to), t); film.stance(film.byId.get(h.by), t); };
  for (let pass = 0; pass < 5; pass++) {
    for (const h of hits) {
      const A = film.byId.get(h.by), B = film.byId.get(h.to); both(h, h.t - 1 / 30); const was = spot(A, h.with).sub(spot(B, h.on)); both(h, h.t); const tip = spot(A, h.with), goal = spot(B, h.on);
      // 동작의 방향: 뻗은 손발이 상대를 향하게 몸을 돌려 세운다. turn을 적으면 그 값을 쓴다
      const m = A.clipsAt(h.t).at(-1)?.m; if (m && m.turn === undefined && (m.first ??= h) === h) { const F = A.rig.facing(A, h.t, film.foeOf(A, h.t)).invert(), o = V(...A.track.pos(h.t)), a = tip.clone().sub(o).applyQuaternion(F), b = goal.clone().sub(o).applyQuaternion(F); let d = (Math.atan2(b.z, b.x) - Math.atan2(a.z, a.x)) * 180 / Math.PI; d = ((d + 540) % 360 + 360) % 360 - 180; m.aim = (m.aim ?? 0) + d * (pass ? .5 : 1); both(h, h.t); tip.copy(spot(A, h.with)); goal.copy(spot(B, h.on)); }
      // 힘의 방향: 뻗은 쪽과 휘두른 쪽을 섞는다
      const go = tip.clone().sub(goal).sub(was), reach = V(...B.track.pos(h.t)).sub(V(...A.track.pos(h.t))).normalize(); if (go.lengthSq() > 1e-6) go.normalize(); const dir = go.multiplyScalar(/shin|foot/.test(h.with) ? .7 : .35).add(reach).normalize(); h.dir = dir;
      const gap = SKIN[h.on] * size(B) + SKIN[h.with] * size(A) + (h.block ? GUARD * size(B) : 0), want = goal.clone().addScaledVector(dir, -gap), e = want.clone().sub(tip);
      h.point = want.clone().addScaledVector(dir, SKIN[h.with] * size(A)); h.off = e.length(); h.near = B.rig.chest.worldToLocal(h.point.clone()); h.up = V(0, 1, 0).addScaledVector(dir, -dir.y).normalize().transformDirection(B.rig.chest.matrixWorld.clone().invert());
      for (const [a, k] of [[h.by, .6], [h.to, -.4]]) { const K = fix.get(a).keys, q = K.find(x => x.h === h) ?? (K.push({ h, t: h.t, v: [0, 0, 0] }), K.at(-1)); q.v = [0, 1, 2].map(i => q.v[i] + e.getComponent(i) * k); }
    }
    for (const f of fix.values()) {
      const K = f.keys.sort((a, b) => a.t - b.t), out = [], rest = .4; // 닿을 일이 없으면 원래 길로 돌아온다
      K.forEach((k, i) => { if (!i || k.t - K[i - 1].t > rest * 2) out.push({ t: k.t - rest, v: [0, 0, 0] }); out.push(k); if (i === K.length - 1 || K[i + 1].t - k.t > rest * 2) out.push({ t: k.t + rest, v: [0, 0, 0] }); });
      const same = out.filter((k, i) => !i || k.t - out[i - 1].t > 1e-4); f.move = curve3(same.map(k => k.t), same.map(k => k.v));
    }
  }
  for (const h of hits) { const by = film.byId.get(h.by); if (by.track.speed(h.t - .05) > 40) h.ride = [h.by, h.to]; /* 빠르게 날며 싸우면 충돌 표시도 두 사람을 따라간다 */ both(h, h.t); h.miss = spot(film.byId.get(h.by), h.with).distanceTo(h.point.clone().addScaledVector(h.dir, -SKIN[h.with] * size(film.byId.get(h.by)))); }
}
/** 맞은 뒤 시간 e에 몸이 밀리는 정도. 순식간에 꺾이고 천천히 돌아온다. */
export const jolt = (e, back = .17) => e <= 0 ? 0 : smooth(e / .06) * Math.exp(-Math.max(0, e - .06) / back);
/** 막는 팔이 올라와 있는 정도. 닿기 조금 전에 다 올라온다. */
export const raise = e => smooth((e + .16) / .12) * (1 - smooth((e - .1) / .16));
/** 충돌 표시. 몸을 가리지 않게 작고 짧다. */
export const sparks = hits => hits.filter(h => h.spark && h.point).flatMap((h, i) => { const at = h.point.toArray(), dir = h.dir.toArray(), ride = h.ride; return [{ ride, id: `hit-${i}-a`, type: 'flash', t: h.t, at, size: .25 * h.spark, color: '#ffd9a8', life: .09 }, { ride, id: `hit-${i}-b`, type: 'shock', t: h.t, at, dir, size: .95 * h.spark, color: '#fff0da', life: .2 + .05 * h.spark, shake: h.quake === undefined && h.spark > 1 ? .45 * h.spark : 0 }]; });
/** 닿는 순간의 짧은 흔들림. 장면 시각으로 재므로 두 사람이 멈춘(stop) 동안에도 흔들리고, 효과를 꺼도 남는다. */
export const jolts = hits => hits.filter(h => h.quake && h.point).map((h, i) => ({ id: `jolt-${i}`, type: 'quake', t: h.t, at: h.point.toArray(), shake: h.quake, snap: true, life: .2 }));
