// 공. 배우의 ball 값은 시각마다 공이 어디에 있는지 적은 목록이다.
// { t, by, at:[앞, 높이, 오른쪽], hand:"l|r|both", grip } 는 누가 들고 있는 순간(높이는 그 사람 발바닥부터),
// { t, at:[x,y,z] } 는 장면의 한 지점. go는 다음 순간까지 가는 방법이다: carry(들고), bounce(바닥에 튀기고), arc(날아가고), line(곧게).
import { THREE, add, clamp, lerp, mix, rad, smooth, sub, len } from './math.js';

const G = 9.81;
export function buildBall(asset, color) {
  const r = asset.radius ?? .121, g = new THREE.Group(), ball = new THREE.Group(), skin = new THREE.Mesh(new THREE.SphereGeometry(r, 32, 22), new THREE.MeshLambertMaterial({ color })); skin.castShadow = true; ball.add(skin);
  const seam = new THREE.MeshBasicMaterial({ color: '#241a1a' }), ring = (rot, rr = r, y = 0) => { const m = new THREE.Mesh(new THREE.TorusGeometry(rr, r * .035, 6, 40), seam); m.rotation.set(...rot); m.position.y = y; ball.add(m); };
  ring([0, 0, 0]); ring([Math.PI / 2, 0, 0]); ring([0, Math.PI / 2, 0]);
  const line = new THREE.Mesh(skin.geometry, new THREE.MeshBasicMaterial({ color: '#15121c', side: THREE.BackSide })); line.scale.setScalar(1.08); line.raycast = () => {}; ball.add(line); g.add(ball);
  const tail = Array.from({ length: 14 }, (_, i) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r * (1 - i / 17), 14, 10), new THREE.MeshBasicMaterial({ color: asset.trail ?? '#ffb35c', transparent: true, opacity: .34 * (1 - i / 14), depthWrite: false })); m.raycast = () => {}; g.add(m); return m; });
  return { group: g, ball, tail, r };
}

export function planBall(film, a) {
  const N = a.ball, who = N.map(n => n.by ? film.byId.get(n.by) : null), r = a.def.radius ?? .121;
  const world = (i, t) => { // 들고 있는 사람과 함께 움직이는 자리
    const n = N[i], b = who[i]; if (!b) return n.at;
    const p = b.track.pos(t), y = rad(b.track.yaw(t)), S = typeof b.scale === 'number' ? b.scale : 1, [x, h, z] = n.at.map(v => v * S), lift = b.air?.lift(t) ?? 0; return [p[0] + Math.cos(y) * x - Math.sin(y) * z, p[1] + h + lift, p[2] + Math.sin(y) * x + Math.cos(y) * z];
  };
  const find = t => { let i = 0; while (i < N.length - 1 && N[i + 1].t <= t) i++; return i; };
  const way = i => N[i].go ?? (N[i].by && N[i].by === N[i + 1]?.by ? 'carry' : 'line');
  const pos = t => {
    const i = find(t), n = N[i], m = N[i + 1]; if (!m || t <= n.t) return world(i, t);
    const u = (t - n.t) / (m.t - n.t), T = m.t - n.t, go = way(i);
    if (go === 'carry') { const e = n.ease === 'linear' ? u : smooth(u); return mix(world(i, t), world(i + 1, t), e); }
    if (go === 'arc') { const p = world(i, n.t), q = world(i + 1, m.t), vy = (q[1] - p[1]) / T + G * T / 2, x = t - n.t; return [lerp(p[0], q[0], u), p[1] + vy * x - G * x * x / 2, lerp(p[2], q[2], u)]; }
    if (go === 'bounce') { // 바닥까지는 밀어서 빠르게, 올라올 때는 느려지며
      const f = n.floor ?? .46, p = world(i, t), q = world(i + 1, t), via = n.through && who[i] ? (() => { const keep = n.at; n.at = n.through; const w = world(i, t); n.at = keep; return w; })() : mix(p, q, f), lo = (via && who[i] ? who[i].track.pos(t)[1] : 0) + r;
      if (u < f) { const e = u / f; return [lerp(p[0], via[0], e), lerp(p[1], lo, e * .55 + e * e * .45), lerp(p[2], via[2], e)]; }
      const e = (u - f) / (1 - f); return [lerp(via[0], q[0], e), lerp(lo, q[1], 1 - (1 - e) * (1 - e) * .75 - (1 - e) * .25), lerp(via[2], q[2], e)];
    }
    return mix(world(i, t), world(i + 1, t), u);
  };
  /** 배우 b의 두 손이 공을 얼마나 따라가는지. */
  const hands = (b, t) => {
    const w = [0, 0], grip = [null, null], i = find(t), p = pos(t), S = (n, x) => { if (n?.by !== b.id || x <= 0) return; const h = n.hand ?? 'r'; for (const k of h === 'both' ? [0, 1] : h === 'l' ? [0] : [1]) if (x > w[k]) { w[k] = x; grip[k] = [n.grip, h === 'both']; } };
    const n = N[i], m = N[i + 1], go = m ? way(i) : 'carry';
    if (!m || t < n.t) S(n, 1);
    else {
      const T = m.t - n.t, x = t - n.t, y = m.t - t;
      if (go === 'carry') { const e = smooth(x / T); S(n, n.hand === m.hand ? 1 : 1 - smooth((e - .5) * 2)); S(m, n.hand === m.hand ? e : smooth(e * 2)); }
      else if (go === 'bounce') { S(n, 1 - smooth((x - T * .14) / (T * .32))); S(m, 1 - smooth((y - T * .1) / (T * .5))); }
      else { S(n, 1 - smooth((x - .03) / .16)); S(m, 1 - smooth((y - .03) / .34)); }
    }
    return [0, 1].map(k => { // 손은 공의 겉면에 닿는다
      if (!w[k]) return null; const y = rad(b.track.yaw(t)), bp = b.track.pos(t), side = k ? 1 : -1, sh = [bp[0] - Math.sin(y) * side * .2, bp[1] + b.def.height * .8 + (b.air?.lift(t) ?? 0), bp[2] + Math.cos(y) * side * .2];
      let d = sub(sh, p); d = d.map(v => v / (len(d) || 1)); const [g, two] = grip[k]; if (g === 'top') d = [0, 1, 0]; if (g === 'under') d = [0, -1, 0]; if (g === 'back') d = [-Math.cos(y), .25, -Math.sin(y)]; if (g === 'front') d = [Math.cos(y), .35, Math.sin(y)];
      if (two) { d = [d[0] * .45 - Math.sin(y) * side, d[1] * .45, d[2] * .45 + Math.cos(y) * side]; } const L = len(d) || 1; d = d.map(v => v / L);
      return { pos: add(p, d.map(v => v * r)), w: w[k], n: d.map(v => -v) };
    });
  };
  return { pos, hands };
}

/** 공을 그린다. 움직인 만큼 구르고, 빠를 때만 꼬리가 보인다. */
export function drawBall(a, t) {
  const p = a.play.pos(t), q = a.play.pos(Math.max(0, t - .02)), v = len(sub(p, q)) / .02;
  a.group.position.set(...p); a.group.quaternion.identity(); a.rig3.ball.rotation.set(t * 5.1, t * 2.2, -t * 7.3);
  a.rig3.tail.forEach((m, i) => { const w = a.play.pos(Math.max(0, t - (i + 1) * .014)); m.position.set(...sub(w, p)); m.visible = v > 5.5 && a.trail !== false; });
}
