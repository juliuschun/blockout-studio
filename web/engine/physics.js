// Rapier로 처음부터 끝까지 한 번 계산해 표로 굳힌다. 재생과 탐색은 표만 읽는다.
import { THREE, hash, rad, sub, len } from './math.js';
import { geometry } from './props.js';
import { BAKE_RATE } from './tracks.js';
import { bakeWrecks, wreckKey } from './wreck.js';

export const STRENGTH = { weak: 2, medium: 5, strong: 10 };   // 물체에 더해지는 속도(m/s). 무게와 상관없이 같은 느낌이 난다.
const SUB = 2, DT = 1 / (BAKE_RATE * SUB);
const quatOf = yaw => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -rad(yaw));
const xyz = v => ({ x: v[0], y: v[1], z: v[2] });

/** 물리에 영향을 주는 것만 모은 지문. 카메라를 바꿔도 다시 계산하지 않는다. */
export function fingerprint(film) {
  return hash(JSON.stringify([film.duration, film.ground, film.events, film.actors.map(a => [a.id, a.pos, a.yaw, a.scale, a.keys, a.ease, a.reverse, a.physics, a.def.parts?.filter(p => p.shape !== 'light').map(p => [p.shape, p.pos, p.size, p.rot, p.points, p.collide]), a.def.kind, a.def.height, a.def.mass, a.def.fixed]), ...wreckKey(film)]));
}

function direction(e, film, target, t) {
  const d = e.direction ?? 'up', now = film.byId.get(target), yaw = rad(now.track.yaw(t));
  const f = [Math.cos(yaw), 0, Math.sin(yaw)];
  let v = Array.isArray(d) ? d : { up: [0, 1, 0], forward: f, back: f.map(x => -x), left: [f[2], 0, -f[0]], right: [-f[2], 0, f[0]] }[d];
  if (!v && film.byId.has(d)) { v = sub(film.byId.get(d).track.pos(t), now.track.pos(t)); }
  v ??= [0, 1, 0];
  if (!Array.isArray(d) && d !== 'up') v = [v[0], len(v) * .45, v[2]];   // 살짝 띄워야 날아가는 것처럼 보인다
  const l = len(v) || 1; return v.map(x => x / l);
}

