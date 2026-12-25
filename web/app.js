// 화면의 중심: 어떤 씬의 몇 초를 어떤 시점으로 보고 있는지, 그리고 말과 손으로 고친 값을 문서에 저장하는 일.
import { dress, tr } from './lang.js';
import { THREE, clamp, len, sub, add } from './engine/math.js';
import { compile } from './engine/scene.js';
import { apply, fullKey, keyAt, sphere, toSphere } from './engine/camera.js';
import { pack, unpack } from './engine/physics.js';
import { S, addNote, call, clone, edit, load, noteAction, put, step } from './store.js';
import { fillIcons, icon } from './icons.js';
import { parse } from './commands.js';
import * as voice from './voice.js';
import { renderPanel, toggleOut } from './panels.js';
import { picked } from './takes.js';
import { help, sideSetup, toggleSide } from './side.js';
import { cutPaint, cutPlay, cutRefresh, cutKeys, cutSetup, go as goCut, jumpCut } from './cut.js';
import { draw as drawFlow, enter, flowSetup } from './flow.js';
import { chat, chips, close as closeChat, isOpen, openAt, pins, visit } from './chat.js';
import { connect, look } from './live.js';
import { bar as tryBar, hold, keep, letGo, revert, trying, wear } from './draft.js';
import { spread } from './tab-camera.js';
import { nameOf } from './pic.js';
import { heard as audible, laneSetup, sceneWave, soundBar, soundSetup, start as startSound, still_, toggleRef } from './sound.js';
import { films, filmsSetup, welcome } from './films.js';
import { flipReel, reelBar, reelPaint, reelPic, reelSays, reelSetup, strips } from './reel.js';
import { moments, project } from './moment.js';
import { keyTime, keysOf, lane, map, mapSetup, marks as keyMarks, goKey, track, trail3d } from './path.js';

export const $ = id => document.getElementById(id);
export const A = { scene: null, film: null, t: 0, playing: false, free: false, tab: '카메라', pick: null, spot: null, range: null, key: 0, cut: null, board: false, T: 0, draft: null, orbit: { at: [0, 1, 0], distance: 18, azimuth: 35, elevation: 32 }, gl: null, busy: false };
export const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) { if (v === undefined || v === null) continue; if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'class') e.className = v; else if (k === 'style') e.style.cssText = v; else if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v); }
  e.append(...kids.flat(9).filter(x => x !== null && x !== undefined && x !== false)); return e;
};
let toastTimer;
/** 알림. act는 [단추 글, 할 일]. */
export function toast(text, bad, act) { const t = $('toast'), off = () => { t.className = ''; }; t.replaceChildren(text, ...(act ? [h('button', { onclick: () => { off(); guard(act[1])(); } }, act[0])] : [])); t.className = `on ${bad ? 'bad' : ''} ${act ? 'act' : ''}`; toast.off = act && off; clearTimeout(toastTimer); toastTimer = setTimeout(off, act ? 9000 : bad ? 6000 : 2600); }
export const guard = f => async (...a) => { try { return await f(...a); } catch (e) { console.warn(e); toast(e.message, true); } };
export const order = () => S.film.sequences.flatMap(q => q.scenes);
export const shot = () => A.film?.shotOf(A.t);
export const shotName = s => s.take ? tr`다른 앵글${s.action ? `(${s.action})` : ''}` : tr`${s.index + 1}번 컷`;
/** 컷 하나의 값 주소. 편집본에서 쓰는 다른 앵글은 takes에 있다. */
export const inShot = (s, rest) => at(`${s.take ? 'takes' : 'shots'}/${s.id}/${rest}`);

// ── 씬 준비. 최근에 본 씬은 남겨 두어 이어 보기가 끊기지 않게 한다.
const cache = new Map();
const essence = s => { const { shots, takes, title, details, ...rest } = s, bare = (details ?? []).filter(d => d.hide).map(d => [d.of, d.t, d.end, d.hide]), set = S.sets[s.set], ids = new Set([...(s.actors ?? []), ...(set?.items ?? [])].map(a => a.asset)); return JSON.stringify([rest, bare, shots.at(-1)?.end, set, [...ids].map(i => S.assets[i]), S.film.fps, S.film.width, S.film.height, S.film.figures, S.film.effects, [...new Set([...shots, ...(takes ?? [])].map(x => x.figures))].sort()]); };
export async function prepare(id) {
  const s = S.scenes[id], key = essence(s), hit = cache.get(id);
  if (hit?.key === key) { cache.delete(id); cache.set(id, hit); const f = await hit.film; f.scene = s; f.shots.splice(0, f.shots.length, ...s.shots.map((x, i, a) => wear(id, { ...x, index: i, start: i ? a[i - 1].end : 0 }))); return f; }
  const work = (async () => {
    let baked = null;
    const has = s.events?.length || s.wrecks?.length || JSON.stringify([s.actors, s.overrides, S.sets[s.set]]).includes('"physics"');
    if (has) { const b = S.demo ? S.baked?.[id] : await call(`/api/bake/${id}`).catch(() => null); if (b?.tracks) baked = { fingerprint: b.fingerprint, tracks: unpack(b.tracks) }; }
    return compile(s, { sets: S.sets, assets: S.assets, motions: S.motions }, { fps: S.film.fps, width: S.film.width, height: S.film.height, figures: S.film.figures, effects: S.film.effects, baked, onBake: b => { if (!S.demo) call('/api/bake', { scene: id, fingerprint: b.fingerprint, tracks: pack(b.tracks) }).catch(() => {}); } });
  })();
  cache.delete(id); cache.set(id, { key, film: work });
  try { const f = await work; for (const s of f.shots) wear(id, s); const mine = cache.get(id); if (mine) mine.done = f; if (hit?.done && hit.done !== A.film) hit.done.dispose(); for (const [k, v] of [...cache]) { if (cache.size <= (A.busy ? 2 : A.cut ? 10 : 4)) break; if (k === id || k === A.scene) continue; cache.delete(k); v.film.then(x => { if (x !== A.film) x.dispose(); }, () => {}); } return f; }
  catch (e) { cache.delete(id); if (hit) cache.set(id, hit); throw e; }
}
/** 더는 쓰지 않는 장면을 치운다. */
export const retire = f => { if (f && f !== A.film && ![...cache.values()].some(c => c.done === f)) f.dispose(); };
let turn = 0;
export async function open(id, t = 0) {
  if (A.draft && A.draft.scene !== id && !A.cut) letGo();
  const n = ++turn, before = A.film, f = await prepare(id); if (n !== turn) return;
  if (id !== A.scene) { A.range = A.spot = null; closeChat(); }
  A.scene = id; A.film = f; f.forced = null; if (A.range?.[1] > f.duration) A.range = null; A.t = clamp(t, 0, f.duration - 1 / f.fps); if (A.pick && !f.byId.has(A.pick)) A.pick = null;
  retire(before);
  layout(); paint(); timeline(); renderPanel(); drawFlow();
}
/** 문서가 바뀐 뒤 화면을 맞춘다. */
export const refresh = async () => { if (A.cut) { await cutRefresh(); return header(); } if (!S.scenes[A.scene] || !order().includes(A.scene)) A.scene = order()[0]; await open(A.scene, A.t); header(); };
export const save = guard(async (ops, label) => {
  try { await edit(ops, label); } catch (e) { await refresh(); throw e; }
  try { await refresh(); } catch (e) { await step(true); await refresh(); throw new Error(tr`이 값으로는 장면을 만들 수 없어 되돌렸습니다 (${e.message})`); }
  $('saved').textContent = `${label} · ${S.demo ? tr('체험판이라 저장은 안 됨') : tr('저장됨')}`;
});
export const at = rest => `scene/${A.scene}/${rest}`;

