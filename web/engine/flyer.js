// 하늘을 나는 인물. body가 "flyer"인 사람이다. 몸은 가는 방향과 도는 쪽에 저절로 맞고, 자세는 joints가 정한다. 옷자락과 꼬리빛은 지나온 길에서 계산한다.
import * as simple from './simple.js';
import { THREE, clamp, curve, lerp, rad, smooth } from './math.js';
import { basis } from './flight.js';
import { airMotions } from './motion.js';
import { jolt, raise } from './duel.js';
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), Y = V(0, 1, 0), DOWN = V(0, -1, 0);
// pitch: 90이면 머리가 가는 쪽으로 엎드려 날고 0이면 선다. roll: 가는 방향을 축으로 구르기. face: 1이면 상대(foe)를 본다. boost: 꼬리빛의 세기
// 팔 [앞으로 들기, 옆으로 벌리기, 팔꿈치], 다리 [앞으로 들기, 옆으로 벌리기, 무릎]
const base = { pitch: 78, roll: 0, face: 0, lean: -6, side: 0, twist: 0, armL: [-14, 14, 14], armR: [-14, 14, 14], legL: [1, 2, 4], legR: [-3, 2, 10], head: [0, 40], boost: 1, fist: 1 };
export const AIR = {
  dash: {}, dart: { pitch: 86, armL: [-20, 8, 6], armR: [-20, 8, 6], legL: [-1, 1, 2], legR: [-3, 1, 5], head: [0, 52] },
  reach: { pitch: 82, armR: [172, 4, 6], armL: [-24, 12, 20], legL: [-4, 3, 6], legR: [14, 4, 34], head: [0, 50], twist: -14 },
  hover: { pitch: 8, lean: 4, armL: [-8, 26, 24], armR: [-8, 26, 24], legL: [14, 6, 26], legR: [-10, 6, 34], head: [0, 0], boost: .3 },
  brace: { pitch: 14, lean: 22, armL: [70, 34, 78], armR: [70, 34, 78], legL: [62, 12, 78], legR: [-8, 14, 28], head: [0, -6] },
  tuck: { pitch: 60, lean: 38, armL: [66, 10, 88], armR: [66, 10, 88], legL: [112, 6, 122], legR: [104, 6, 118], head: [0, -20] },
  plant: { pitch: -8, lean: 34, armL: [-42, 30, 26], armR: [34, 40, 40], legL: [104, 16, 118], legR: [84, 16, 124], head: [0, 26] },
  spring: { pitch: 70, lean: -10, armL: [150, 16, 14], armR: [-30, 22, 20], legL: [-8, 3, 4], legR: [34, 5, 58], head: [0, 34] },
  cock: { pitch: 52, lean: 4, twist: 40, armR: [-58, 34, 96], armL: [72, 18, 42], legL: [44, 8, 76], legR: [-24, 8, 44], head: [0, 26] },
  punch: { pitch: 48, lean: 16, twist: -34, armR: [92, 2, 2], armL: [-34, 26, 88], legL: [-22, 8, 26], legR: [40, 8, 78], head: [0, 18] },
  kick: { pitch: -6, lean: -26, side: -24, twist: -30, legR: [92, 26, 4], legL: [-10, 8, 46], armL: [40, 50, 60], armR: [-46, 44, 20], head: [0, 8] },
  guard: { pitch: 6, lean: 12, armL: [86, 6, 104], armR: [82, -4, 112], legL: [48, 12, 72], legR: [-14, 12, 40], head: [0, -8] },
  palm: { pitch: 18, lean: 10, twist: -26, armR: [94, 0, 4], armL: [-26, 30, 70], legL: [52, 10, 70], legR: [-26, 10, 24], head: [0, 0], fist: 0 },
  blown: { pitch: -58, lean: 16, armL: [62, 58, 14], armR: [110, 44, 20], legL: [46, 8, 12], legR: [18, 10, 34], head: [0, -26], boost: .25, fist: 0 },
  cast: { pitch: 62, lean: -4, twist: -20, armR: [118, 6, 6], armL: [-20, 24, 40], legL: [-3, 4, 8], legR: [8, 4, 24], head: [0, 36], fist: 0 },
};
const FLAT = Object.entries(base).flatMap(([k, v]) => Array.isArray(v) ? v.map((_, i) => [k, i]) : [[k]]);
function jointTrack(keys) {
  const K = (keys?.length ? keys : [{ t: 0 }]).map(k => ({ t: k.t, v: { ...base, ...AIR[k.as ?? 'dash'], ...k } })), T = K.map(k => k.t), F = FLAT.map(([k, i]) => [k, i, curve(T, K.map(q => i === undefined ? q.v[k] : q.v[k][i]))]);
  return t => { const o = {}; for (const [k, i, f] of F) i === undefined ? o[k] = f(t) : (o[k] ??= [])[i] = f(t); return o; };
}
const toonMap = (() => { let m; return () => m ??= Object.assign(new THREE.DataTexture(new Uint8Array([88, 88, 88, 255, 176, 176, 176, 255, 255, 255, 255, 255]), 3, 1), { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, needsUpdate: true }); })();
const toon = (c, more) => new THREE.MeshToonMaterial({ color: c, gradientMap: toonMap(), ...more });
const ink = new THREE.MeshBasicMaterial({ color: '#0d0a14', side: THREE.BackSide }); ink.onBeforeCompile = s => { s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', 'vec3 transformed = position + normalize(normal) * .0075;'); };
function part(geo, mat, to, line = true) { const m = new THREE.Mesh(geo, mat); m.castShadow = m.receiveShadow = true; if (line) { const o = new THREE.Mesh(geo, ink); o.raycast = () => {}; m.add(o); } to.add(m); return m; }
/** 옆선을 돌려 만든 근육. pts는 [반지름, 아래로 내려간 길이]. */
const limb = (pts, sx = 1, sz = 1) => new THREE.LatheGeometry(new THREE.CatmullRomCurve3(pts.map(([r, y]) => V(Math.max(r, .0005), -y, 0))).getPoints(26).reverse().map(p => new THREE.Vector2(Math.max(p.x, .0005), p.y)), 20).scale(sx, 1, sz);
/** 여러 점으로 이은 띠. 매 순간 점을 다시 쓴다. row는 한 줄의 점 수. */
function strip(n, mat, colors, row = 2) {
  const g = new THREE.BufferGeometry(), idx = []; for (let i = 0; i < n - 1; i++) for (let k = 0; k < row - 1; k++) { const a = i * row + k, b = a + row; idx.push(a, a + 1, b, a + 1, b + 1, b); }
  g.setIndex(idx); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * row * 3), 3)); if (colors) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * row * 4), 4));
  const m = new THREE.Mesh(g, mat); m.frustumCulled = false; m.raycast = () => {}; return m;
}
const setPair = (m, i, a, b) => { const p = m.geometry.attributes.position; p.setXYZ(i * 2, a.x, a.y, a.z); p.setXYZ(i * 2 + 1, b.x, b.y, b.z); };

