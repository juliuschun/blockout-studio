// 카메라는 숫자 표다. 슬라이더, 말, AI가 모두 같은 숫자를 바꾼다.
// key: { at 0~1, distance m, azimuth °(0은 +Z쪽, 90은 +X쪽), elevation °(+는 위에서 내려다봄), lens mm, roll °, aim [x,y,z] }
import { THREE, add, clamp, curve, len, lerp, mix, rad, sub } from './math.js';

export const DEFAULT = { at: 0, distance: 6, azimuth: 0, elevation: 8, lens: 35, roll: 0, aim: [0, 0, 0] };
const FIELDS = ['distance', 'azimuth', 'elevation', 'lens', 'roll'];
export const fullKey = k => ({ ...DEFAULT, ...k, aim: k?.aim ?? [0, 0, 0] });

export function keyAt(cam, u) {
  const K = (cam.keys?.length ? cam.keys : [{}]).map(fullKey), t = K.map(k => k.at), o = { at: u };
  for (const f of FIELDS) o[f] = curve(t, K.map(k => k[f]), cam.ease)(u);
  o.aim = [0, 1, 2].map(i => curve(t, K.map(k => k.aim[i]), cam.ease)(u));
  return o;
}
export const sphere = (d, az, el) => { const a = rad(az), e = rad(el); return [d * Math.cos(e) * Math.sin(a), d * Math.sin(e), d * Math.cos(e) * Math.cos(a)]; };
/** 위치 차이를 거리·수평각·내려다보는 각으로 되돌린다. near에 가까운 바퀴 수를 고른다. */
export function toSphere(v, near = 0) {
  const d = len(v); let az = Math.atan2(v[0], v[2]) * 180 / Math.PI; az += Math.round((near - az) / 360) * 360;
  return { distance: d, azimuth: az, elevation: Math.asin(clamp(v[1] / (d || 1), -1, 1)) * 180 / Math.PI };
}

function noise(t, s) { return Math.sin(t * 1.9 + s) * .5 + Math.sin(t * 3.7 + s * 2.3) * .3 + Math.sin(t * 7.3 + s * 4.1) * .2; }

/** 컷의 카메라를 시각 t에서 푼다. film은 scene.js가 만든 것. */
export function solve(film, shot, t) {
  if (shot.camera?.space === 'course' && film.course) return ride(film, shot, t);
  const cam = shot.camera ?? {}, start = shot.start, u = clamp((t - start) / Math.max(1e-3, shot.end - start - 1 / film.fps), 0, 1), k = keyAt(cam, u);
  const subject = film.target(cam.target, t), pan = cam.move === 'pan', anchor = pan ? film.target(cam.target, start) : subject;
  const turn = cam.space === 'subject' ? 90 - film.heading(cam.target, pan ? start : t) : 0;
  const aim = cam.space === 'subject' ? rotate(k.aim, turn) : k.aim;
  let eye = cam.from ? [...cam.from] : add(add(anchor, aim), sphere(k.distance, k.azimuth + turn, k.elevation)), look = add(subject, aim), roll = k.roll;
  if (cam.handheld) {
    const h = cam.handheld, s = (shot.index + 1) * 11.3, reach = len(sub(look, eye));
    eye = add(eye, [noise(t, s), noise(t, s + 5), noise(t, s + 9)].map(v => v * .035 * h));
    look = add(look, [noise(t * 1.3, s + 2), noise(t * 1.3, s + 4), noise(t * 1.3, s + 7)].map(v => v * .018 * h * reach)); roll += noise(t, s + 3) * .8 * h;
  }
  if (cam.minY !== null) eye[1] = Math.max(eye[1], (film.ground.y ?? -1e9) + .08);
  return { eye, look, lens: clamp(k.lens, 8, 300), roll, focus: cam.focus ? len(sub(film.target(cam.focus, t), eye)) : len(sub(look, eye)), fstop: cam.fstop ?? 4, key: k, u };
}
/** 길을 함께 타고 가는 카메라. 방위 0은 길 앞쪽, 180은 뒤, 90은 왼쪽. aim은 [앞, 위, 오른쪽]. 위쪽도 길을 따라 기운다. */
function ride(film, shot, t) {
  const cam = shot.camera, u = clamp((t - shot.start) / Math.max(1e-3, shot.end - shot.start - 1 / film.fps), 0, 1), k = keyAt(cam, u), C = film.course.at(t), subject = cam.target === 'course' ? C.pos : film.target(cam.target, t);
  const go = (a, b, c) => [0, 1, 2].map(i => C.dir.getComponent(i) * a + C.up.getComponent(i) * b + C.right.getComponent(i) * c), a = rad(k.azimuth), e = rad(k.elevation), look = add(subject, go(...k.aim)), h = (cam.handheld ?? 0) * k.distance * .012;
  const eye = add(add(look, go(k.distance * Math.cos(e) * Math.cos(a), k.distance * Math.sin(e), -k.distance * Math.cos(e) * Math.sin(a))), [noise(t * 2, 3) * h, noise(t * 2, 8) * h, noise(t * 2, 13) * h]); if (film.ground.y !== null) eye[1] = Math.max(eye[1], film.ground.y + .5);
  return { eye, look, up: C.up.toArray(), lens: clamp(k.lens, 8, 300), roll: k.roll, focus: k.distance, fstop: cam.fstop ?? 4, key: k, u };
}
const rotate = (v, a) => { const c = Math.cos(rad(a)), s = Math.sin(rad(a)); return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]; };