// ── 그리기
const gl = A.gl = new THREE.WebGLRenderer({ canvas: $('c'), antialias: true, preserveDrawingBuffer: true });
gl.shadowMap.enabled = true; gl.shadowMap.type = THREE.PCFShadowMap;
const freeCam = new THREE.PerspectiveCamera(45, 1, .05, 900), helpers = new THREE.Group(), box = new THREE.BoxHelper(new THREE.Object3D(), '#ff9147'), frustum = new THREE.CameraHelper(new THREE.PerspectiveCamera());
helpers.add(frustum, box);
/** 카메라 값만 바뀐 뒤 화면을 맞춘다. again이면 장면을 다시 준비한다. */
export const renderAll = again => { if (again) return guard(refresh)(); lane(); paint(); renderPanel(); };
export function layout() {
  const v = $('view'), r = S.film.width / S.film.height, w = Math.min(v.clientWidth, v.clientHeight * r) || 320, hh = w / r;
  gl.setPixelRatio(Math.min(2, devicePixelRatio)); gl.setSize(Math.round(w), Math.round(hh)); 
}
export function paint() {
  const f = A.film; if (!f || A.busy || A.previewing) return;
  const c = f.pose(A.t), s = f.shotOf(A.t); let cam = f.cam;
  if (A.free) {
    f.three.add(helpers); const o = A.orbit; apply(freeCam, { eye: add(o.at, sphere(o.distance, o.azimuth, o.elevation)), look: o.at, lens: 30 }, S.film.width / S.film.height); cam = freeCam;
    frustum.camera.copy(f.cam); frustum.camera.far = Math.max(1, len(sub(c.look, c.eye))); frustum.camera.updateProjectionMatrix(); frustum.camera.updateMatrixWorld(true); frustum.matrix = frustum.camera.matrixWorld; frustum.update();
    helpers.add(trail3d(f, s));
    f.light(o.at, o.distance * .8); f.veil.visible = false;
  } else { helpers.remove(box); f.three.remove(helpers); }
  const picked = f.byId.get(A.pick)?.group; if (picked && !A.playing) { box.setFromObject(picked); f.three.add(box); } else f.three.remove(box);
  if (!reelPaint() || !A.playing) gl.render(f.three, cam); if (!A.playing) { pins(); chips(); }
  $('time').textContent = tr`${A.t.toFixed(2)} / ${f.duration.toFixed(1)}초 · ${Math.round(A.t * f.fps)}f`; $('head').style.left = `${A.t / f.duration * 100}%`; if (A.cut) cutPaint();
const n = keysOf(s).length, how = A.free ? tr('자유 시점(주황 선이 카메라 길)') : `${Math.round(c.lens)}mm`;
  const said = reelSays(); $('hud').textContent = $('view').classList.contains('ai') ? `${said}${A.cut ? `${S.scenes[A.scene].title ?? A.scene} · ` : ''}${shotName(s)}` : `${said}${A.cut ? tr`편집본 · ${S.scenes[A.scene].title ?? A.scene} · ` : ''}${s.take ? shotName(s) : `${shotName(s)}  ${s.action ?? ''}`}  ·  ${how}${!A.playing && n > 1 ? tr`  ·  ${A.whole ? tr('컷 전체') : tr`카메라 키 ${Math.min(A.key, n - 1) + 1}/${n}`} 고치는 중` : ''}`; map(); tryBar(); if (!A.playing) still_();
}
/** 여러 순간을 한 장에 담는다. 가리킨 물체나 지점에는 동그라미를 친다. */
export function frames(f, times, { object, point } = {}) {
  const n = times.length, W = n > 1 ? 640 : 960, H = Math.round(W * S.film.height / S.film.width), cols = n > 3 ? 2 : n, c = document.createElement('canvas'), g = c.getContext('2d'); c.width = W * cols; c.height = H * Math.ceil(n / cols); f.three.remove(helpers, box);
  times.forEach((t, i) => {
    const x = i % cols * W, y = Math.floor(i / cols) * H; f.pose(t); gl.render(f.three, f.cam); g.drawImage(gl.domElement, x, y, W, H);
    const a = f.byId.get(object), p = point ?? (a && f.at(a, t).pos.map((v, i) => v + (i === 1 ? .9 : 0))), q = p && project(p, f.cam); if (q && (a || point)) { g.lineWidth = 4; g.strokeStyle = '#ff9147'; g.beginPath(); g.arc(x + q[0] * W, y + q[1] * H, W * .035, 0, 7); g.stroke(); }
    if (n > 1) { g.font = '600 20px system-ui'; g.fillStyle = '#000b'; g.fillRect(x, y, 170, 30); g.fillStyle = '#fff'; g.fillText(tr`${t.toFixed(2)}초 · ${f.forced?.take ? tr('다른 앵글') : tr`${f.shotOf(t).index + 1}번 컷`}`, x + 8, y + 22); }
  }); return c.toDataURL('image/jpeg', .82);
}
let last = 0, wall = 0;
function tick(now) {
  if (!A.playing) return; A.t += (now - wall) / 1000; wall = now;
  if (A.stop && A.t >= A.stop) { A.t = A.stop - 1 / A.film.fps; pause(); return; }
  if (A.t >= A.film.duration) { const list = order(), n = list[list.indexOf(A.scene) + 1]; if ($('all').checked && n && !A.watching) { open(n, 0).then(() => { wall = performance.now(); requestAnimationFrame(tick); const m = list[list.indexOf(n) + 1]; if (m) prepare(m).catch(() => {}); }); return; } A.t = A.film.duration - 1 / A.film.fps; pause(); paint(); return; }
  const n = Math.floor(A.t * A.film.fps); if (n !== last) { last = n; const t = A.t; A.t = n / A.film.fps; paint(); A.t = t; const s = shot(); if (s.id !== A.shown) { A.shown = s.id; select(); renderPanel(); } }
  requestAnimationFrame(tick);
}
const playing = on => { A.playing = on; if (on) startSound(); $('play').replaceChildren(icon(on ? 'pause' : 'play', 20)); $('play').setAttribute('aria-label', on ? tr('정지') : tr('재생')); };
export function play() { if (!A.film || A.playing) return; if (A.cut) { closeChat(); $('pins').replaceChildren(); playing(true); return cutPlay(); } if (A.t >= A.film.duration - 2 / A.film.fps) A.t = 0; A.stop = null; if (A.range) { A.stop = A.range[1]; if (A.t < A.range[0] || A.t >= A.range[1] - 2 / A.film.fps) A.t = A.range[0]; } closeChat(); $('pins').replaceChildren(); playing(true); wall = performance.now(); requestAnimationFrame(tick); const l = order(), n = l[l.indexOf(A.scene) + 1]; if ($('all').checked && n) prepare(n).catch(() => {}); }
export function pause() { if (!A.playing) return; playing(false); if (!A.cut) A.t = Math.floor(A.t * A.film.fps + 1e-6) / A.film.fps; paint(); renderPanel(); }
export function seek(t) { A.t = clamp(Math.round(t * A.film.fps) / A.film.fps, 0, A.film.duration - 1 / A.film.fps); if (A.cut) { const c = A.cut; A.T = clamp(c.start + (A.t - c.from) / c.speed, c.start, c.end - 1 / A.film.fps); } const id = shot().id; if (id !== A.shown) { A.shown = id; A.key = 0; } nearestKey(); paint(); select(); renderPanel(); }
export function jump(d) { if (A.cut) return jumpCut(d); const f = A.film, i = f.shotAt(A.t) + d; if (i >= 0 && i < f.shots.length) seek(f.shots[i].start); else { const l = order(), n = l[l.indexOf(A.scene) + d]; if (n) open(n, d > 0 ? 0 : 1e9); } }
export function nearestKey() { const s = shot(), K = s.camera.keys ?? [], u = (A.t - s.start) / (s.end - s.start); A.key = K.reduce((b, k, i) => Math.abs(k.at - u) < Math.abs(K[b].at - u) ? i : b, 0); }

