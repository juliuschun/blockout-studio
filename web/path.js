// 카메라 움직임을 눈에 보이게. 타임라인의 키 줄, 위에서 본 지도, 자유 시점의 경로가 같은 값을 그린다.
import { tr } from './lang.js';
import { A, $, h, seek, renderKeys } from './app.js';
import { THREE, add, len, rad, sub } from './engine/math.js';
import { fullKey } from './engine/camera.js';
import { icon } from './icons.js';
import { nameOf } from './pic.js';

export const keysOf = s => (s.camera.keys?.length ? s.camera.keys : [{}]).map(fullKey);
export const keyTime = (f, s, k) => s.start + (s.end - s.start - 1 / f.fps) * k.at;

/** 두 키 사이의 움직임. [아이콘, 띠에 적는 짧은 말, 풀어 쓴 말]을 눈에 띄는 것부터. */
function steps(f, s, a, b) {
  const w = [], out = (x, y, tol) => Math.abs(x - y) > tol, near = out(a.distance, b.distance, a.distance * .08), zoom = out(a.lens, b.lens, 2);
  if (near && zoom && (b.lens - a.lens) * (b.distance - a.distance) > 0) w.push(['vertigo', tr('돌리 줌'), tr('돌리 줌')]); else { if (near) w.push(b.distance < a.distance ? ['in', tr('다가감'), tr('밀고 들어감')] : ['out', tr('멀어짐'), tr('빠짐')]); if (zoom) w.push(['zoom', b.lens > a.lens ? tr('줌 인') : tr('줌 아웃'), b.lens > a.lens ? tr('줌 인') : tr('줌 아웃')]); }
  if (out(a.azimuth, b.azimuth, 5)) { const r = b.azimuth > a.azimuth; w.push([r ? 'orbitR' : 'orbitL', tr('돌기'), tr`${r ? tr('오른쪽') : tr('왼쪽')}으로 ${Math.round(Math.abs(b.azimuth - a.azimuth))}° 돎`]); } if (out(a.elevation, b.elevation, 4)) w.push(b.elevation > a.elevation ? ['rise', tr('올라감'), tr('올라감')] : ['fall', tr('내려감'), tr('내려감')]); if (len(sub(a.aim, b.aim)) > .3) w.push(['aim', tr('중심 옮김'), tr('중심 옮김')]);
  if (out(a.roll, b.roll, 3)) w.push(['tilt', tr('기울어짐'), tr('기울어짐')]);
  if (len(sub(f.target(s.camera.target, a === b ? s.start : keyTime(f, s, a)), f.target(s.camera.target, a === b ? s.end : keyTime(f, s, b)))) > 1) w.push(s.camera.move === 'pan' ? ['pan', tr('따라 봄'), tr('제자리에서 따라 봄')] : ['follow', tr('따라감'), tr('대상과 함께 이동')]);
  return w;
}
export const between = (f, s, a, b) => steps(f, s, a, b).map(x => x[2]).join(' · ') || tr('고정');
export function summary(f, s) { const K = keysOf(s); return K.length < 2 ? between(f, s, K[0], K[0]) : K.slice(1).map((k, i) => between(f, s, K[i], k)).filter((x, i, a) => x !== a[i - 1]).join(' → '); }

