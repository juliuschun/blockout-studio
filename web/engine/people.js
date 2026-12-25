// 인물. body가 "mannequin"이면 팔다리가 있고 "pill"이면 원본처럼 줄무늬 알약이다. 앞은 +X.
import { THREE, clamp, rad, smooth, lerp } from './math.js';
import { mesh, material } from './props.js';
import { buildAthlete } from './athlete.js';
import { buildFlyer } from './flyer.js';
import * as simple from './simple.js';

// 각도는 도. thigh/shoulder +는 앞으로, knee -는 뒤로 접기, elbow +는 앞으로 접기, lean +는 앞으로 숙이기.
// armx +는 팔을 왼쪽(-Z)으로 돌리기, army는 팔을 제 축으로 비틀기, legs +는 두 다리를 옆으로 벌리기, twist +는 상체를 오른쪽으로 돌리기, tilt는 옆으로 기울이기, sink는 고개를 어깨로 파묻기(m).
// hip이 없으면 발이 바닥에 닿도록 엉덩이 높이를 다리에서 계산한다. hip은 키에 대한 비율.
const base = { lean: 0, pitch: 0, thigh: [0, 0], knee: [0, 0], shoulder: [0, 0], elbow: [10, 10], spread: 6, head: 0, hip: null, armx: [0, 0], army: [0, 0], legs: 0, twist: 0, tilt: 0, sink: 0 };
export const POSES = {
  stand: {},
  sit: { hip: .27, thigh: [88, 88], knee: [-88, -88], shoulder: [22, 22], elbow: [45, 45] },
  'sit-floor': { hip: .07, lean: -8, thigh: [92, 88], knee: [-12, -20], shoulder: [-25, -25], elbow: [5, 5] },
  drive: { hip: .2, lean: -14, thigh: [78, 78], knee: [-52, -52], shoulder: [72, 72], elbow: [18, 18] },
  ride: { hip: .3, lean: 18, thigh: [62, 62], knee: [-85, -85], shoulder: [55, 55], elbow: [20, 20], spread: 14 },
  crouch: { lean: 32, thigh: [105, 85], knee: [-125, -120], shoulder: [35, 25], elbow: [70, 70], head: -20 },
  kneel: { hip: .31, lean: 4, thigh: [85, 0], knee: [-88, -88] },
  lie: { hip: .09, pitch: -90, shoulder: [8, 8] },
  prone: { hip: .09, pitch: 90, shoulder: [150, 150], elbow: [35, 35] },
  crawl: { hip: .3, pitch: 80, thigh: [82, 60], knee: [-88, -88], shoulder: [88, 70], elbow: [5, 5], head: -45 },
  fall: { hip: .5, lean: 0, thigh: [30, -20], knee: [-40, -30], shoulder: [120, 60], elbow: [30, 40], spread: 35 },
  'hands-up': { shoulder: [165, 165], elbow: [15, 15] },
  'arms-crossed': { shoulder: [38, 38], elbow: [105, 105], spread: 0 },
  point: { shoulder: [4, 88], elbow: [8, 0] },
  reach: { lean: 12, shoulder: [78, 78], elbow: [10, 10] },
  phone: { shoulder: [4, 48], elbow: [10, 128] },
  carry: { shoulder: [45, 45], elbow: [55, 55] },
  push: { lean: 22, thigh: [25, -20], knee: [-20, -8], shoulder: [80, 80], elbow: [15, 15] },
  bound: { lean: 26, shoulder: [-42, -42], elbow: [5, 5], spread: 14, head: -24 }, // 두 팔이 뒤로 묶여 앞으로 쏠림
  fight: { lean: 6, thigh: [18, -14], knee: [-20, -14], shoulder: [48, 40], elbow: [105, 110] },
};
const full = p => ({ ...base, ...p });
const blend = (a, b, u) => { const o = {}; for (const k in base) o[k] = Array.isArray(a[k]) ? a[k].map((v, i) => lerp(v, b[k][i], u)) : k === 'hip' ? (u < 1 && a.hip === b.hip ? a.hip : [a.hip, b.hip, u]) : lerp(a[k], b[k], u); return o; };