// ── 카메라 고치기. 패널과 말로 고르면 바로 저장하고, 화면에서 끌거나 휠을 돌린 것은 저장을 누를 때까지 바꿔 보기만 한다(draft.js).
//    바꿔 보는 중에는 패널과 말로 고른 것도 거기에 더해져 한 번에 저장된다.
let camTimer, camPending = null;
export function editCamera(change, label, now = false, tryOut = false) {
  const s = shot(); if (s.status === 'locked') { toast(tr('확정한 컷입니다. 장면 탭에서 확정을 풀면 고칠 수 있습니다'), true); return false; }
  const cam = clone(s.camera); cam.keys = cam.keys?.length ? cam.keys : [fullKey({})]; change(cam);
  if (tryOut || trying(s)) { clearTimeout(camTimer); camPending = null; hold(s, cam, label); lane(); paint(); return true; } if (A.draft) letGo(); s.camera = cam; lane(); paint();
  if (camPending && camPending.id !== s.id) flushCamera(); camPending = { id: s.id, dir: s.take ? 'takes' : 'shots', scene: A.scene, cam, label }; clearTimeout(camTimer); camTimer = setTimeout(flushCamera, now ? 0 : 350); return true;
}
export function flushCamera() { clearTimeout(camTimer); const p = camPending; camPending = null; if (p) return save([{ op: 'set', path: `scene/${p.scene}/${p.dir}/${p.id}/camera`, value: tidyCam(p.cam) }], p.label); }
const round = (v, n = 2) => +v.toFixed(n);
export const tidyCam = c => ({ ...c, keys: c.keys.map(k => { const o = { at: round(clamp(k.at ?? 0, 0, 1), 3), distance: round(clamp(k.distance, .1, 400)), azimuth: round(k.azimuth, 1), elevation: round(clamp(k.elevation, -88, 88), 1), lens: round(clamp(k.lens, 8, 300), 1) }; if (k.roll) o.roll = round(k.roll, 1); if (k.aim?.some(v => Math.abs(v) > .005)) o.aim = k.aim.map(v => round(v)); return o; }) });
export const camKey = () => { const K = shot().camera.keys ?? [{}]; return fullKey(K[Math.min(A.key, K.length - 1)]); };
export const setKey = (patch, label, tryOut) => editCamera(c => { c.keys = spread(c.keys, Math.min(A.key, c.keys.length - 1), patch); }, label, false, tryOut);
export function addKey() { const s = shot(), u = round(clamp((A.t - s.start) / (s.end - s.start - 1 / A.film.fps), 0, 1), 3); if (s.camera.keys.some(k => Math.abs(k.at - u) < .02)) return toast(tr('이 위치에 이미 키가 있습니다')); editCamera(c => { c.keys.push({ ...keyAt(c, u), at: u }); c.keys.sort((a, b) => a.at - b.at); A.key = c.keys.findIndex(k => k.at === u); }, tr('카메라 키 추가'), true); }