/** 단순한 모습(simple.js)의 마디를 그대로 쓴다. 그늘진 협곡에서도 누구인지 보이게 스스로 조금 밝다. */
const easyMat = (() => { const m = new Map(); return c => { if (!m.has(c)) { const x = simple.plain(c).clone(); x.emissive = x.color.clone().multiplyScalar(.3); m.set(c, x); } return m.get(c); }; })();
function simpleBody({ mat, k, b, hr, torso, root, chest, neck, head }) {
  chest.add(simple.trunk(torso, .148 * k * b, mat)); const h = simple.hips(.13 * k * b, .22 * k, mat); h.position.y = .01 * k; root.add(h);
  const n = simple.segment(.05 * k, .046 * k, .12 * k, mat), s = simple.skull(hr * 1.14, mat); n.position.y = -.06 * k; neck.add(n); s.position.y = hr * 1.1; head.add(s);
}
function simpleLimbs({ mat, k, b, thigh, shin, foot, arm, fore }) {
  const down = (to, r0, r1, l, bulge) => { const m = simple.segment(r0 * k * b, r1 * k * b, l * k, mat, (bulge ?? 0) * k); m.rotation.x = Math.PI; to.add(m); };
  down(thigh, .084, .056, .46, .006); down(shin, .056, .036, .46, .01); down(arm, .056, .041, .3); down(fore, .04, .028, .35, .004); foot.add(simple.foot(.22 * k, .07 * k, .085 * k * b, mat));
}

/** 팔다리 없는 모습. 머리 쪽이 가늘고 가슴에 밝은 표시가 하나 있어 앞뒤, 위아래, 구르기만 읽힌다. */
function coreBody({ mat, k, b, hr, torso, chest, neck, head, root }) {
  simpleBody({ mat, k, b, hr, torso, root, chest, neck, head }); const m = new THREE.Mesh(new THREE.SphereGeometry(.075 * k, 20, 14).scale(.45, 1.5, 1), new THREE.MeshBasicMaterial({ color: '#fff6e2' })); m.position.set(.125 * k * b, torso * .72, 0); m.rotation.z = -.06; chest.add(m);
}