/** pose 키 목록에서 시각 t의 자세. 키 시각부터 .5초(또는 blend)에 걸쳐 바뀐다. own은 이 씬에서 값으로 만든 자세(scene.poses). */
export function poseAt(keys, t, own = {}) {
  const named = n => full(own[n] ?? POSES[n]);
  let i = -1; while (i + 1 < keys.length && keys[i + 1].t <= t) i++;
  if (i < 0) return named(keys[0]?.pose ?? 'stand');
  const now = named(keys[i].pose);
  if (i === 0) return now;
  return blend(named(keys[i - 1].pose), now, smooth((t - keys[i].t) / (keys[i].blend ?? .5)));
}

export function stripes(color, u, v) {
  const n = 128, c = document.createElement('canvas'); c.width = c.height = n;
  const g = c.getContext('2d'); g.fillStyle = '#' + new THREE.Color(color).getHexString(); g.fillRect(0, 0, n, n); g.fillStyle = '#141418';
  for (const o of [-n, 0]) { g.beginPath(); g.moveTo(o + n * .56, 0); g.lineTo(o + n, 0); g.lineTo(o + n * 2, n); g.lineTo(o + n * 1.56, n); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(u, v); t.anisotropy = 8;
  return new THREE.MeshLambertMaterial({ map: t });
}

function face(head, r) {
  for (const s of [-1, 1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(r * .17, 12, 8), material('#ffffff', true)); e.position.set(r * .93, r * .18, s * r * .37); head.add(e); }
}

/** 동물의 주둥이와 귀, 움직이는 아래턱. 돌려주는 함수에 벌림(0~1)을 준다. */
function snout(head, r, mat) {
  const L = r * 1.25, W = r * .95, up = new THREE.Group(), jaw = new THREE.Group(); up.position.set(r * .45, -r * .12, 0); head.add(up); up.add(jaw);
  const box = (to, l, h, w, m, x, y, z = 0) => { const q = mesh(new THREE.BoxGeometry(l, h, w), m); q.position.set(x, y, z); to.add(q); }, dark = material('#17120f'), teeth = material('#f4efdf');
  box(up, L, r * .5, W, mat, L / 2, r * .25); box(up, r * .22, r * .24, r * .4, dark, L + r * .15, r * .42); box(up, L * .9, r * .05, W * .8, material('#3a0d0d'), L * .45, -r * .01);
  box(jaw, L * .92, r * .3, W * .86, mat, L * .46, -r * .15); box(jaw, L * .88, r * .06, W * .74, material('#b03a3a'), L * .44, r * .02);
  for (const s of [-1, 1]) { box(up, L * .5, r * .1, r * .06, teeth, L * .68, -r * .05, s * W * .42); const e = mesh(new THREE.ConeGeometry(r * .3, r * .75, 10), mat); e.position.set(-r * .15, r * 1.1, s * r * .55); e.rotation.x = s * .25; head.add(e); }
  return v => { jaw.rotation.z = -rad(3 + 38 * (v ?? 0)); };
}
/** 사람의 입. 입 값(mouth)이 있는 배우에게만 보인다. */
function lips(head, r) {
  const q = mesh(new THREE.SphereGeometry(1, 16, 10), material('#3a0d0d')); q.position.set(r * .93, -r * .42, 0); q.visible = false; head.add(q);
  return v => { q.visible = v !== undefined; if (q.visible) q.scale.set(r * .12, r * (.03 + .27 * v), r * (.34 - .08 * v)); };
}

/** figures가 'detailed'가 아니면 얼굴, 줄무늬, 옷 색 없이 한 가지 색의 단순한 몸으로 그린다. */
export function buildPerson(asset, color, figures) {
  if (asset.body === 'athlete') return buildAthlete(asset, color, figures);
  if (asset.body === 'flyer') return buildFlyer(asset, color, figures);
  const H = asset.height ?? 1.75, g = new THREE.Group(), easy = figures !== 'detailed', m1 = easy && simple.plain(color);
  if (asset.body === 'pill') {
    const lean = new THREE.Group(), r = .19 * (asset.build ?? 1), hr = .165, bh = H - 2 * hr + .03; g.add(lean);
    const body = mesh(new THREE.CapsuleGeometry(r, bh - 2 * r, 10, 32), easy ? m1 : stripes(color, 2, 3)); body.position.y = bh / 2; lean.add(body);
    const head = mesh(new THREE.SphereGeometry(hr, 32, 20), easy ? m1 : stripes(color, 2, 1)); head.position.y = H - hr; lean.add(head); if (!easy) face(head, hr);
    return { group: g, height: H, pose(p, m) {
      const hip = Array.isArray(p.hip) ? lerp(p.hip[0] ?? .52, p.hip[1] ?? .52, p.hip[2]) : p.hip ?? .52, flat = clamp(Math.abs(p.pitch) / 90, 0, 1);
      const crouch = clamp(Math.max(p.thigh[0], p.thigh[1]) / 90, 0, 1);
      lean.scale.y = lerp(1 - .32 * crouch, 1, flat); lean.position.y = m.lift + Math.abs(Math.sin(m.phase)) * .028 * clamp(m.speed / 4, 0, 1) + (flat ? flat * r : Math.max(0, hip < .4 && crouch > .8 ? hip * H * .3 : 0));
      lean.rotation.z = -rad(p.lean * .4 + p.pitch + 6.3 * clamp(m.speed / 4.5, 0, 1)); lean.position.x = flat * -Math.sign(p.pitch) * H / 2;
      head.rotation.set(0, -m.look[0], m.look[1]);
    } };
  }
  const k = H / 1.75, b = asset.build ?? 1, thighL = .45 * k, shinL = .44 * k, foot = .06 * k, torso = .5 * k, skin = asset.skin ?? '#d9d2c8', dark = asset.legs ?? '#33363c';
  const root = new THREE.Group(), spine = new THREE.Group(); g.add(root); root.add(spine);
  const limb = (r, l, mat) => { const j = new THREE.Group(), m = mesh(new THREE.CapsuleGeometry(r, Math.max(.01, l - r), 6, 14), mat); m.position.y = -l / 2; j.add(m); return j; };
  const chest = easy ? simple.trunk(torso, .148 * k * b, m1) : mesh(new THREE.CapsuleGeometry(.155 * k * b, torso - .2 * k, 8, 24), stripes(color, 2, 2)); if (!easy) { chest.scale.z = 1.22; chest.position.y = torso / 2 + .02 * k; } spine.add(chest); if (easy) root.add(simple.hips(.13 * k * b, .2 * k, m1));
  const neck = new THREE.Group(); neck.position.y = torso + .07 * k; spine.add(neck);
  const hr = .125 * k, head = easy ? simple.skull(hr * .94, m1) : mesh(new THREE.SphereGeometry(hr, 28, 20), stripes(color, 2, 1)); if (!easy) { head.scale.y = 1.12; face(head, hr); } head.position.y = hr * .95; neck.add(head); if (easy) { const n = simple.segment(.048 * k, .045 * k, .1 * k, m1); n.position.y = -.07 * k; neck.add(n); }
  const mouth = asset.snout ? snout(head, hr, easy ? m1 : material(color)) : lips(head, hr);
  const down = (r0, r1, l, bulge) => { const j = new THREE.Group(), m = simple.segment(r0, r1, l, m1, bulge); m.rotation.x = Math.PI; j.add(m); return j; };
  const side = [-1, 1].map(s => {
    const thigh = easy ? down(.084 * k * b, .058 * k * b, thighL, .006 * k) : limb(.075 * k * b, thighL, material(dark)); thigh.position.set(0, 0, s * .1 * k * b); root.add(thigh);
    const shin = easy ? down(.058 * k * b, .04 * k * b, shinL, .01 * k) : limb(.056 * k * b, shinL, material(dark)); shin.position.y = -thighL; thigh.add(shin);
    const shoe = easy ? new THREE.Group() : mesh(new THREE.BoxGeometry(.25 * k, foot * 1.2, .095 * k), material('#1d1e21')); if (easy) { shoe.add(simple.foot(.25 * k, foot, .095 * k * b, m1)); shoe.position.y = -shinL; } else shoe.position.set(.055 * k, -shinL - foot * .4, 0); shin.add(shoe);
    const arm = easy ? down(.056 * k * b, .041 * k * b, .29 * k) : limb(.048 * k * b, .29 * k, material(color)); arm.position.set(0, torso - .04 * k, s * (easy ? .205 : .225) * k * b); spine.add(arm);
    const fore = easy ? down(.04 * k * b, .03 * k * b, .36 * k, .004 * k) : limb(.04 * k * b, .26 * k, material(skin)); fore.position.y = -.29 * k; arm.add(fore);
    if (!easy) { const hand = mesh(new THREE.SphereGeometry(.05 * k, 12, 8), material(skin)); hand.position.y = -.29 * k; fore.add(hand); }
    return { s, thigh, shin, shoe, arm, fore };
  });
  const bones = [root, spine, neck, ...side.flatMap(j => [j.thigh, j.shin, j.shoe]), ...side.flatMap(j => [j.arm, j.fore])], leg = thighL + shinL + foot, Q = new THREE.Quaternion(), L = new THREE.Quaternion(), E = new THREE.Euler();
  const reach = (th, kn) => thighL * Math.cos(rad(th)) + shinL * Math.cos(rad(th + kn)) + foot;
  return { group: g, height: H, skull: head, arms: side.map(j => j.arm), pose(p, m) {
    mouth(m.mouth); // 0 다묾 ~ 1 크게 벌림. 값이 없으면 undefined
    // 속도에 맞춰 걷기에서 달리기로 자연스럽게 넘어간다. 앉거나 누운 자세에는 섞지 않는다.
    const v = m.speed, free = p.hip === null ? 1 : 0, w = smooth(v / .7) * free, run = smooth((v - 2) / 2.2);
    const th = [0, 1], kn = [0, 1], sh = [0, 1], el = [0, 1];
    side.forEach((j, i) => {
      const a = m.phase + i * Math.PI, sw = lerp(24, 47, run), lift = Math.max(0, Math.cos(a));
      th[i] = p.thigh[i] + w * (Math.sin(a) * sw + run * 10);
      kn[i] = p.knee[i] - w * (lerp(8, 18, run) + lift * lerp(42, 92, run));
      const armFree = Math.abs(p.shoulder[i]) < 30 ? 1 : .15;
      sh[i] = p.shoulder[i] - w * Math.sin(a) * lerp(22, 46, run) * armFree;
      el[i] = Math.max(p.elbow[i], w * lerp(18, 88, run) * armFree);
      if (m.air > 0) { th[i] = lerp(th[i], i ? 62 : 18, m.air); kn[i] = lerp(kn[i], i ? -80 : -55, m.air); sh[i] = lerp(sh[i], i ? 40 : 70, m.air); }
      const breathe = Math.sin(m.t * 1.7 + (m.seed ?? 0)) * 1.2 * (1 - w);
      j.thigh.rotation.set(rad(-j.s * (p.spread * .35 + p.legs)), 0, rad(th[i])); j.shin.rotation.z = rad(kn[i]);
      j.shoe.rotation.z = rad(clamp(-(th[i] + kn[i]) * .8, -35, 35));
      j.arm.rotation.set(rad(-j.s * p.spread + p.armx[i]), rad(p.army[i]), rad(sh[i] + breathe)); j.fore.rotation.z = rad(el[i]);
    });
    const ground = Math.max(reach(th[0], kn[0]), reach(th[1], kn[1]));
    const h = x => x === null ? ground * Math.cos(rad(p.legs)) : x * H;
    root.position.y = m.lift + (Array.isArray(p.hip) ? lerp(h(p.hip[0]), h(p.hip[1]), p.hip[2]) : h(p.hip)) + (m.air ? 0 : w * run * Math.abs(Math.sin(m.phase)) * .05);
    root.rotation.z = -rad(p.pitch); spine.rotation.z = -rad(p.lean + w * lerp(3, 13, run));
    spine.rotation.y = w * Math.sin(m.phase) * rad(8) - rad(p.twist); spine.rotation.x = rad(p.tilt); neck.position.y = torso + .07 * k - p.sink * k;
    neck.rotation.set(0, -m.look[0], m.look[1] - spine.rotation.z * .7 - rad(p.head));
    // 실제 사람 동작: 관절마다 녹화된 회전으로 옮겨 간다(engine/motion.js)
    for (const { w, f } of m.clips ?? []) {
      bones.forEach((b, i) => { Q.fromArray(f, 3 + i * 4); if (i === 2) Q.multiply(L.setFromEuler(E.set(0, -m.look[0], m.look[1]))); b.quaternion.slerp(Q.normalize(), w); });
      root.position.y = lerp(root.position.y, m.lift + f[1] * leg, w);
    }
  } };
}