// ── 타임라인의 키 줄. 고른 컷만 펼쳐 가장 큰 움직임 하나를 그림과 짧은 말로 적고, 나머지 컷은 가는 줄과 점으로 접는다. 자세한 말은 마우스를 올리면 나온다.
export const camsOn = () => localStorage.getItem('cams') !== 'off';
export function foldCams(on = camsOn()) { localStorage.setItem('cams', on ? 'on' : 'off'); $('line').classList.toggle('bare', !on); $('v-cams').setAttribute('aria-pressed', on); }
export function lane() {
  const f = A.film, pc = t => `${t / f.duration * 100}%`, wide = $('cams').clientWidth / f.duration;
  $('cams').replaceChildren(...f.shots.flatMap((s, i) => {
    const K = keysOf(s), t = K.map(k => keyTime(f, s, k)), one = K.length < 2, part = (a, b, from, to) => {
      const w = steps(f, s, a, b), room = (to - from) * wide - 18, all = w.map(x => x[2]).join(' · ') || tr('고정'), word = w[0]?.[1];
      return h('div', { class: `cl ${w.length ? '' : 'still'} ${from > f.duration * .6 ? 'end' : ''}`, 'data-shot': i, 'data-tip': all, style: `left:${pc(from)};width:${pc(to - from)}` }, w.length > 0 && room > 15 && h('span', {}, icon(w[0][0], 13), room > 26 + word.length * 11 && word));
    };
    return [...(one ? [part(K[0], K[0], s.start, s.end)] : K.slice(1).map((k, j) => part(K[j], k, t[j], t[j + 1]))),
      ...K.map((k, j) => h('button', { class: `ck ${k.at < .02 ? 'in' : k.at > .98 ? 'out' : ''}`, style: `left:${pc(t[j])}`, 'data-ck': `${i}/${j}`, title: tr`${i + 1}번 컷 카메라 키 ${j + 1} · ${t[j].toFixed(1)}초\n${Math.round(k.lens)}mm · 거리 ${k.distance.toFixed(1)}m · 높이 ${Math.round(k.elevation)}°\n누르면 이동, 끌면 시각 바꾸기`, 'aria-label': tr`${i + 1}번 컷 카메라 키 ${j + 1}`, onclick: e => { if (e.detail === 0) goKey(i, j); } }))];
  })); marks();
}
export function goKey(i, j) { const f = A.film, s = A.cut ? f.forced : f.shots[i]; if (!s) return; seek(keyTime(f, s, keysOf(s)[j])); A.key = j; renderKeys(); }
export function marks() { const i = A.film.shotAt(A.t); if (A.cut) return; for (const e of $('cams').querySelectorAll('.ck')) { e.classList.toggle('now', e.dataset.ck === `${i}/${A.key}`); e.classList.toggle('on', e.dataset.ck.startsWith(`${i}/`)); } for (const e of $('cams').querySelectorAll('.cl')) e.classList.toggle('on', +e.dataset.shot === i); }

// ── 경로 계산. 컷의 카메라 값이 바뀔 때만 다시 한다.
let memo = {};
export function track(f, s) {
  const key = JSON.stringify([s.id, s.start, s.end, s.camera]); if (memo.f === f && memo.key === key) return memo;
  const span = s.end - s.start - 1 / f.fps, n = Math.min(120, Math.max(8, Math.round(span * 8))), at = t => { const c = f.camera(t); return { t, eye: c.eye, look: c.look, lens: c.lens }; };
  return memo = { f, key, path: Array.from({ length: n + 1 }, (_, i) => at(s.start + span * i / n)), keys: keysOf(s).map(k => at(keyTime(f, s, k))), cast: f.actors.filter(a => a.origin === 'scene' && a.def.kind !== 'prop').slice(0, 40).map(a => ({ a, color: a.color ?? a.def.color ?? '#ccc', path: Array.from({ length: 13 }, (_, i) => f.at(a, s.start + span * i / 12).pos) })) };
}