export function buildFlyer(asset, tint, figures) {
  // figures가 detailed일 때만 손가락, 얼굴, 머리카락, 옷을 붙인다. 기본은 영상 모델이 겉모양까지 베끼지 않게 매끈한 덩어리로 둔다
  const full = figures === 'detailed', put = full ? part : geo => new THREE.Mesh(geo);
  const H = asset.height ?? 1.85, k = H / 1.85, b = asset.build ?? 1, g = new THREE.Group(), U = asset.uniform ?? {}, G = to => { const x = new THREE.Group(); to.add(x); return x; };
  const suit = toon(tint), dark = toon(U.dark ?? '#23232c'), trim = toon(U.trim ?? '#e9e2d2'), skin = toon(asset.skin ?? '#d9b08e'), hair = toon(asset.hair?.color ?? '#17151c'), glow = new THREE.MeshBasicMaterial({ color: asset.glow ?? '#7fe9ff' });
  const root = G(g), chest = G(root), neck = G(chest), torso = .5 * k, thighL = .46 * k, shinL = .46 * k, armL = .3 * k, foreL = .27 * k;
  put(limb([[.001, -.12 * k], [.122 * k, -.09 * k], [.146 * k, .02 * k], [.1 * k, .12 * k], [.001, .15 * k]], b * .92, b * 1.12), dark, root);
  const body = put(limb([[.001, -.57 * k], [.055 * k, -.545 * k], [.12 * k, -.5 * k], [.168 * k, -.41 * k], [.16 * k, -.3 * k], [.118 * k, -.13 * k], [.112 * k, -.05 * k], [.106 * k, .01 * k], [.001, .03 * k]], b * .82, b * 1.2), suit, chest);
  const sash = put(new THREE.CylinderGeometry(.122 * k * b, .13 * k * b, .085 * k, 24, 1).scale(.9, 1, 1.18), trim, chest); sash.position.y = .01 * k;
  for (const s of [-1, 1]) { const pec = put(new THREE.SphereGeometry(.082 * k * b, 16, 12).scale(.55, .72, 1), suit, chest, false); pec.position.set(.092 * k * b, .37 * k, s * .076 * k * b); }
  const mark = put(new THREE.CylinderGeometry(.034 * k, .034 * k, .02 * k, 6).rotateZ(Math.PI / 2), glow, chest, false); mark.position.set(.14 * k * b, .4 * k, 0);
  if (U.plate) for (const e of [-1, 1]) { const pad = put(new THREE.SphereGeometry(.098 * k * b, 18, 10, 0, Math.PI * 2, 0, 1.45).scale(1.05, .8, 1.12).rotateX(e * .55), toon(U.plate), chest); pad.position.set(0, .49 * k, e * .2 * k * b); }
  const seam = put(new THREE.BoxGeometry(.012 * k, .4 * k, .022 * k), trim, chest, false); seam.position.set(.128 * k * b, .24 * k, 0); seam.rotation.z = -.1;
  const collar = put(new THREE.CylinderGeometry(.1 * k, .085 * k, .09 * k, 18, 1, true), toon(U.trim ?? '#e9e2d2', { side: THREE.DoubleSide }), chest); collar.position.y = .55 * k;
  neck.position.y = torso + .05 * k; put(new THREE.CylinderGeometry(.05 * k, .058 * k, .12 * k, 14).translate(0, .03 * k, 0), skin, neck);
  const long = asset.hair?.style === 'long';
  // 머리: 각진 턱과 가는 눈. 표정은 단순하게 둔다
  const head = G(neck), hr = .1 * k; head.position.y = .075 * k;
  put(new THREE.SphereGeometry(hr, 28, 20).scale(1.02, 1.1, .82).translate(-.004 * k, hr * 1.12, 0), skin, head);
  const jaw = put(limb([[.001, -hr * .75], [hr * .76, -hr * .5], [hr * .76, -hr * .05], [hr * .62, hr * .3], [hr * .36, hr * .56], [hr * .2, hr * .64], [.001, hr * .66]], 1.12, .92), skin, head); jaw.position.set(hr * .17, hr * .68, 0);
  const mouth = put(new THREE.BoxGeometry(hr * .05, hr * .035, hr * .34), new THREE.MeshBasicMaterial({ color: '#5a2f2c' }), head, false); mouth.position.set(hr * .915, hr * .5, 0);
  const nose = put(new THREE.ConeGeometry(hr * .15, hr * .5, 4), skin, head, false); nose.position.set(hr * 1.0, hr * .93, 0); nose.rotation.z = .3;
  for (const s of [-1, 1]) {
    const tri = new THREE.Shape([[-.3, -.02], [.26, .1], [.3, .02], [.05, -.09]].map(p => new THREE.Vector2(p[0] * hr, p[1] * hr))), eye = put(new THREE.ShapeGeometry(tri), new THREE.MeshBasicMaterial({ color: '#0f0c14', side: THREE.DoubleSide }), head, false); eye.position.set(hr * .985, hr * 1.12, s * hr * .35); eye.rotation.y = Math.PI / 2 - s * .4; eye.scale.x = -s; eye.scale.multiplyScalar(1.02); const iris = put(new THREE.SphereGeometry(hr * .045, 8, 6), glow, head, false); iris.position.set(hr * .985, hr * 1.115, s * hr * .35);
    const brow = put(new THREE.BoxGeometry(hr * .1, hr * .07, hr * .5), long ? dark : hair, head, false); brow.position.set(hr * .97, hr * 1.33, s * hr * .36); brow.rotation.set(-s * .3, -s * .34, 0);
    const ear = put(new THREE.SphereGeometry(hr * .2, 10, 8).scale(.7, 1.2, .4), skin, head, false); ear.position.set(-.01 * k, hr * 1.0, s * hr * .84);
  }
  // 머리카락: 두피와 뒤로 쓸린 뾰족한 다발
  put(new THREE.SphereGeometry(hr * 1.08, 26, 14, 0, Math.PI * 2, 0, 1.3).scale(1.04, 1.12, .9).rotateZ(.4).translate(-hr * .05, hr * 1.12, 0), hair, head);
  // 이마와 귀 앞으로 내려온 끝: 머리 선이 모자처럼 반듯하지 않게
  for (const [z, l, tilt] of [[-.62, .44, .5], [-.42, .34, .25], [-.2, .5, .2], [.04, .3, -.1], [.24, .42, -.3], [.46, .36, -.35], [.64, .46, -.5]]) { const m = put(new THREE.ConeGeometry(hr * .15, hr * l, 4).rotateX(Math.PI).translate(0, -hr * l / 2, 0), hair, head, false); m.scale.setScalar(1.3); m.position.set(hr * (.86 - z * z * .55), hr * 1.93, hr * z); m.rotation.set(tilt, 0, .42); }
  for (const e of [-1, 1]) { const m = put(new THREE.ConeGeometry(hr * .17, hr * .62, 4).rotateX(Math.PI).scale(1, 1, .5).translate(0, -hr * .28, 0), hair, head, false); m.position.set(hr * .18, hr * 1.62, e * hr * .8); }
  const locks = []; if (figures === 'core') coreBody({ mat: easyMat(asset.plain ?? tint), k, b, hr, torso, root, chest, neck, head }); else if (!full) simpleBody({ mat: easyMat(asset.plain ?? tint), k, b, hr, torso, root, chest, neck, head });
  for (let i = 0; full && i < 22; i++) {
    const u = i / 22, a = i * 2.39996, q = Math.sqrt(u), p = V(-hr * (.1 + .72 * q * Math.max(0, .3 - Math.cos(a) * .7)) + Math.cos(a) * hr * .5 * q, hr * (2.05 - q * q * .62), Math.sin(a) * hr * .78 * q), l = hr * (long ? 1.5 + 1.1 * ((i * 7) % 5) / 5 : .8 + .55 * ((i * 7) % 5) / 5);
    const m = put(new THREE.ConeGeometry(hr * .24, l, 5).translate(0, l / 2, 0), hair, head); m.position.copy(p); locks.push({ m, p, k: i, out: p.clone().sub(V(-hr * .1, hr * 1.1, 0)).normalize() });
  }
  const L = [-1, 1].map(s => {
    const thigh = G(root), shin = G(thigh), foot = G(shin), arm = G(chest), fore = G(arm), hand = G(fore);
    thigh.position.set(0, -.05 * k, s * .092 * k * b); shin.position.y = -thighL; foot.position.y = -shinL; arm.position.set(0, .455 * k, s * .196 * k * b); fore.position.y = -armL; hand.position.y = -foreL;
    put(limb([[.001, -.06 * k], [.082 * k, -.03 * k], [.094 * k, .1 * k], [.08 * k, .28 * k], [.056 * k, .43 * k], [.053 * k, .48 * k], [.001, .52 * k]], b, b), dark, thigh);
    put(limb([[.001, -.05 * k], [.052 * k, -.02 * k], [.066 * k, .11 * k], [.052 * k, .26 * k], [.036 * k, .42 * k], [.001, .47 * k]], b, b), dark, shin);
    put(limb([[.064 * k, .17 * k], [.066 * k, .19 * k], [.05 * k, .33 * k], [.046 * k, .46 * k], [.001, .49 * k]], b * 1.06, b * 1.06), trim, shin);
    const shoe = put(new THREE.CapsuleGeometry(.044 * k, .15 * k, 6, 12).rotateZ(Math.PI / 2).scale(1, .85, .95).translate(.06 * k, -.035 * k, 0), trim, foot); void shoe;
    put(new THREE.SphereGeometry(.078 * k * b, 16, 12).scale(.95, 1, .95), suit, arm);
    put(limb([[.001, -.05 * k], [.056 * k, 0], [.055 * k, .11 * k], [.044 * k, .24 * k], [.041 * k, .3 * k], [.001, .33 * k]], b, b), asset.bare ? skin : suit, arm);
    put(limb([[.001, -.04 * k], [.043 * k, 0], [.05 * k, .07 * k], [.036 * k, .2 * k], [.03 * k, .27 * k], [.001, .29 * k]], b, b), asset.bare ? skin : suit, fore);
    put(limb([[.052 * k, .08 * k], [.056 * k, .1 * k], [.043 * k, .22 * k], [.039 * k, .26 * k], [.001, .27 * k]], b, b), trim, fore);
    const palm = put(new THREE.BoxGeometry(.034 * k, .085 * k, .076 * k, 2, 2, 2).translate(0, -.045 * k, 0), skin, hand), fingers = [0, 1, 2, 3].map(i => { const f = G(hand), h2 = G(f); f.position.set(0, -.085 * k, (i - 1.5) * .02 * k); h2.position.y = -.036 * k; for (const [o, l] of [[f, .036], [h2, .036]]) put(new THREE.CapsuleGeometry(.0098 * k, l * k, 4, 8).translate(0, -l * k / 2, 0), skin, o, false); return [f, h2]; }), th = put(new THREE.CapsuleGeometry(.011 * k, .05 * k, 4, 8).translate(0, -.025 * k, 0), skin, hand, false); th.position.set(.012 * k, -.03 * k, -s * .036 * k); void palm;
    if (!full && figures !== 'core') simpleLimbs({ mat: easyMat(asset.plain ?? tint), k, b, thigh, shin, foot, arm, fore });
    return { s, thigh, shin, foot, arm, fore, hand, fingers: full ? fingers : [], th };
  });
  // 옷자락: 붙은 곳, 폭, 길이, 색. lining을 주면 안감 색이 다르다. 긴 머리도 같은 바람을 탄다
  const NC = 26, list = full ? [...(asset.cloth ?? [{ at: 'neck', side: 0, width: .3, length: 1.7 }])] : []; if (full && long) for (let i = 0; i < 9; i++) list.push({ at: 'head', side: (i % 3 - 1) * .8, row: Math.floor(i / 3), width: .085, length: .62 + .1 * ((i * 5) % 4), taper: .02, color: asset.hair.color, strand: true });
  const cloth = list.map((c, i) => { const m = strip(NC, toon(c.color ?? U.trim ?? '#e9e2d2', { side: c.lining ? THREE.BackSide : THREE.DoubleSide })); m.castShadow = true; g.add(m); if (c.lining) { const o = new THREE.Mesh(m.geometry, toon(c.lining, { side: THREE.FrontSide })); o.frustumCulled = false; o.raycast = () => {}; m.add(o); } return { ...c, m, i }; });
  const light = (w, op) => { const m = strip(56, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false }), true, 3); m.renderOrder = 5; m.userData.fx = true; g.add(m); return { m, w, op }; };
  const col = new THREE.Color(asset.glow ?? '#7fe9ff'), trails = [light(1, .8), light(.4, 1)], wake = [-1, 1].map(s => { const m = strip(40, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }), true, 3); m.userData.fx = true; g.add(m); return { m, s }; });
  const star = part(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { c: { value: col }, o: { value: 0 } }, vertexShader: 'varying vec2 u; void main(){ u = uv * 2. - 1.; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', fragmentShader: `varying vec2 u; uniform vec3 c; uniform float o; void main(){ float d = length(u), k = smoothstep(1., 0., d); gl_FragColor = vec4(mix(c, vec3(1.), smoothstep(.55, .95, k)), o * (.55 * k * k + smoothstep(.6, .9, k)));
#include <colorspace_fragment>
}` }), g, false); star.castShadow = star.receiveShadow = false; star.renderOrder = 6; star.raycast = () => {}; star.userData.fx = true;
  const tip = (o, p) => { const x = G(o); x.position.set(...p); return x; };
  const rig = { group: g, height: H, flyer: true, arms: L.map(m => m.arm), pose() {}, spots: { handL: tip(L[0].hand, [0, -.07 * k, 0]), handR: tip(L[1].hand, [0, -.07 * k, 0]), footL: tip(L[0].foot, [.05 * k, -.06 * k, 0]), footR: tip(L[1].foot, [.05 * k, -.06 * k, 0]), kneeL: L[0].shin, kneeR: L[1].shin, head } };
  Object.assign(rig, { chest }); Object.assign(rig.spots, { chest: tip(chest, [0, .36 * k, 0]), belly: tip(chest, [0, .13 * k, 0]), face: tip(head, [0, hr * 1.12, 0]) }); L.forEach((m, i) => { rig.spots['fore' + 'LR'[i]] = tip(m.fore, [0, -.17 * k, 0]); rig.spots['shin' + 'LR'[i]] = tip(m.shin, [0, -.3 * k, 0]); });
  rig.plan = (a, dur, film) => {
    a.joint = jointTrack(a.joints); a.reaches = (a.actions ?? []).filter(x => x.do === 'reach'); a.dur = dur; a.clipsAt = airMotions(a, film.motions); a.hurts = film.hits.filter(h => h.to === a.id); a.strikes = film.hits.filter(h => h.by === a.id);
    const K = a.tilt?.length ? a.tilt : [{ t: 0 }]; a.tilts = ['yaw', 'pitch', 'roll'].map(n => curve(K.map(x => x.t), K.map(x => x[n] ?? 0)));
  };
  const Q = (d, u, p) => { const A = rad(p), h = d.clone().multiplyScalar(Math.sin(A)).addScaledVector(u, Math.cos(A)), f = d.clone().multiplyScalar(Math.cos(A)).addScaledVector(u, -Math.sin(A)); return new THREE.Quaternion().setFromRotationMatrix(basis(f, h)); };
  /** 몸 전체의 방향. */
  rig.quat = (a, t, foe, J = a.joint(t)) => {
    const F = a.flight.frame(t), u = F.up.clone().applyAxisAngle(F.dir, rad(J.roll)), q = Q(F.dir, u, J.pitch); if (!foe || J.face < .001) return q;
    const d = V(...foe).sub(V(...(a.flight.plain ?? a.flight.pos)(t))); if (d.lengthSq() < 1e-4) return q; d.normalize(); const w = V(0, 1, 0).addScaledVector(d, -d.y); if (w.lengthSq() < .02) w.copy(F.up); w.normalize().applyAxisAngle(d, rad(J.roll)); return q.slerp(Q(d, w, J.pitch), clamp(J.face, 0, 1));
  };
  const E4 = i => 3 + 4 * i, BONES = [['chest', 1], ['head', 2], ['thigh0', 3], ['shin0', 4], ['foot0', 5], ['thigh1', 6], ['shin1', 7], ['foot1', 8], ['arm0', 9], ['fore0', 10], ['arm1', 11], ['fore1', 12]].map(([n, i]) => [n === 'chest' ? chest : n === 'head' ? head : L[+n.at(-1)][n.slice(0, -1)], i]), qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
  /** 몸이 상대를 보고 바로 선 방향. 녹화된 동작은 이 위에서 움직인다. 상대가 위나 아래에 있어도 몸은 조금만 기운다. */
  const facing = (a, t, foe) => {
    const F = a.flight.frame(t), d = foe ? V(...foe).sub(V(...(a.flight.plain ?? a.flight.pos)(t))) : F.dir.clone(); d.y *= .4; if (d.lengthSq() < 1e-4) d.copy(F.dir); d.normalize(); const w = V(0, 1, 0).addScaledVector(d, -d.y); if (w.lengthSq() < .02) w.copy(F.up).addScaledVector(d, -F.up.dot(d)); w.normalize();
    const [y, p, r] = a.tilts.map(f => f(t)); return Q(d, w, 0).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(rad(r), -rad(y), -rad(p), 'YZX')));
  };
  rig.facing = facing;
  /** 손목을 자리 to로 보낸다. pole은 팔꿈치가 향하는 쪽(가슴 기준). */
  const armTo = (m, to, w, pole = V(-.3, -.8, m.s * .5)) => {
    const p = chest.worldToLocal(to.clone()).sub(m.arm.position), D = clamp(p.length(), .12 * k, (armL + foreL) * .995), d = p.normalize(), c = clamp((armL * armL + D * D - foreL * foreL) / (2 * armL * D), -1, 1); pole.addScaledVector(d, -pole.dot(d)).normalize();
    const el = d.clone().multiplyScalar(armL * c).addScaledVector(pole, armL * Math.sqrt(1 - c * c)), wr = d.clone().multiplyScalar(D), q1 = new THREE.Quaternion().setFromUnitVectors(DOWN, el.clone().normalize()), q2 = q1.clone().invert().multiply(new THREE.Quaternion().setFromUnitVectors(DOWN, wr.sub(el).normalize()));
    m.arm.quaternion.slerp(q1, w); m.fore.quaternion.slerp(q2, w);
  };
  /** 뼈 하나를 세상 기준으로 돌린다. */
  const swing = (o, axis, angle) => { if (axis.lengthSq() < 1e-6) return; o.parent.getWorldQuaternion(qa); const local = axis.clone().normalize().applyQuaternion(qa.invert()); o.quaternion.premultiply(qb.setFromAxisAngle(local, angle)); o.updateWorldMatrix(false, true); };
  /** 시각 t의 뼈를 세운다. 자세(joints) 위에 녹화된 동작, 막기, 맞은 충격을 차례로 얹는다. */
  rig.stance = (a, t, { film, look, foe }) => {
    const J = a.joint(t), v = a.flight.speed(t), q = rig.quat(a, t, foe, J), sway = Math.sin(t * 31 + a.seed) * clamp(v / 140, 0, 1) * 1.6;
    root.quaternion.copy(q); root.position.set(0, 0, 0); chest.position.y = .1 * k; chest.rotation.set(rad(J.side), -rad(J.twist), -rad(J.lean), 'YXZ'); neck.rotation.set(0, 0, 0);
    head.rotation.set(0, -rad(J.head[0]) - (look?.[0] ?? 0), rad(J.head[1]), 'YZX');
    L.forEach((m, i) => {
      const A = i ? J.armR : J.armL, B = i ? J.legR : J.legL;
      m.arm.rotation.set(-m.s * rad(A[1]), 0, rad(A[0] + sway), 'ZXY'); m.fore.rotation.set(0, 0, rad(A[2])); m.thigh.rotation.set(-m.s * rad(B[1]), 0, rad(B[0] - sway * .7), 'ZXY'); m.shin.rotation.set(0, 0, -rad(B[2])); m.foot.rotation.set(0, 0, -rad(lerp(48, 6, clamp(1 - J.pitch / 60, 0, 1))));
      for (const [f, h] of m.fingers) { f.rotation.z = J.fist * 1.35 + .12; h.rotation.z = J.fist * 1.6 + .15; } m.th.rotation.set(m.s * lerp(.8, -.3, J.fist), 0, lerp(.1, .7, J.fist));
    });
    const clips = a.clipsAt(t);
    if (clips.length) {
      const F = facing(a, t, foe); let off = V();
      for (const { m, w, f, sway: s } of clips) {
        const Y = qb.setFromAxisAngle(V(0, 1, 0), -rad(m.turn ?? m.aim ?? 0)).clone(), G = F.clone().multiply(Y); root.quaternion.slerp(G.clone().multiply(qa.fromArray(f, E4(0))), w); for (const [o, i] of BONES) o.quaternion.slerp(qa.fromArray(f, E4(i)), w);
        off.lerp(V(...s).multiplyScalar(.98 * k * (m.sway0 ?? .6)).applyQuaternion(G), w);
      }
      root.position.copy(off);
    }
    (g.parent ?? g).updateMatrixWorld(true);
    // 맞은 충격: 몸통이 먼저 꺾이고 머리와 팔다리는 늦게 따라온다
    for (const h of a.hurts) {
      const e = t - h.t, P = (h.power ?? .5) * (h.block ? .35 : 1); if (e <= 0 || e > 1 || !P || !h.dir) continue; const tilt = V(0, 1, 0).cross(h.dir), a0 = jolt(e), a1 = jolt(e - .04, .2), low = h.on === 'belly' ? -1 : 1;
      swing(root, tilt, a0 * P * .22 * low); swing(chest, tilt, a0 * P * .42 * low); swing(head, tilt, (a1 * .7 - a0 * .35) * P * low);
      L.forEach(m => { for (const [o, n] of [[m.arm, .8], [m.thigh, .5]]) { const d = DOWN.clone().transformDirection(o.matrixWorld); swing(o, d.cross(h.dir.clone().negate()), a1 * P * n); } });
    }
    // 막기: 닿을 자리로 팔뚝을 먼저 보낸다
    for (const h of a.hurts) if (h.block && h.near) {
      const w = raise(t - h.t); if (w <= 0) continue; const p = chest.localToWorld(h.near.clone()), up = h.up.clone().transformDirection(chest.matrixWorld);
      for (const i of h.block === 'both' ? [0, 1] : h.block === 'l' ? [0] : [1]) { const side = V(0, 0, L[i].s).transformDirection(chest.matrixWorld); armTo(L[i], p.clone().addScaledVector(up, .08 * k).addScaledVector(side, (h.block === 'both' ? -.02 : -.05) * k), w, V(.1, -1, L[i].s * .35)); }
    }
    // 손을 상대나 자리에 댄다
    for (const x of a.reaches) {
      const w = smooth((t - x.t) / (x.blend ?? .08)) * (1 - smooth((t - (x.until ?? x.t + .3)) / .12)); if (w <= 0) continue; const limb = x.part && film.byId.get(x.at)?.rig?.spots?.[x.part], to = (limb ? limb.getWorldPosition(V()) : V(...film.target(x.at, t))).add(V(...(x.off ?? [0, 0, 0]))); // part는 목록에서 앞에 있는 배우의 손과 발
      for (const i of x.hand === 'both' ? [0, 1] : x.hand === 'l' ? [0] : [1]) armTo(L[i], to, w);
    }
    (g.parent ?? g).updateMatrixWorld(true);
    return { J, q: clips.length ? root.quaternion.clone() : q };
  };
  let solid = null; // thinTrail에서 쓰는 이 배우만의 재질
  rig.play = (a, t, { film, look, foe }) => {
    if (film.thinTrail) root.scale.setScalar(1);
    const { J, q } = rig.stance(a, film.warp(t), { film, look, foe }), s0 = a.track.since(t), v0 = a.track.speed(s0), at = s => s >= s0 ? V(...a.track.pos(s)) : V(...a.track.pos(s0)).addScaledVector(a.track.frame(s0).dir, (s - s0) * v0), P = at(t), v = a.track.speed(t);
    // 바람: 느리면 아래로, 빠르면 온 길로 눕는다
    const wind = s => { const x = at(s - .02).sub(at(s + .02)).divideScalar(.04), n = x.length(); return x.divideScalar(Math.max(n, 1e-3)).multiplyScalar(smooth(n / 14)).add(V(0, -1 + smooth(n / 14), 0)).normalize(); };
    const inv = q.clone().multiply(chest.quaternion).multiply(head.quaternion).invert(), w0 = wind(t).applyQuaternion(inv);
    for (const l of locks) { const d = l.out.clone().multiplyScalar(long ? .42 : .75).addScaledVector(w0, .6 + .75 * clamp(v / 60, 0, 1)); d.z += Math.sin(t * 40 + l.k * 2) * .07; l.m.quaternion.setFromUnitVectors(Y, d.normalize()); }
    const R = V(0, 0, 1).applyQuaternion(q), C = film.cam.position.clone().sub(P);
    for (const c of cloth) {
      const from = c.at === 'head' ? null : c.at === 'waist' ? V(-.105 * k * b * (1 - Math.abs(c.side) * .75), .01 * k, c.side * .125 * k * b) : V(-.09 * k, .53 * k, c.side * .1 * k); let p = (c.strand ? head.localToWorld(V(-hr * .75, hr * (1.75 - c.row * .55), c.side * hr * .55)) : chest.localToWorld(from)).sub(P); const n = NC, l = c.length * k / (n - 1), wide = V(0, 0, 1).applyQuaternion(q), back = V(-1, 0, 0).applyQuaternion(q), curl = c.at === 'waist' ? c.side * .55 : c.side * .2;
      if (curl) wide.addScaledVector(V(1, 0, 0).applyQuaternion(q), curl * (c.at === 'waist' ? 1 : .5)).normalize(); const A = c.strand ? .22 : .3, sd = c.i * 2.39;
      for (let i = 0; i < n; i++) {
        const u = i / (n - 1), d = wind(t - u * c.length * .02), o = V().crossVectors(d, wide).normalize(), wave = Math.sin(t * 27 - u * 6.2 + sd) * A * (.25 + u) + Math.sin(t * 43 - u * 11 + sd * 2) * A * .4 * u; d.addScaledVector(o, wave).addScaledVector(wide, c.side * (c.at === 'waist' ? .2 : .1) + Math.sin(t * 17 - u * 4 + sd * 3) * .1 * u); if (u < .16) d.addScaledVector(back, .5 * (1 - u / .16)); d.normalize();
        const roll = Math.sin(t * 13 - u * 3.4 + sd) * .5 * u, W = wide.clone().multiplyScalar(Math.cos(roll)).addScaledVector(o, Math.sin(roll)).multiplyScalar(c.width * k / 2 * lerp(1, c.taper ?? .45, u) * (c.strand ? 1 : 1 - .75 * smooth((u - .86) / .14))); setPair(c.m, i, p.clone().sub(W), p.clone().add(W)); p = p.clone().addScaledVector(d, l);
      }
      c.m.geometry.attributes.position.needsUpdate = true; c.m.geometry.computeVertexNormals();
    }
    // 꼬리빛: 지나온 길을 따라 카메라를 보는 띠. 멀어도 보이게 최소 굵기를 둔다
    const T0 = Array.isArray(a.trail) ? a.trail.findLast(([x]) => x <= t + 1e-6)?.[1] : a.trail, thin = film.thinTrail, life = (T0 ?? asset.trailLife ?? .5) * (thin ? .4 : 1), E = film.cam.position, pix = 36 / film.camLens / film.width;
    for (const r of trails) {
      const n = 56, cA = r.m.geometry.attributes.color; r.m.visible = J.boost > .02;
      for (let i = 0; i < n; i++) {
        const u = i / (n - 1), s = t - u * life, w0 = at(s), p = w0.clone().sub(P), d = at(s + .012).sub(at(s - .012)), eye = E.clone().sub(w0), dist = eye.length(), o = V().crossVectors(d, eye).normalize(), near = smooth((dist - 1.2) / 5), start = smooth(u * life * Math.max(v, 1) / 3.2), W = Math.max(.34 * k * J.boost, dist * pix * (r.w > .5 ? 10 : 7)) * r.w * (1 - u) ** .8 * (thin ? .4 : 1); if (!isFinite(o.x) || d.lengthSq() < 1e-10) o.set(0, 0, 0);
        const q3 = r.m.geometry.attributes.position; [-1, 0, 1].forEach((e, x) => q3.setXYZ(i * 3 + x, p.x + o.x * W * e, p.y + o.y * W * e, p.z + o.z * W * e)); const al = r.op * (1 - u) ** 1.2 * near * lerp(.0, 1, Math.max(start, smooth((dist - 60) / 120))) * clamp(J.boost, 0, 1) * (thin ? .4 : 1), h = thin ? 0 : r.w < .5 ? lerp(.8, .1, u) : 0;
        for (const e of [0, 1, 2]) cA.setXYZW(i * 3 + e, lerp(col.r, 1, h), lerp(col.g, 1, h), lerp(col.b, 1, h), e === 1 ? al : 0); // 가장자리로 갈수록 옅다
      }
      r.m.geometry.attributes.position.needsUpdate = cA.needsUpdate = true;
    }
    if (thin) { // 빛 공 대신 몸이 보인다: 화면 폭 1280에서 34픽셀보다 작아지지 않게 키우고, 멀수록 안개와 그늘에 묻히지 않는 단색이 된다
      if (!solid) { const own = new Map(); root.traverse(o => { if (o.isMesh && o.material.emissive) { if (!own.has(o.material)) own.set(o.material, Object.assign(o.material.clone(), { fog: false })); o.material = own.get(o.material); } }); solid = [...own.values()].map(m => [m, m.emissive.clone()]); }
      const d = C.length(), big = clamp(d * pix * (34 * film.width / 1280) / H, 1, 9), far = .85 * smooth((d - 30) / 90); root.scale.setScalar(big); root.updateMatrixWorld(true); for (const [m, e] of solid) m.emissive.copy(e).lerp(m.color, far);
    }
    { const d = C.length(); star.visible = !thin && d > 45 && J.boost > .02; star.quaternion.copy(film.cam.quaternion); star.position.copy(C).setLength(3); star.scale.setScalar(Math.max(2.4, d * pix * 48)); star.material.uniforms.o.value = smooth((d - 45) / 90) * clamp(J.boost, 0, 1); } // 멀면 몸 대신 빛점으로 보인다
    // 물살: 물 위를 스치면 양쪽으로 갈라진다
    const water = film.set.ground?.water ? film.ground.y : null;
    for (const { m, s } of wake) {
      const cA = m.geometry.attributes.color; m.visible = water !== null && P.y - water < 26; if (!m.visible) continue;
      for (let i = 0; i < 40; i++) { const u = i / 39, T = t - .03 - u * 1.7, w = at(T), h = w.y - water, on = T < s0 ? 0 : 1 - smooth((h - 5) / 9), F = a.track.frame(Math.max(0, T)), side = V(-F.dir.z, 0, F.dir.x).normalize().multiplyScalar(s), age = u * 1.7, lo = w.clone().setY(water + .05).addScaledVector(side, .3 + age * 5), hi = lo.clone().addScaledVector(side, .6 + age * 2.2).add(V(0, (Math.sin(Math.min(1, age / .9) * Math.PI) * 4.4 + .12) * on * (.62 + .38 * Math.sin(T * 61 + s) * Math.sin(T * 23)), 0)); const q3 = m.geometry.attributes.position, al = on * (1 - u) ** 1.3 * smooth(u / .1) * (.45 + .55 * Math.sin(T * 47 + s) ** 2); lo.sub(P); hi.sub(P); [0, .45, 1].forEach((e, x) => { q3.setXYZ(i * 3 + x, lerp(lo.x, hi.x, e), lerp(lo.y, hi.y, e), lerp(lo.z, hi.z, e)); cA.setXYZW(i * 3 + x, .96, .95, .95, x === 1 ? al * .8 : 0); }); }
      m.geometry.attributes.position.needsUpdate = cA.needsUpdate = true;
    }
  };
  return rig;
}
