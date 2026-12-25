// 타임라인에서 블로킹 자리에 AI 영상을 보여 준다. 영상은 만든 영상(takes)의 씬 시각을 그대로 따른다.
// 고른 영상이 먼저, 고른 것이 없으면 가장 나중 것. 영상이 없는 구간과 다른 앵글 B롤은 블로킹으로 보인다.
import { tr } from './lang.js';
import { A, $, h, order, paint, setFree, timeline } from './app.js';
import { S } from './store.js';
import { icon } from './icons.js';
import { chase } from './sound.js';
import { draw as drawCut, filmClips } from './cut.js';

let on = localStorage.getItem('reel') === '1';
const file = t => `/ai/${S.id}/${t.id}.view.mp4`, ready = () => S.demo ? [] : (S.takes ?? []).filter(t => t.status === 'done' && !t.hidden);
/** 씬의 t초에 보일 영상. */
export function takeAt(scene, t) {
  const rank = x => [x.picked ? 1 : 0, x.picked === true ? 1 : x.picked || 0, x.time ?? 0], best = (a, b) => { const p = rank(a), q = rank(b), i = p.findIndex((v, k) => v !== q[k]); return i < 0 || p[i] > q[i] ? a : b; };
  const all = ready().filter(x => x.scene === scene && t >= x.from - 1e-3 && t < x.to - 1e-3); return all.length ? all.reduce(best) : null;
}
export const reelOn = () => on && ready().length > 0;

// ── 재생. 영상이 바뀔 때 끊기지 않게 다음 것을 미리 열어 둔다.
const slots = new Map(); let shown = null;
function slot(key, t) {
  let v = slots.get(key); if (v) { slots.delete(key); slots.set(key, v); return v; }
  v = h('video', { playsInline: true, preload: 'auto', src: file(t) }); v.muted = true; v.hidden = true; const again = () => { if (!A.playing && v === shown || !shown) paint(); else if (v !== shown) aim(v); }; v.onloadeddata = again; v.onseeked = again; $('reel').append(v); slots.set(key, v);
  return v;
}
/** 멈춘 영상을 want초의 그림에 맞춘다. */
function aim(v) { if (!v.paused) v.pause(); const w = Math.max(0, Math.min(v.want + .005, (v.duration || 1e9) - .03)); if (v.readyState > 0 && !v.seeking && Math.abs(v.currentTime - w) > .01) v.currentTime = w; }
/** 이어지는 컷들은 한 영상을 끊지 않고 튼다. 그 묶음의 이름. */
function runKey(t, c) {
  if (!c) return `${t.id}@`; if (c.over) return `${t.id}@${c.id}`; const l = filmClips(); let i = l.findIndex(x => x.id === c.id);
  while (i > 0 && l[i - 1].scene === l[i].scene && l[i - 1].speed === l[i].speed && Math.abs(l[i - 1].to - l[i].from) < .002 && l[i].from > t.from + 1e-3) i--; return `${t.id}@${l[i]?.id ?? c.id}`;
}
/** 지금 다음에 올 영상. { key, t, want } */
function upcoming(key) {
  const starts = (scene, a, b) => [a, ...ready().filter(x => x.scene === scene && x.from > a && x.from < b).map(x => x.from).sort((x, y) => x - y)];
  if (A.cut) { const l = filmClips(), i = l.findIndex(c => c.id === (A.cut.over ? A.cut.on : A.cut.id)); for (const c of l.slice(Math.max(0, i), i + 12)) for (const a of starts(c.scene, c.id === A.cut.id ? A.t : c.from, c.to)) { const t = takeAt(c.scene, a), k = t && runKey(t, c); if (t && k !== key) return { key: k, t, want: a - t.from }; } return null; }
  for (const a of starts(A.scene, A.t, A.film.duration)) { const t = takeAt(A.scene, a); if (t && runKey(t) !== key) return { key: runKey(t), t, want: a - t.from }; }
  const n = $('all').checked && order()[order().indexOf(A.scene) + 1], t = n && takeAt(n, 0); return t ? { key: runKey(t), t, want: 0 - t.from } : null;
}
/** 화면을 그릴 때마다 부른다. 영상이 화면을 덮고 있으면 true. */
export function reelPaint() {
  const box = $('reel'), t = reelOn() && !A.free && !A.board && !A.cut?.src.take && A.film ? takeAt(A.scene, A.t) : null; $('view').classList.toggle('ai', !!t);
  if (!t) { shown = null; for (const v of slots.values()) { v.hidden = true; v.pause(); } if (!reelOn()) { for (const v of slots.values()) drop(v); slots.clear(); } box.hidden = true; if (reelOn() && A.playing) warm(null); return false; }
  const key = runKey(t, A.cut), v = slot(key, t); v.want = A.t - t.from; const rate = A.cut?.speed ?? 1;
  if (A.playing) chase(v, Math.min(v.want, (v.duration || 1e9) - .03), rate, performance.now()); else aim(v);
  for (const x of slots.values()) if (x !== v) { x.hidden = true; if (!x.paused) x.pause(); }
  if (v.readyState >= 2 && (!v.seeking || v === shown)) { shown = v; v.hidden = false; } const c = $('c'); box.hidden = v.hidden; box.style.width = c.style.width; box.style.height = c.style.height; warm(key); return !v.hidden;
}
function warm(key) { const n = upcoming(key); if (n) { const v = slot(n.key, n.t); v.want = Math.max(0, n.want); aim(v); } for (const [k, v] of [...slots]) { if (slots.size <= 3) break; if (k !== key && k !== n?.key) { drop(v); slots.delete(k); } } }
function drop(v) { v.onloadeddata = v.onseeked = null; v.pause(); v.removeAttribute('src'); v.load(); v.remove(); }
/** 화면 왼쪽 위에 적을 말. */
export function reelSays() { if (!reelOn() || A.free) return ''; const t = !A.cut?.src.take && takeAt(A.scene, A.t); return t ? `${tr('AI 영상')} · ${t.name ?? tr`${t.resolution} ${(A.t - t.from).toFixed(1)}초`}  ·  ` : `${tr('AI 영상이 없는 구간이라 블로킹')}  ·  `; }