// ── 위에서 본 지도
const walls = new WeakMap(); let spots = [];
function plan(f) { // 움직이지 않는 물건의 바닥 자리
  if (walls.has(f)) return walls.get(f); const b = new THREE.Box3(), out = [];
  for (const a of f.actors) { if (a.origin !== 'set' || a.body) continue; b.setFromObject(a.group); if (!b.isEmpty() && b.max.y - b.min.y > .3) out.push([b.min.x, b.min.z, b.max.x - b.min.x, b.max.z - b.min.z]); } walls.set(f, out); return out;
}
export const fieldOf = lens => 2 * Math.atan(18 / lens) * 180 / Math.PI;
/** 카메라 화면이 덮는 바닥 모양. 위에서 볼수록 부채꼴이 아니라 네모에 가까워진다. */
function ground(f, c) {
  const d = sub(c.look, c.eye), l = len(d) || 1, n = d.map(v => v / l), flat = Math.hypot(n[0], n[2]), r = flat > 1e-3 ? [-n[2] / flat, 0, n[0] / flat] : [1, 0, 0], up = [r[1] * n[2] - r[2] * n[1], r[2] * n[0] - r[0] * n[2], r[0] * n[1] - r[1] * n[0]], w = 18 / c.lens, hh = w * f.height / f.width, y0 = f.ground.y ?? 0, reach = Math.max(4, Math.min(30, l * 1.7));
  const cast = (x, y) => { const v = n.map((k, i) => k + r[i] * x * w + up[i] * y * hh), side = Math.hypot(v[0], v[2]) || 1e-6, fall = v[1] < 0 ? Math.max(0, c.eye[1] - y0) / -v[1] : Infinity, k = Math.min(fall, reach / side); return [c.eye[0] + v[0] * k, y0, c.eye[2] + v[2] * k]; };
  const steep = n[1] < -.55, far = Array.from({ length: 9 }, (_, i) => cast(i / 4 - 1, 1)); return steep ? [...far, cast(1, -1), cast(-1, -1)] : [c.eye, ...Array.from({ length: 9 }, (_, i) => cast(i / 4 - 1, Math.max(0, -n[1] / hh * .2)))];
}
export const mapOn = () => localStorage.getItem('map') !== 'off';
export function map() {
  const c = $('map'), on = mapOn() && !A.free; c.hidden = !on; $('v-map').setAttribute('aria-pressed', mapOn()); if (!on) return;
  const f = A.film, s = f.shotOf(A.t), T = track(f, s), W = c.clientWidth, H = c.clientHeight, d = devicePixelRatio, g = c.getContext('2d'), now = f.camera(A.t); if (c.width !== W * d || c.height !== H * d) { c.width = W * d; c.height = H * d; } g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, W, H);
  const from = T.path[0].eye, close = T.cast.filter(x => x.path.some(p => T.path.some(q => len(sub(p, q.look)) < 12))), P = [...T.path.flatMap(p => [p.eye, add(p.eye, sub(p.look, p.eye).map(v => v * Math.min(1, 14 / (len(sub(p.look, p.eye)) || 1))))]), ...close.flatMap(x => x.path.filter(p => T.path.some(q => len(sub(p, q.look)) < 9))), ...[T.path[0], T.path.at(-1)].filter(p => p.eye[1] - p.look[1] > .55 * len(sub(p.look, p.eye))).flatMap(p => ground(f, p))];
  const lo = [0, 2].map(i => Math.min(...P.map(p => p[i]))), hi = [0, 2].map(i => Math.max(...P.map(p => p[i]))), k = Math.min((W - 44) / Math.max(4, hi[0] - lo[0]), (H - 66) / Math.max(4, hi[1] - lo[1])), X = p => W / 2 + (p[0] - (lo[0] + hi[0]) / 2) * k, Y = p => H / 2 + 5 + (p[2] - (lo[1] + hi[1]) / 2) * k;
  g.fillStyle = '#ffffff14'; for (const [x, z, w, dd] of plan(f)) g.fillRect(X([x]), Y([0, 0, z]), w * k, dd * k);
  const line = (pts, color, width) => { g.strokeStyle = color; g.lineWidth = width; g.beginPath(); pts.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](X(p), Y(p))); g.stroke(); }, dot = (p, r, color) => { g.fillStyle = color; g.beginPath(); g.arc(X(p), Y(p), r, 0, 7); g.fill(); };
  for (const x of close) { g.globalAlpha = .45; line(x.path, x.color, 1.5); g.globalAlpha = 1; dot(f.at(x.a, A.t).pos, 4.5, x.color); }
  const see = ground(f, now); // 화면에 담기는 바닥
  g.beginPath(); see.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](X(p), Y(p))); g.closePath(); g.fillStyle = '#ff914730'; g.fill(); g.strokeStyle = '#ffb27a'; g.lineWidth = 1.5; g.stroke();
  const named = []; for (const x of close) { const p = f.at(x.a, A.t).pos; if (named.some(q => Math.abs(X(q) - X(p)) < 30 && Math.abs(Y(q) - Y(p)) < 13) || x.a.id !== x.a.item || x.a.def.kind !== 'person' && close.length > 6) continue; named.push(p); g.font = '600 11px system-ui'; g.textAlign = 'center'; g.lineWidth = 3; g.strokeStyle = '#0c0d0f'; const t = nameOf(x.a.id, f), y = Y(p) + 16; g.strokeText(t, X(p), y); g.fillStyle = '#fff'; g.fillText(t, X(p), y); }
  line(T.path.map(p => p.eye), '#ff9147', 2); T.path.forEach((p, i) => { if (i % 2 === 0) dot(p.eye, 1.8, '#ffd1b0'); }); // 점 사이가 넓으면 빠르다
  dot(now.eye, 5.5, '#fff'); dot(now.eye, 3.5, '#ff9147');
  spots = []; const i = s.index, still = T.path.every(p => len(sub(p.eye, from)) < .15);
  T.keys.forEach((p, j) => { let x = X(p.eye), y = Y(p.eye); while (spots.some(q => Math.hypot(q.x - x, q.y - y) < 17)) x += 17; const me = j === A.key; g.fillStyle = me ? '#ff9147' : '#272b31'; g.strokeStyle = '#ff9147'; g.lineWidth = 1.5; g.beginPath(); g.roundRect(x - 8, y - 23, 16, 15, 4); g.fill(); g.stroke(); g.fillStyle = me ? '#1d0f04' : '#fff'; g.font = '600 11px system-ui'; g.textAlign = 'center'; g.fillText(j + 1, x, y - 11.5); spots.push({ x, y: y - 15, i, j }); });
  g.textAlign = 'left'; g.font = '11px system-ui'; g.fillStyle = '#ffc49b'; g.fillText(tr`■ 화면에 담기는 곳 · 좌우 ${Math.round(fieldOf(now.lens))}°`, 8, 15); g.fillStyle = '#c9ccd1'; g.fillText(still ? tr('위에서 본 모습 · 카메라 제자리') : tr('위에서 본 모습 · 주황 선은 카메라 길'), 8, H - 7);
}
export function mapSetup() {
  $('map').addEventListener('click', e => { const r = $('map').getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, q = spots.map(q => [Math.hypot(q.x - x, q.y - y), q]).sort((a, b) => a[0] - b[0])[0]; if (q?.[0] < 18) goKey(q[1].i, q[1].j); });
  foldCams(); $('v-cams').onclick = () => foldCams(!camsOn());
  $('v-map').onclick = () => { localStorage.setItem('map', mapOn() ? 'off' : 'on'); map(); };
}