// ── 화면에서 끌기, 누르기, 확대
const ray = new THREE.Raycaster(), fingers = new Map(); let drag = null;
function hit(e) { const r = gl.domElement.getBoundingClientRect(); ray.far = 1e4; ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), A.free ? freeCam : A.film.cam); return ray; }
export function actorAt(e) { helpers.visible = false; const x = hit(e).intersectObjects(A.film.three.children, true).find(x => { if (!x.object.isMesh) return false; for (let o = x.object; o; o = o.parent) if (!o.visible) return false; return true; }); helpers.visible = true; let o = x?.object; while (o && o.userData.actor === undefined) o = o.parent; return { id: o?.userData.actor ?? null, point: x?.point.toArray() }; }
const cv = $('c');
cv.addEventListener('pointerdown', e => { if (!A.film || A.busy) return; cv.setPointerCapture(e.pointerId); fingers.set(e.pointerId, [e.clientX, e.clientY]); if (fingers.size > 1) { drag = { pinch: gap() }; return; }
  pause(); const p = actorAt(e); drag = { x: e.clientX, y: e.clientY, moved: 0, id: p.id, point: p.point, pan: e.button === 2 || e.shiftKey || e.button === 1, grab: A.free && p.id && p.id === A.pick ? ground(e) : null }; if (drag.grab) drag.from = A.film.at(A.film.byId.get(p.id), A.t).pos; });
const gap = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]); };
const ground = e => { const y = A.film.at(A.film.byId.get(A.pick), A.t).pos[1], v = new THREE.Vector3(); return hit(e).ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), v)?.toArray(); };
cv.addEventListener('pointermove', e => {
  if (!drag || !fingers.has(e.pointerId)) return; fingers.set(e.pointerId, [e.clientX, e.clientY]);
  if (drag.pinch) { if (fingers.size > 1) { const d = gap(); zoom(drag.pinch / d); drag.pinch = d; } return; }
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.moved += Math.abs(dx) + Math.abs(dy); drag.x = e.clientX; drag.y = e.clientY; if (drag.moved < 5) return; if (isOpen()) closeChat();
  if (drag.grab) { const g = ground(e); if (g) { drag.to = add(drag.from, sub(g, drag.grab)); A.film.byId.get(A.pick).group.position.set(...drag.to); gl.render(A.film.three, freeCam); } return; }
  const turnBy = k => ({ azimuth: k.azimuth - dx * .3, elevation: clamp(k.elevation + dy * .3, -88, 88) });
  const slide = k => { const s = k.distance * (A.free ? 1.2 : 36 / k.lens) / cv.clientWidth, a = k.azimuth * Math.PI / 180, x = -dx * s; return [x * Math.cos(a), dy * s, -x * Math.sin(a)]; };
  if (A.free) { const o = A.orbit; if (drag.pan) o.at = add(o.at, slide({ ...o, lens: 30 })); else Object.assign(o, turnBy(o)); paint(); }
  else { const k = camKey(); drag.pan ? setKey({ aim: add(k.aim, slide(k)) }, tr('화면 중심 옮기기'), true) : setKey(turnBy(k), tr('카메라 각도'), true); }
});
const release = guard(async e => { fingers.delete(e.pointerId); const d = drag; if (fingers.size) return; drag = null; if (!d || d.pinch) return renderPanel();
  if (d.moved < 5) { A.pick = d.id; A.spot = d.point ?? null; A.shelf = false; if (d.id && A.tab !== '노트') A.tab = '물체'; paint(); renderPanel(); if (d.point) { const v = $('view').getBoundingClientRect(); openAt([(e.clientX - v.left) / v.width, (e.clientY - v.top) / v.height]); } else closeChat(); } else if (d.to) await moveActor(A.pick, d.to); else renderPanel(); });
cv.addEventListener('pointerup', release); cv.addEventListener('pointercancel', e => { fingers.delete(e.pointerId); drag = null; }); cv.addEventListener('contextmenu', e => e.preventDefault());
const zoom = r => { if (A.free) { A.orbit.distance = clamp(A.orbit.distance * r, 1, 300); paint(); } else setKey({ distance: clamp(camKey().distance * r, .2, 300) }, tr('카메라 거리'), true); };
cv.addEventListener('wheel', e => { e.preventDefault(); if (!A.film || A.busy) return; pause(); zoom(Math.exp(clamp(e.deltaY, -60, 60) * .003)); clearTimeout(cv.w); cv.w = setTimeout(renderPanel, 400); }, { passive: false });

