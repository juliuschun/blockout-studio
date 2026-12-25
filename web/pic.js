// 고르기 전에 결과를 보여 주는 작은 그림. 지금 장면을 다른 구도로 찍거나, 보관함의 물건 하나를 찍는다.
import { called, tr } from './lang.js';
import { A, h, paint } from './app.js';
import { S, clone } from './store.js';
import { compile, extent } from './engine/scene.js';
import { distanceFor } from './engine/camera.js';

const cache = new Map(), ids = new WeakMap(); let queue = [], next = 0, timer;
export const idOf = o => { if (!ids.has(o)) ids.set(o, ++next); return ids.get(o); };
/** 그림이 들어갈 자리. 그리는 일은 화면이 놀고 있을 때 한 장씩 한다. */
export function pic(key, make, cls = '') {
  const url = cache.get(key), e = h('span', { class: `pic ${cls}`, style: url ? `background-image:url(${url})` : '' }); if (!url) { queue.push({ key, make, e }); clearTimeout(timer); timer = setTimeout(work, 60); } return e;
}
async function work() {
  queue = queue.filter(q => q.e.isConnected); if (!queue.length) return; if (A.playing || A.busy || A.previewing || document.body.classList.contains('dragging')) { timer = setTimeout(work, 300); return; }
  const q = queue.shift(); let url = cache.get(q.key); try { url ??= await q.make(); } catch (e) { console.warn(e); } if (url) { if (cache.size > 500) cache.clear(); cache.set(q.key, url); if (q.e.isConnected) q.e.style.backgroundImage = `url(${url})`; } timer = setTimeout(work, 12);
}
const copy = (w, hh, type = 'image/jpeg') => { const c = document.createElement('canvas'); c.width = w; c.height = hh; c.getContext('2d').drawImage(A.gl.domElement, 0, 0, w, hh); return c.toDataURL(type, .75); };

/** 지금 장면의 t초를 이 컷 값(카메라만 바꾼 것)으로 찍은 그림. */
export function shotPic(s, t, cls) {
  const f = A.film; return pic(`s${idOf(f)}|${s.id}|${s.start}|${s.end}|${t.toFixed(3)}|${JSON.stringify(s.camera)}`, () => {
    if (f !== A.film) return null; const held = f.forced; f.forced = s; try { f.pose(t); f.veil.visible = false; A.gl.render(f.three, f.cam); return copy(240, Math.round(240 * f.height / f.width)); } finally { f.forced = held; paint(); }
  }, cls);
}
/** 자산 하나의 모습. pose를 주면 그 자세. */
export function assetPic(def, { color, pose, own, motion, cls = '' } = {}) {
  return pic(`a|${JSON.stringify([def, color, pose, motion, S.film.figures, own])}`, async () => {
    const [l, tall, w] = extent(def), person = def.kind === 'person', low = ['lie', 'prone', 'sit-floor', 'crawl'].includes(pose), size = motion ? 2.7 : person ? (low ? 1.9 : pose === 'hands-up' ? 2.6 : 1.95) : Math.max(tall + .32 * Math.hypot(l, w), Math.hypot(l, w) * .78, .2), a = { ...clone(def), color: color ?? def.color, id: 'x' };
    const f = await compile({ id: 'pic', set: 'p', poses: own && [own], actors: [{ id: 'a', asset: 'x', ...(pose ? { keys: [{ t: 0, pos: [0, 0, 0], yaw: 0, pose }] } : {}), ...(motion ? { motions: [{ t: 0, use: motion }] } : {}) }], shots: [{ id: 's', end: motion ? 62 : 1, camera: { target: motion ? 'a' : [0, person ? (low ? .4 : pose === 'hands-up' ? 1.15 : .9) : tall / 2, 0], move: 'pan', keys: [{ at: 0, distance: distanceFor(size * 1.12, 50, 16 / 9), azimuth: person ? 62 : 40, elevation: person ? 6 : 18, lens: 50 }] } }] }, { sets: { p: { items: [], light: { preset: 'day' }, ground: { color: '#5a6068' } } }, assets: { x: a }, motions: S.motions }, { width: 16, height: 9, figures: S.film.figures });
    try { f.three.background.set('#5a6068'); f.three.fog = null; f.pose(motion ? Math.min(9, S.motions[motion].seconds * .42) : .5); A.gl.render(f.three, f.cam); const g = A.gl.domElement, c = document.createElement('canvas'), n = 120, side = g.height; c.width = c.height = n; c.getContext('2d').drawImage(g, (g.width - side) / 2, 0, side, side, 0, 0, n, n); return c.toDataURL('image/jpeg', .8); } finally { f.dispose(); paint(); }
  }, `square ${cls}`);
}

// ── 이름. 내부 이름 대신 사람이 부르는 이름을 쓴다.
const PART = { walk: tr('인도'), crosswalk: tr('횡단보도'), lane: tr('차선'), road: tr('도로'), wall: tr('벽'), rug: tr('러그'), roof: tr('옥상 바닥'), parapet: tr('난간'), 'stair-house': tr('계단실'), vent: tr('환기구'), beacon: tr('경고등'), tower: tr('탑'), floor: tr('바닥'), ceiling: tr('천장') }, names = new WeakMap();
export function nameOf(id, f = A.film) {
  if (!names.has(f)) { const m = new Map(), n = {}; const base = a => called(a.def.name) ?? PART[a.item] ?? PART[a.item.replace(/-[a-z0-9]+$/, '')] ?? a.item, all = f.actors.map(a => [a.id, base(a)]), count = {}; for (const [, b] of all) count[b] = (count[b] ?? 0) + 1; for (const [i, b] of all) { n[b] = (n[b] ?? 0) + 1; m.set(i, count[b] > 1 ? `${b} ${n[b]}` : b); } names.set(f, m); }
  return names.get(f).get(id) ?? id;
}

// ── 움직임 미리보기. 저장하지 않고 화면에서 한 번 돌려 본다.
let run = 0;
export function preview(s, label) {
  const f = A.film, mine = ++run; if (A.playing || A.busy || A.free || A.board) return; const span = s.end - s.start, long = Math.min(2.2, Math.max(1.2, span)) * 1000, from = performance.now(), hud = document.getElementById('hud'); A.previewing = true; document.body.classList.add('previewing');
  const tick = now => { if (mine !== run || f !== A.film || A.playing) return; const u = Math.min(1, Math.max(0, now - from) / long), held = f.forced; f.forced = s; f.pose(s.start + (span - 1 / f.fps) * u); A.gl.render(f.three, f.cam); f.forced = held; hud.textContent = tr`미리보기: ${label} · 누르면 적용됩니다`; if (u < 1) requestAnimationFrame(tick); else setTimeout(() => mine === run && unpreview(), 500); }; requestAnimationFrame(tick);
}
export function unpreview() { run++; if (!A.previewing) return; A.previewing = false; document.body.classList.remove('previewing'); paint(); }