// ── 자유 시점의 경로
const trail = new THREE.Group(); let drawn = '';
export function trail3d(f, s) {
  const T = track(f, s), id = `${T.key}|${A.key}`; if (drawn === id && trail.userData.f === f) return trail; drawn = id; trail.userData.f = f;
  trail.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); }); trail.clear(); const mat = (c, K = THREE.MeshBasicMaterial) => new K({ color: c, depthTest: false, transparent: true, fog: false }), V = p => new THREE.Vector3(...p);
  trail.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(T.path.map(p => V(p.eye))), mat('#ff9147', THREE.LineBasicMaterial)));
  const ball = (p, r, c) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8), mat(c)); m.position.copy(V(p)); m.renderOrder = 9; trail.add(m); }, size = Math.max(.06, Math.min(.3, A.orbit.distance / 110));
  T.path.forEach((p, i) => { if (i % 2 === 0) ball(p.eye, size * .4, '#ffd1b0'); });
  T.keys.forEach((p, j) => { ball(p.eye, size * (j === A.key ? 1.5 : 1.1), j === A.key ? '#ff9147' : '#ffffff'); const d = sub(p.look, p.eye), l = Math.min(1.6, len(d)) / (len(d) || 1); trail.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([V(p.eye), V(add(p.eye, d.map(v => v * l)))]), mat('#ffffff', THREE.LineBasicMaterial))); });
  return trail;
}