/** 배우를 고치는 주소. 세트에 속한 물건은 이 씬의 변경 값에만 적는다. */
export function actorPath(id) { const a = A.film.byId.get(id); return a.origin === 'set' ? at(`overrides/${id}`) : at(`actors/${a.item}`); }
export function rawActor(id) { const a = A.film.byId.get(id), s = S.scenes[A.scene]; return a.origin === 'set' ? { ...S.sets[s.set].items.find(i => i.id === a.item), ...s.overrides?.[a.item], ...s.overrides?.[id] } : s.actors.find(x => x.id === a.item); }
export const patchActor = (id, patch, label) => {
  const a = A.film.byId.get(id), s = S.scenes[A.scene], base = a.origin === 'set' ? s.overrides?.[id] ?? {} : rawActor(id), v = { ...clone(base), ...patch }; for (const k in v) if (v[k] === undefined) delete v[k];
  return save(a.origin === 'set' && !Object.keys(v).length ? [{ op: 'remove', path: actorPath(id) }] : [{ op: 'set', path: actorPath(id), value: v }], label);
};
export const nearKey = a => a.keys?.length ? a.keys.reduce((b, k, i) => Math.abs(k.t - A.t) < Math.abs(a.keys[b].t - A.t) ? i : b, 0) : -1;
export async function moveActor(id, pos) {
  const a = A.film.byId.get(id), raw = rawActor(id); pos = pos.map(v => round(v));
  if (raw.fly?.length) { // 나는 배우: 가장 가까운 비행 키를 끈 만큼 옮긴다. at 키는 큰 길 기준으로 바꿔 더한다
    const fly = clone(raw.fly), k = fly[nearKey({ keys: fly })], now = a.track.pos(A.t), d = pos.map((v, i) => v - now[i]), c = k.at && A.film.course?.at(k.t);
    if (c) k.at = [c.dir, c.up, c.right].map((w, i) => round(k.at[i] + w.x * d[0] + w.y * d[1] + w.z * d[2])); else k.pos = k.pos.map((v, i) => round(v + d[i])); return patchActor(id, { fly }, tr`${id} ${k.t}초 위치`);
  }
  if (a.track.keys.length > 1) { const keys = clone(raw.keys), i = nearKey(raw); keys[i].pos = pos; return patchActor(id, { keys }, tr`${id} ${keys[i].t}초 위치`); }
  if (raw.repeat?.count > 1 && a.origin === 'scene' && id !== a.item) return toast(tr('묶음으로 놓은 물체는 첫 번째 것을 옮기면 함께 움직입니다'), true);
  return patchActor(id, raw.keys ? { keys: [{ ...raw.keys[0], pos }] } : { pos }, tr`${id} 옮기기`);
}