// ── 타임라인
/** 컷 띠 아래쪽에 AI 영상이 있는 만큼 줄을 긋는다. */
export function strips(scene, a, b) {
  return ready().filter(t => t.scene === scene && t.to > a && t.from < b).map(t => { const x = Math.max(a, t.from), y = Math.min(b, t.to); return h('u', { style: `left:${(x - a) / (b - a) * 100}%;width:${(y - x) / (b - a) * 100}%` }); });
}
const pics = new Map(), queue = []; let busy = false;
/** 띠에 깔 영상의 한 장면. 없으면 만들어서 다시 그린다. */
export function reelPic(scene, t) {
  if (!reelOn()) return null; const k = takeAt(scene, t); if (!k) return null; const key = `${k.id}|${(t - k.from).toFixed(2)}`; if (pics.has(key)) return pics.get(key);
  if (!queue.some(q => q.key === key)) queue.push({ key, t: k, at: t - k.from }); draw1(); return null;
}
async function draw1() {
  if (busy) return; busy = true; let v = null, id = null, made = 0;
  try {
    while (queue.length) {
      if (A.playing || A.busy) { await new Promise(r => setTimeout(r, 500)); continue; } const q = queue.shift(); if (id !== q.t.id) { if (v) drop(v); v = still(q.t); id = q.t.id; }
      if (!await seek(v, q.at)) { pics.set(q.key, null); continue; } const c = document.createElement('canvas'); c.width = 240; c.height = Math.round(240 * S.film.height / S.film.width); fit(c.getContext('2d'), v, c.width, c.height); pics.set(q.key, c.toDataURL('image/jpeg', .7)); made++;
    }
  } finally { if (v) drop(v); busy = false; if (made) A.cut ? drawCut() : timeline(); }
}
const still = t => { const v = h('video', { preload: 'auto', playsInline: true, src: file(t) }); v.muted = true; return v; };
/** 그 시각의 그림이 준비될 때까지 기다린다. */
function seek(v, t) { return new Promise(ok => { const end = r => { clearTimeout(late); v.onseeked = v.onloadeddata = v.onerror = null; ok(r); }, late = setTimeout(() => end(false), 15000), go = () => { const w = Math.max(0, Math.min(t + .005, v.duration - .03)); if (Math.abs(v.currentTime - w) < 1e-4 && !v.seeking) return end(true); v.onseeked = () => end(true); v.currentTime = w; }; v.onerror = () => end(false); if (v.readyState >= 2) go(); else v.onloadeddata = go; }); }
function fit(g, v, w, h1) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h1); const k = Math.min(w / v.videoWidth, h1 / v.videoHeight), a = v.videoWidth * k, b = v.videoHeight * k; g.drawImage(v, (w - a) / 2, (h1 - b) / 2, a, b); }
/** 내보내기용. 씬의 t초에 AI 영상이 있으면 px를 채우고 true. px는 아래 줄부터다. */
export function reelReader(w, h1) {
  let v = null, id = null; const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true }); c.width = w; c.height = h1;
  return { async read(scene, t, px) { const k = takeAt(scene, t); if (!k) return false; if (id !== k.id) { if (v) drop(v); v = still(k); id = k.id; } if (!await seek(v, t - k.from)) throw new Error(tr('AI 영상을 읽지 못했습니다')); g.save(); g.setTransform(1, 0, 0, -1, 0, h1); fit(g, v, w, h1); g.restore(); px.set(g.getImageData(0, 0, w, h1).data); return true; }, close() { if (v) drop(v); } };
}

// ── 단추
export const reelAny = () => ready().length > 0;
export function reelBar() { const any = reelAny(); $('v-kind').hidden = !any; $('v-block').setAttribute('aria-pressed', !on); $('v-ai').setAttribute('aria-pressed', on); }
export function setReel(x) { on = x; localStorage.setItem('reel', x ? '1' : '0'); if (x && A.free) setFree(false); reelBar(); A.cut ? drawCut() : timeline(); paint(); }
export const flipReel = () => { if (reelAny()) setReel(!on); };
export function reelChanged() { reelBar(); if (!A.film) return; A.cut ? drawCut() : timeline(); paint(); }
export function reelSetup() { $('v-block').onclick = () => setReel(false); $('v-ai').onclick = () => setReel(true); }