export async function bake(film) { return { ...(film.actors.some(a => a.physics) ? await bakeBodies(film) : {}), ...(film.wrecks.length ? await bakeWrecks(film) : {}) }; }
async function bakeBodies(film) {
  const R = (await import('../vendor/rapier.js')).default;
  await R.init();
  const world = new R.World({ x: 0, y: film.gravity ?? -9.81, z: 0 }); world.timestep = DT;
  const Q = new THREE.Quaternion(), list = [];
  if (film.ground.y !== null) world.createCollider(R.ColliderDesc.cuboid(500, .5, 500).setTranslation(0, film.ground.y - .5, 0).setFriction(.8));

  for (const a of film.actors) {
    if (a.rides || a.def.ghost) continue;
    const dyn = a.physics, moves = a.keys?.length > 1, p = a.track.pos(0), q = quatOf(a.track.yaw(0));
    const desc = dyn || moves ? R.RigidBodyDesc.kinematicPositionBased() : R.RigidBodyDesc.fixed();
    const body = world.createRigidBody(desc.setTranslation(...p).setRotation(q).setCcdEnabled(!!dyn));
    const parts = a.def.kind === 'person' ? [{ shape: 'capsule', size: [.46, a.def.height ?? 1.75, .46], pos: [0, (a.def.height ?? 1.75) / 2, 0] }] : a.def.parts ?? [];
    const S = Array.isArray(a.scale) ? a.scale : Array(3).fill(a.scale ?? 1), shapes = [];
    for (const part of parts) {
      if (part.shape === 'light' || part.collide === false || part.glow && !part.collide) continue;
      const s = (part.size ?? [1, 1, 1]).map((x, i) => x * S[i]), o = (part.pos ?? [0, 0, 0]).map((x, i) => x * S[i]);
      let c;
      if (part.shape === 'capsule') c = R.ColliderDesc.capsule(Math.max(.01, s[1] / 2 - s[0] / 2), s[0] / 2);
      else if (part.shape === 'sphere' && Math.max(...s) - Math.min(...s) < 1e-3) c = R.ColliderDesc.ball(s[0] / 2);
      else if (part.shape === 'cylinder' && Math.abs(s[0] - s[2]) < 1e-3) c = R.ColliderDesc.cylinder(s[1] / 2, s[0] / 2);
      else if (['sphere', 'cylinder', 'cone', 'wedge', 'extrude'].includes(part.shape)) { const g = geometry(part), v = g.attributes.position.array.slice(); for (let i = 0; i < v.length; i++) v[i] *= S[i % 3]; c = R.ColliderDesc.convexHull(v); g.dispose(); }
      else c = R.ColliderDesc.cuboid(...s.map(x => Math.max(.005, x / 2)));
      if (!c) continue;
      const e = new THREE.Euler(...(part.rot ?? [0, 0, 0]).map(rad));
      c.setTranslation(...o).setRotation(Q.setFromEuler(e)).setFriction(dyn?.friction ?? .7).setRestitution(dyn?.bounce ?? .15);
      shapes.push([c, Math.max(1e-4, s[0] * s[1] * s[2])]);
    }
    const volume = shapes.reduce((n, [, v]) => n + v, 0) || 1, mass = dyn?.mass ?? a.def.mass ?? Math.min(400, Math.max(.5, volume * 150));
    for (const [c, v] of shapes) world.createCollider(c.setMass(mass * v / volume), body);
    list.push({ a, body, dyn, moves, from: dyn?.from ?? 0, live: false, out: dyn ? [] : null });
  }
  const of = new Map(list.map(x => [x.a.id, x])), steps = Math.ceil(film.duration * BAKE_RATE) * SUB;
  const events = film.events.map(e => ({ ...e, done: false }));
  const wake = (x, t) => {
    if (x.live || !x.dyn) return; x.live = true;
    const v = x.moves ? sub(x.a.track.pos(t), x.a.track.pos(Math.max(0, t - .02))).map(k => k / .02) : [0, 0, 0];
    x.body.setBodyType(R.RigidBodyType.Dynamic, true); x.body.setLinvel(xyz((x.dyn.velocity ?? [0, 0, 0]).map((k, i) => k + (t > .02 ? v[i] : 0))), true);
    if (x.dyn.spin) x.body.setAngvel(xyz(x.dyn.spin.map(rad)), true);
  };
  const kick = (x, dir, dv, spin) => {
    const m = x.body.mass(); x.body.applyImpulse(xyz(dir.map(k => k * dv * m)), true);
    const w = x.body.angvel(), axis = [dir[2], .25, -dir[0]], s = spin ?? dv * .55; x.body.setAngvel({ x: w.x + axis[0] * s, y: w.y + axis[1] * s, z: w.z + axis[2] * s }, true);
  };
  for (let k = 0; k <= steps; k++) {
    const t = k * DT;
    if (k % SUB === 0) for (const x of list) if (x.out) { const p = x.body.translation(), q = x.body.rotation(); x.out.push(p.x, p.y, p.z, q.x, q.y, q.z, q.w); }
    for (const x of list) if (x.dyn && !x.live && t >= x.from - 1e-6) wake(x, t);
    for (const e of events) if (!e.done && t >= e.t - 1e-6) {
      e.done = true; const power = STRENGTH[e.strength] ?? (typeof e.strength === 'number' ? e.strength : STRENGTH.medium);
      if (e.type === 'blast') {
        const at = Array.isArray(e.at) ? e.at : film.byId.get(e.at)?.track.pos(t) ?? [0, 0, 0], radius = e.radius ?? 5;
        for (const x of list) if (x.dyn) {
          const c = x.body.worldCom(), d = [c.x - at[0], c.y - at[1], c.z - at[2]], l = len(d); if (l > radius) continue;
          wake(x, t); const n = Math.max(l, .3), dir = [d[0] / n, d[1] / n + .55, d[2] / n], m = len(dir); kick(x, dir.map(v => v / m), power * 1.3 * (1 - .7 * l / radius));
        }
      } else { const x = of.get(e.target); if (x?.dyn) { wake(x, t); kick(x, direction(e, film, e.target, t), power, e.spin === undefined ? undefined : rad(e.spin)); } }
    }
    for (const x of list) if (x.moves && !x.live) { const n = t + DT; x.body.setNextKinematicTranslation(xyz(x.a.track.pos(n))); x.body.setNextKinematicRotation(quatOf(x.a.track.yaw(n))); }
    world.step();
  }
  const out = {}; for (const x of list) if (x.out) out[x.a.id] = Float32Array.from(x.out);
  world.free(); return out;
}

export const pack = tracks => Object.fromEntries(Object.entries(tracks).map(([k, v]) => { const b = new Uint8Array(v.buffer); let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return [k, btoa(s)]; }));
export const unpack = o => Object.fromEntries(Object.entries(o).map(([k, s]) => { const r = atob(s), b = new Uint8Array(r.length); for (let i = 0; i < r.length; i++) b[i] = r.charCodeAt(i); return [k, new Float32Array(b.buffer)]; }));