// ── 타임라인
const thumbs = new Map();
export function timeline() {
  if (A.cut || A.board) return;
  const f = A.film, pc = t => `${t / f.duration * 100}%`, r = $('ruler'), w = r.clientWidth, d = devicePixelRatio; r.width = w * d; r.height = 18 * d; const g = r.getContext('2d'); g.scale(d, d); g.fillStyle = '#a2a6ac'; g.font = '11px system-ui';
  const every = [1, 2, 5, 10, 30].find(s => s / f.duration * w > 46) ?? 60; for (let t = 0; t <= f.duration; t += every) { const x = t / f.duration * w; g.fillRect(x, 12, 1, 6); g.fillText(`${t}`, x + 3, 12); }
  const pic = s => { const p = reelPic(A.scene, (s.start + s.end) / 2) ?? thumbs.get(thumbKey(s)); return p ? `background-image:linear-gradient(#0004,#0002),url(${p})` : ''; };
  $('shots').replaceChildren(...f.shots.flatMap((s, i) => [
    h('div', { class: `shot ${s.status === 'locked' ? 'locked' : ''}`, 'data-id': s.id, title: s.action ?? '', style: `left:${pc(s.start)};width:${pc(s.end - s.start)};${pic(s)}` }, tr`${i + 1}  ${(s.end - s.start).toFixed(1)}초`, strips(A.scene, s.start, s.end)),
    h('div', { class: 'cut', style: `left:${pc(s.end)}${i === f.shots.length - 1 ? ';margin-left:-14px' : ''}`, 'data-cut': i, title: tr('끌어서 컷 길이 바꾸기') })]));
  $('marks').replaceChildren(...(S.scenes[A.scene].events ?? []).map(e => h('button', { class: 'mark event', style: `left:${pc(e.t)}`, title: tr`${e.type === 'blast' ? tr('폭발') : tr('밀기')} ${e.t}초`, onclick: () => seek(e.t) })),
    ...S.notes.filter(n => n.scene === A.scene && n.status !== 'done').map(n => h('button', { class: `mark ${n.range ? 'span' : ''}`, style: `left:${pc(Math.min(n.t, f.duration))}${n.range ? `;width:${pc(Math.min(n.range[1], f.duration) - n.range[0])}` : ''}`, title: n.text || tr('녹음'), onclick: () => { A.tab = '노트'; visit(n); } })));
  lane(); select(); drawRange(); sceneWave(); clearTimeout(timeline.w); timeline.w = setTimeout(makeThumbs, 500);
}
const thumbKey = s => `${A.film.fingerprint}|${A.scene}|${essenceId()}|${JSON.stringify(s.camera)}|${s.start}|${s.end}|${s.figures ?? ''}`;
let essenceSeen = [null, 0]; const essenceId = () => { if (essenceSeen[0] !== A.film) essenceSeen = [A.film, essenceSeen[1] + 1]; return essenceSeen[1]; };
function makeThumbs() { // 놀고 있을 때 컷마다 작은 그림을 한 장씩 만든다
  if (A.playing || A.busy || A.cut || drag) return; const f = A.film, s = f.shots.find(s => !thumbs.has(thumbKey(s))); if (!s) return;
  const c = document.createElement('canvas'); c.width = 240; c.height = 240 * S.film.height / S.film.width; f.three.remove(helpers, box); f.pose((s.start + s.end) / 2); gl.render(f.three, f.cam); c.getContext('2d').drawImage(gl.domElement, 0, 0, c.width, c.height);
  if (thumbs.size > 120) thumbs.clear(); thumbs.set(thumbKey(s), c.toDataURL('image/jpeg', .7)); paint(); const e = $('shots').querySelector(`[data-id="${s.id}"]`); if (e && !reelPic(A.scene, (s.start + s.end) / 2)) e.style.backgroundImage = `linear-gradient(#0004,#0002),url(${thumbs.get(thumbKey(s))})`; timeline.w = setTimeout(makeThumbs, 60);
}
function select() { const s = shot(); for (const e of $('shots').children) e.classList.toggle('now', e.dataset.id === s?.id); keyMarks(); }
export const renderKeys = () => { keyMarks(); paint(); renderPanel(); };
function drawRange() { const r = A.range, e = $('range'); e.hidden = !r; if (r) { e.style.left = `${r[0] / A.film.duration * 100}%`; e.style.width = `${(r[1] - r[0]) / A.film.duration * 100}%`; e.textContent = tr`${r[0].toFixed(1)}~${r[1].toFixed(1)}초`; } }
/** 구간 고르기. 노트와 AI에게 이 구간이 전달된다. */
export function setRange(r, keep) { if (r) { const f = A.film, q = v => clamp(Math.round(v * f.fps) / f.fps, 0, f.duration), [a, b] = r.map(q).sort((x, y) => x - y); r = b - a >= 2 / f.fps ? [+a.toFixed(3), +b.toFixed(3)] : null; } A.range = r; drawRange(); if (keep) chips(); else { if (!r && isOpen()) closeChat(); chat(); } }
{ // 눈금을 끌면 재생 위치, 컷 띠를 끌면 구간, 컷 경계를 끌면 컷 길이
  const l = $('line'); let mode = null; const time = e => { const r = l.getBoundingClientRect(); return clamp((e.clientX - r.left) / r.width, 0, 1) * A.film.duration; };
  l.addEventListener('pointerdown', e => { if (!A.film || e.target.classList.contains('mark')) return; pause(); l.setPointerCapture(e.pointerId); const i = e.target.dataset.cut, ck = e.target.dataset.ck?.split('/').map(Number);
    if (ck) { goKey(...ck); mode = { ck, x: e.clientX, el: e.target }; return; }
    if (i !== undefined) { if (A.film.shots[i].status === 'locked') return toast(tr('확정한 컷입니다'), true); mode = { i: +i, x: e.clientX, end: A.film.shots[i].end, scale: A.film.duration / l.clientWidth }; }
    else if (e.target.id === 'ruler') { mode = { scrub: true }; seek(time(e)); } else mode = { from: time(e), x: e.clientX }; });
  const m0 = e => !mode.on && !(mode.on = Math.abs(e.clientX - mode.x) > 3); // 살짝 스친 것은 끈 것으로 치지 않는다
  l.addEventListener('pointermove', e => { if (!mode) return; if (mode.scrub) return seek(time(e));
    if (mode.ck) { if (!mode.on && Math.abs(e.clientX - mode.x) < 5) return; const f = A.film, s = f.shots[mode.ck[0]], K = keysOf(s), j = mode.ck[1]; if (s.status === 'locked') return toast(tr('확정한 컷입니다'), true); mode.on = true; mode.at = clamp((time(e) - s.start) / (s.end - s.start - 1 / f.fps), j ? K[j - 1].at + .03 : 0, K[j + 1] ? K[j + 1].at - .03 : 1); mode.el.style.left = `${(s.start + (s.end - s.start - 1 / f.fps) * mode.at) / f.duration * 100}%`; $('time').textContent = tr`키 ${j + 1} · ${(s.start + (s.end - s.start) * mode.at).toFixed(2)}초`; return; }
    if (mode.from !== undefined) { if (Math.abs(e.clientX - mode.x) > 6 || mode.on) { if (!mode.on) { mode.on = true; closeChat(); A.spot = null; } setRange([mode.from, time(e)], true); } return; }
    if (m0(e)) return; const S0 = A.film.shots, lo = S0[mode.i].start + .2, hi = S0[mode.i + 1] ? S0[mode.i + 1].end - .2 : 600; mode.to = +clamp(mode.end + (e.clientX - mode.x) * mode.scale, lo, hi).toFixed(2); $('time').textContent = tr`${mode.i + 1}번 컷 끝 ${mode.to}초`; const el = l.querySelector(`[data-cut="${mode.i}"]`); el.style.left = `${mode.to / A.film.duration * 100}%`; });
  l.addEventListener('pointerup', e => { const m = mode; mode = null; if (!m || m.scrub) return;
    if (m.ck) { if (m.on && editCamera(c => { c.keys[m.ck[1]].at = +m.at.toFixed(3); }, tr('카메라 키 시각'), true)) goKey(...m.ck); return; }
    if (m.from !== undefined) { const t = time(e); if (m.on && A.range) { if (A.tab === '영상') return picked(); seek(A.range[0]); const r = l.getBoundingClientRect(), v = $('view').getBoundingClientRect(); return openAt([(r.left + (A.range[0] + A.range[1]) / 2 / A.film.duration * r.width - 220 - v.left) / v.width, 1]); } if (A.range && (t < A.range[0] || t > A.range[1])) setRange(null); else if (isOpen()) closeChat(); return seek(t); }
    if (m.to && m.to !== m.end) save([{ op: 'set', path: at(`shots/${A.film.shots[m.i].id}/end`), value: m.to }], tr`${m.i + 1}번 컷 길이`); });
  l.addEventListener('pointercancel', () => { mode = null; });
}