export function apply(cam3, c, aspect) {
  cam3.aspect = aspect; cam3.fov = 2 * Math.atan(18 / c.lens / aspect) * 180 / Math.PI; cam3.updateProjectionMatrix();
  cam3.position.set(...c.eye); cam3.up.set(...(c.up ?? [0, 1, 0]));
  if (!c.up && Math.abs(c.look[0] - c.eye[0]) + Math.abs(c.look[2] - c.eye[2]) < 1e-3) cam3.up.set(0, 0, -1);
  cam3.lookAt(...c.look); if (c.roll) cam3.rotateZ(rad(c.roll)); cam3.updateMatrixWorld();
}

/** 앵글 프리셋. 인물 기준 크기는 렌즈에 맞춰 거리로 환산한다. */
export const SIZES = { '와이드': 6.5, '풀샷': 2.6, '미디엄': 1.25, '클로즈업': .55, '익스트림 클로즈업': .28 };
export const distanceFor = (height, lens, aspect) => height * lens * aspect / 36;
const LIFT = { '풀샷': -.3, '클로즈업': .2, '익스트림 클로즈업': .24 };
/** 화면 속 자리는 그대로 두고 크기만 바꾼다. 인물이면 얼굴이나 온몸이 들어오게 높이도 맞춘다. */
export const framing = (k, name, aspect, who) => { const distance = distanceFor(SIZES[name] * (who === 'vehicle' ? 1.2 : 1), k.lens, aspect), r = Math.min(1, distance / k.distance) * (name.includes('클로즈업') ? .4 : 1); return { distance, aim: [k.aim[0] * r, who === 'person' ? LIFT[name] ?? 0 : k.aim[1] * r, k.aim[2] * r] }; };
export const PRESETS = {
  '눈높이': k => ({ elevation: 2 }), '로우앵글': k => ({ elevation: -14 }), '하이앵글': k => ({ elevation: 35 }), '탑뷰': k => ({ elevation: 88 }), '더치앵글': k => ({ roll: k.roll ? 0 : 14 }),
};
export const MOVES = {
  '고정': k => [k],
  '밀고 들어가기': k => [k, { ...k, distance: k.distance * .55 }],
  '빠지기': k => [k, { ...k, distance: k.distance * 1.8 }],
  '왼쪽으로 돌기': k => [{ ...k, azimuth: k.azimuth + 30 }, { ...k, azimuth: k.azimuth - 30 }],
  '오른쪽으로 돌기': k => [{ ...k, azimuth: k.azimuth - 30 }, { ...k, azimuth: k.azimuth + 30 }],
  '한 바퀴 돌기': k => [k, { ...k, azimuth: k.azimuth + 360 }],
  '크레인 업': k => [{ ...k, elevation: Math.max(2, k.elevation - 4) }, { ...k, elevation: Math.max(40, k.elevation + 30), distance: k.distance * 1.35 }],
  '크레인 다운': k => [{ ...k, elevation: Math.max(40, k.elevation + 30), distance: k.distance * 1.35 }, { ...k, elevation: Math.max(4, k.elevation) }],
  '돌리 줌': k => [k, { ...k, distance: k.distance * .45, lens: Math.max(12, k.lens * .45) }],
  '줌 인': k => [k, { ...k, lens: k.lens * 1.8 }],
};