// ── 말과 글
export function context() { const s = shot(), c = A.film.camera(A.t), k = c.key; return { scene: A.scene, shot: s.id, t: +A.t.toFixed(3), camera: { eye: c.eye.map(v => round(v)), look: c.look.map(v => round(v)), distance: round(k.distance), azimuth: round(k.azimuth, 1), elevation: round(k.elevation, 1), lens: round(k.lens, 1) }, object: A.pick ?? undefined, point: A.spot?.map(v => round(v)), range: A.range ?? undefined, cut: A.cut ? { t: +A.T.toFixed(3), clip: A.cut.id, 층: A.cut.over ? tr('B롤') : tr('본편'), 고른_것: A.clip && A.clip !== A.cut.id ? A.clip : undefined } : undefined }; }
export const snapshot = () => { const d = A.range ? frames(A.film, moments(A.film, ...A.range), { object: A.pick }) : frames(A.film, [A.t], { point: A.spot }); paint(); return d; };
const heard = (...x) => $('heard').replaceChildren(...x);
export const say = guard(async (text, extra = {}, force = null) => {
  text = text.trim(); if (!text && !extra.audio) return; pause();
  let cmd = force === 'note' ? null : parse(text, { aspect: S.film.width / S.film.height, who: A.film.byId.get([shot().camera.target].flat()[0])?.def.kind }); if (force === 'request' && !['undo', 'redo'].includes(cmd?.do)) cmd = null;
  if (cmd && cmd.do !== 'note') {
    const run = { undo: () => back(true), redo: () => back(false), play, pause, next: () => jump(1), prev: () => jump(-1), goto: () => { if (A.cut) return jumpCut(cmd.n, true); const s = A.film.shots[cmd.n - 1]; if (s) seek(s.start); else toast(tr`${cmd.n}번 컷이 없습니다`, true); }, lock: () => save([{ op: 'set', path: inShot(shot(), 'status'), value: 'locked' }], tr('컷 확정')), camera: () => { if (editCamera(cmd.camera, tr`말: ${cmd.label}`, true)) renderPanel(); } }[cmd.do];
    heard('“', h('b', {}, text), `” → ${cmd.label}`, cmd.do === 'camera' ? h('button', { onclick: () => back(true) }, tr('되돌리기')) : ''); return run();
  }
  const kind = force ?? (cmd?.do === 'note' ? 'note' : S.demo || S.editors.length ? 'request' : 'note'), n = (await flushCamera(), kind === 'request' && letGo(), await addNote({ ...(extra.at ?? context()), text, still: snapshot(), audio: extra.audio, kind }));
  if (!extra.quiet) { heard('“', h('b', {}, text || tr('녹음')), kind === 'request' ? `” → ${S.demo ? tr('체험 페이지라 노트로만 남겼습니다') : tr('AI가 고치는 중')}` : tr('” → 노트로 남겼습니다')); A.tab = '노트'; } renderPanel(); timeline(); pins(); return n;
});
export const back = guard(async b => { if (b && A.draft) return revert(); flushCamera(); const r = await step(b); toast(`${b ? tr('되돌림') : tr('다시 실행')}: ${r.label}`); await refresh(); });

let rec = null;
const consent = () => voice.engine() || !voice.browserVoice() ? true : new Promise(ok => { const done = v => { heard(); ok(v); }; heard(tr('이 Mac에 받아쓰기 도구가 없습니다. 브라우저 받아쓰기는 녹음을 외부(예: Google)로 보낼 수 있습니다.'), h('button', { onclick: () => { voice.allowBrowser(); done(true); } }, tr('브라우저 받아쓰기 쓰기')), h('button', { onclick: () => done(true) }, tr('녹음만 남기기'))); });
const microphone = watching => guard(async () => {
  const b = $(watching ? 'watch' : 'mic');
  if (rec) { if (rec.b !== b || rec.ending) return; rec.ending = true; const r = rec; pause(); b.classList.remove('rec'); b.lastChild.textContent = tr('받아쓰는 중'); let out; try { out = await r.r.stop(); } finally { rec = null; A.watching = false; b.lastChild.textContent = r.name; }
    if (out.error) toast(out.error, true);
    if (!watching) { $('words').value = ''; return out.text ? say(out.text, { audio: out.audio, at: r.at }) : say('', { audio: out.audio, at: r.at }, 'note'); }
    if (!out.segments.length) return say('', { audio: out.audio, at: r.at }, 'note');
    for (const s of out.segments) { if (r.at.cut) { await goCut(r.at.cut.t + s.from); await say(s.text, {}, 'note'); continue; } const t = clamp(r.at.t + s.from, 0, A.film.duration - 1 / A.film.fps); A.t = Math.round(t * A.film.fps) / A.film.fps; await say(s.text, {}, 'note'); } // 말을 시작한 순간의 컷에 붙인다
    return heard(tr`노트 ${out.segments.length}개를 말한 순간의 컷에 붙였습니다. 노트 탭에서 한 번에 적용할 수 있습니다.`); }
  if (!voice.canRecord()) return toast(tr('이 화면에서는 마이크를 쓸 수 없습니다. 글로 적어 주세요'), true);
  pause(); await consent(); const at0 = context(), name = b.lastChild.textContent; rec = { b, at: at0, name }; try { rec.r = await voice.record(t => heard('… ', t), watching); } catch { rec = null; throw new Error(tr('마이크를 켜지 못했습니다. 브라우저의 마이크 권한을 확인해 주세요')); }
  b.classList.add('rec'); b.lastChild.textContent = tr('끝내기'); if (watching) { A.watching = true; play(); } });
$('mic').onclick = microphone(false); $('watch').onclick = microphone(true);
$('say').onsubmit = e => { e.preventDefault(); const w = $('words'); say(w.value); w.value = ''; };
$('memo').onclick = () => { const w = $('words'); if (w.value.trim()) say(w.value, {}, 'note'); w.value = ''; };

// ── 머리글, 단축키
export function header() {
  $('film-name').textContent = S.film.title; soundBar(); reelBar(); $('history').hidden = S.demo;
  $('editor').replaceChildren(...(S.editors.length ? S.editors.map(e => h('option', { value: e.id, selected: e.id === S.editor }, e.label)) : [h('option', {}, S.demo ? tr('체험판') : tr('없음'))])); $('editor').disabled = !S.editors.length;
  $('undo').disabled = !S.history.undo; $('redo').disabled = !S.history.redo; $('undo').title = S.history.undo ? tr`되돌리기: ${S.history.undo}` : tr('되돌리기');
}
$('editor').onchange = guard(async e => { S.editor = e.target.value; await call('/api/editor', { editor: S.editor }); toast(tr`다음 수정부터 ${e.target.selectedOptions[0].textContent}가 처리합니다`); });
$('undo').onclick = () => back(true); $('redo').onclick = () => back(false); $('play').onclick = () => A.playing ? pause() : play(); $('prev').onclick = () => jump(-1); $('next').onclick = () => jump(1);
export const setFree = on => { A.free = on; $('v-free').setAttribute('aria-pressed', on); $('v-shot').setAttribute('aria-pressed', !on); if (on) { const c = A.film.camera(A.t); const P = track(A.film, shot()).path.flatMap(p => [p.eye, len(sub(p.look, p.eye)) < 25 ? p.look : p.eye]), lo = [0, 1, 2].map(i => Math.min(...P.map(p => p[i]))), hi = [0, 1, 2].map(i => Math.max(...P.map(p => p[i]))); A.orbit.at = lo.map((v, i) => i === 1 ? .5 : (v + hi[i]) / 2); A.orbit.distance = clamp(len(sub(hi, lo)) * 1.7, 9, 90); A.orbit.elevation = 58; A.orbit.azimuth = toSphere(sub(c.eye, c.look)).azimuth + 12; } paint(); };
/** 씬 만들기와 편집본 사이를 오간다. */
export const setMode = async to => {
  const now = A.board ? 'flow' : A.cut ? 'cut' : 'scene'; if (to === now) return; const on = to === 'cut'; if (on && !S.demo && !S.cuts) throw new Error(tr('스튜디오가 업데이트되었습니다. 켜 둔 스튜디오 창을 닫고 Start.command를 다시 열어 주세요')); pause(); await flushCamera(); letGo(); closeChat(); setRange(null); A.free && setFree(false); A.pick = A.spot = null;
  A.board = false; if (on) { A.tab = '편집'; await goCut(null, true); } else { const f = A.film; f.forced = null; A.cut = A.clip = null; if (to === 'flow') A.tab = '작품'; else if (now === 'flow' || A.tab === '편집') A.tab = '카메라'; A.board = to === 'flow'; A.t = Math.floor(A.t * f.fps + 1e-6) / f.fps; mode(); await open(A.scene, A.t); }
};
export const mode = () => { const on = !!A.cut, flow = A.board; $('board').hidden = !flow; for (const id of ['views', 'bar']) $(id).hidden = flow; $('line').hidden = on || flow; $('cutline').hidden = $('cuttools').hidden = !on; $('all').parentElement.hidden = $('v-cams').hidden = on; };
for (const m of ['flow', 'cut']) $(`m-${m}`).onclick = guard(() => setMode(m)); cutSetup(); flowSetup(); soundSetup(); laneSetup(); filmsSetup();
reelSetup(); mapSetup(); $('v-free').onclick = () => setFree(true); $('v-shot').onclick = () => setFree(false);
addEventListener('keydown', e => {
  if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) && e.target.type !== 'range' && e.target.type !== 'checkbox') return; const k = e.key.toLowerCase();
  if ((e.metaKey || e.ctrlKey) && k === 'z') { e.preventDefault(); return back(!e.shiftKey); } if (e.metaKey || e.ctrlKey || e.altKey || !A.film) return;
  if (k === '?') return help(); if (k === '\\') return toggleSide(); if (document.querySelector('dialog[open]')) return; if (A.cut && cutKeys(k, e)) return e.preventDefault(); if (k >= '1' && k <= '3') return guard(setMode)(['flow', 'scene', 'cut'][k - 1]); if (A.board) return; const f = { e: guard(() => setMode(A.cut ? 'scene' : 'cut')), ' ': () => A.playing ? pause() : play(), arrowleft: () => { pause(); seek(A.t - (e.shiftKey ? 10 : 1) / A.film.fps); }, arrowright: () => { pause(); seek(A.t + (e.shiftKey ? 10 : 1) / A.film.fps); }, '[': () => jump(-1), ']': () => jump(1), k: addKey, h: () => toggleOut('내역'), g: () => toggleOut('영상'), enter: () => { if (A.draft) return keep(); if (!isOpen()) openAt([.5, .6]); }, f: () => setFree(!A.free), m: () => $('v-map').click(), c: () => $('v-cams').hidden || $('v-cams').click(), v: toggleRef, b: flipReel, r: () => $('mic').click(), escape: () => { if (isOpen()) return closeChat(); if (A.draft) return revert(); A.pick = A.spot = null; setRange(null); paint(); renderPanel(); } }[k];
  if (f && !(e.target.type === 'range' && k.startsWith('arrow')) && !(e.target.tagName === 'BUTTON' && k === ' ')) { e.preventDefault(); f(); } });
new ResizeObserver(() => { if (A.film && !A.busy) { layout(); paint(); timeline(); } }).observe($('view'));
dress(); fillIcons(); $('export').onclick = () => toggleOut('내보내기'); $('history').onclick = () => toggleOut('내역'); $('takes').hidden = S.demo; $('takes').onclick = () => toggleOut('영상'); sideSetup();

// 새로 고쳐도 보던 자리로 돌아온다
addEventListener('pagehide', () => { if (A.film) sessionStorage.setItem('here', JSON.stringify({ film: S.id, scene: A.scene, t: A.t, T: A.T, mode: A.board ? 'flow' : A.cut ? 'cut' : 'scene', tab: A.tab, pick: A.pick, draft: A.draft })); });
async function back0() {
  let p = null; try { p = JSON.parse(sessionStorage.getItem('here')); } catch { /* 처음 */ } if (!p || p.film !== S.id || !order().includes(p.scene)) return open(order()[0]); A.draft = p.draft?.scene === p.scene ? p.draft : null;
  await open(p.scene, p.t); if (p.mode === 'scene') seek(p.t); else await setMode(p.mode); if (p.mode === 'cut') await goCut(p.T); if (A.film.byId.has(p.pick)) A.pick = p.pick; A.tab = p.tab; paint(); renderPanel();
}
guard(async () => { await load(); header(); if (S.demo) { $('saved').textContent = tr('체험판 · 고친 내용은 저장되지 않습니다'); $('mic').hidden = $('watch').hidden = true; } A.shown = null; await back0(); welcome(); if (!S.demo) connect(); window.studio = { A, S, setMode, goCut, say, parse, open, seek, prepare, look, setRange, films, heard: audible }; if (location.hash === '#selftest' && !S.demo) (await import('./selftest.js')).run(); })();