const cmp = (a, b, tol) => Math.abs(a - b) > tol;
/** 카메라 값을 영상 모델이 알아듣는 짧은 영어로 옮긴다. */
export function describe(film, shot) { const [w, m] = reading(film, shot); return [...w, ...(m.length ? m : ['static camera'])].join(', '); }
function reading(film, shot) {
  const cam = shot.camera ?? {}, K = (cam.keys?.length ? cam.keys : [{}]).map(fullKey), a = K[0], b = K.at(-1), w = [];
  const el = (a.elevation + b.elevation) / 2;
  w.push(el > 70 ? 'top-down view' : el > 25 ? 'high angle' : el < -6 ? 'low angle' : 'eye-level', `${Math.round(a.lens)}mm lens`);
  const tall = a.distance * 36 / a.lens / (film.width / film.height); w.push(tall < .5 ? 'extreme close-up' : tall < .9 ? 'close-up' : tall < 1.6 ? 'medium shot' : tall < 3.5 ? 'full shot' : 'wide shot');
  const m = [];
  if (cmp(a.lens, b.lens, 2) && cmp(a.distance, b.distance, a.distance * .1) && (b.lens - a.lens) * (b.distance - a.distance) > 0) m.push('dolly zoom');
  else { if (cmp(a.distance, b.distance, a.distance * .08)) m.push(b.distance < a.distance ? 'camera pushes in' : 'camera pulls back'); if (cmp(a.lens, b.lens, 2)) m.push(b.lens > a.lens ? 'zoom in' : 'zoom out'); }
  if (cmp(a.azimuth, b.azimuth, 8)) m.push(`camera orbits ${b.azimuth > a.azimuth ? 'right' : 'left'} ${Math.round(Math.abs(b.azimuth - a.azimuth))} degrees`);
  if (cmp(a.elevation, b.elevation, 6)) m.push(b.elevation > a.elevation ? 'crane up' : 'crane down');
  const p = film.target(cam.target, shot.start), q = film.target(cam.target, shot.end);
  if (len(sub(p, q)) > 1) m.push(cam.move === 'pan' ? 'camera pans to follow the subject' : 'camera tracks with the subject');
  if (cam.handheld > .25) m.push('handheld'); if (a.roll || b.roll) m.push('dutch angle');
  return [w, m];
}
/** 렌즈, 화각, 거리, 높이, 초점 깊이까지 숫자로 적은 영문. 영상 모델에 카메라 값을 그대로 전할 때 쓴다. a, b는 보여 줄 구간(초). */
export function optics(film, shot, a = shot.start, b = shot.end) {
  a = Math.max(a, shot.start); b = Math.min(b, shot.end) - 1 / film.fps; const at = t => film.camera(t), p = at(a), q = at(Math.max(a, b)), [w, m] = reading(film, shot), r = v => +v.toFixed(v < 10 ? 1 : 0), fov = l => Math.round(2 * Math.atan(18 / l) * 180 / Math.PI);
  const both = (x, y, near, f) => Math.abs(x - y) > near ? `${f(x)} to ${f(y)}` : f(x), near = shown(film, shot, a), close = shown(film, shot, Math.max(a, b)), out = [`${both(p.lens, q.lens, 2, v => `${Math.round(v)}mm`)} full-frame lens (${both(fov(p.lens), fov(q.lens), 2, v => `${v}°`)} horizontal field of view)`, w[0], w[2]];
  const up = c => c.eye[1] - c.look[1], side = v => Math.abs(v) < .3 ? 'level with the subject' : `${r(Math.abs(v))} m ${v < 0 ? 'below' : 'above'} the subject`; out.push(`camera ${both(up(p), up(q), .6, side)}`); out.push(`${both(near.d, close.d, Math.max(.4, near.d * .1), v => `${r(v)} m`)} from the subject`, ...m);
  let trip = 0, last = p.eye; for (let i = 1; i <= 12; i++) { const e = at(a + (b - a) * i / 12).eye; trip += len(sub(e, last)); last = e; } if (trip < .05 && !m.length) out.push('locked-off camera'); else if (trip > 1) out.push(`camera travels about ${r(trip)} m`);
  // 초점이 맞는 앞뒤 폭. 35mm 필름의 착란원 0.03mm 기준
  const d = p.focus, H = p.lens ** 2 / (p.fstop * .03) / 1000, width = d < H ? 2 * d * d * H / (H * H - d * d) : Infinity; out.push(`f/${r(p.fstop)}, ${width < d * .35 ? 'shallow depth of field with a soft background' : width < d * 2 ? 'moderate depth of field' : 'deep focus'}`);
  return out.join(', ');
}
/** 카메라가 실제로 보여 주는 것. 컷에 정해 둔 대상이 화면 밖이거나 엉뚱하게 멀면, 화면 가운데에 가깝고 바라보는 거리와 비슷한 인물이나 탈것을 고른다. 사람은 가슴이 잘려도 머리가 보이면 보이는 것이다. */
function shown(film, shot, t) {
  const c = film.camera(t), cam = new THREE.PerspectiveCamera(), gaze = len(sub(c.look, c.eye)); apply(cam, c, film.width / film.height); cam.updateMatrixWorld(true);
  const spot = p => { const v = new THREE.Vector3(...p).project(cam); return { x: v.x * .5 + .5, y: .5 - v.y * .5, in: v.z < 1 && v.z > -1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1 }; };
  const see = (at, a) => {
    const tall = a?.def.kind === 'person' ? (a.def.height ?? 1.75) * (typeof a.scale === 'number' ? a.scale : 1) : 0, seen = [at, ...(tall ? [add(at, [0, tall * .16, 0])] : [])].map(spot).filter(p => p.in), d = len(sub(at, c.eye)); if (!seen.length) return null;
    const x = seen.reduce((n, p) => n + p.x, 0) / seen.length, y = seen.reduce((n, p) => n + p.y, 0) / seen.length; return { a, d, x, y, miss: Math.hypot(x - .5, y - .5) + Math.abs(Math.log(d / gaze)) + (a?.def.kind === 'vehicle' ? .25 : 0) };
  };
  const id = shot.camera.target, own = see(film.target(id, t), typeof id === 'string' ? film.byId.get(id) : null); if (own && own.miss < .8) return { c, ...own };
  const best = film.actors.filter(a => a.def && a.def.kind !== 'prop' && !(a.show && !a.show.some(([x, y]) => t >= x && t < y))).map(a => see(film.target(a.id, t), a)).filter(Boolean).sort((p, q) => p.miss - q.miss)[0];
  return best && best.miss < 1.3 ? { c, ...best } : { c, d: gaze, x: .5, y: .5, empty: true };
}
/** 참고 영상을 못 받는 모델에게 줄 글. 시각마다 카메라가 어디 있고 대상이 화면 어디에 얼마나 크게 보이는지. 시각은 zero부터 잰 초. */
export function beats(film, shot, a, b, zero = a) {
  a = Math.max(a, shot.start); b = Math.min(b, shot.end) - 1 / film.fps; const n = clamp(Math.ceil((b - a) / 1.2) + 1, 2, 5), aspect = film.width / film.height, r = v => +v.toFixed(1);
  let first; const say = Array.from({ length: n }, (_, i) => {
    const t = a + (b - a) * i / (n - 1), { c, x, y, d, a: seen, empty } = shown(film, shot, t), tall = 1.75 / (d * 36 / c.lens / aspect);
    const person = seen?.def.kind === 'person'; if (person) first ??= seen.id;
    const where = empty ? 'framing the space ahead' : `${seen?.def.kind === 'vehicle' ? 'the vehicle' : person && seen.id !== first ? 'another figure' : 'the subject'} is ${x < .4 ? 'left of center' : x > .6 ? 'right of center' : 'centered'}${y < .35 ? ', high in frame' : y > .65 ? ', low in frame' : ''}`;
    return `${r(t - zero)}s ${Math.round(c.lens)}mm, ${r(d)} m away, ${where}; a standing person there would fill about ${Math.min(200, Math.round(tall * 20) * 5)}% of the frame height`;
  });
  return say.join('; ');
}
