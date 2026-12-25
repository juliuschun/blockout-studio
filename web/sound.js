// 소리와 원본 영상. 시각은 모두 완성본(편집본)의 초다. 씬을 볼 때는 그 순간이 완성본의 몇 초인지 찾아 맞춘다.
// film/sound = [{ id, file, name, at, in, out, gain }], film/lines = [{ id, t, end, who, text }], film/ref = { file, name, at }
import { relay, tr } from './lang.js';
import { A, $, guard, h, paint, save, toast } from './app.js';
import { S, call, clone } from './store.js';
import { clamp } from './engine/math.js';
import { icon } from './icons.js';
import { sync as pullFilm } from './live.js';
import { renderPanel } from './panels.js';
import { btn, group, row, slider } from './ui.js';
import { filmClips } from './cut.js';
import { Sound, awake, level, state, wake } from './player.js';

const safe = f => (...a) => guard(f)(...a), r3 = v => +v.toFixed(3), STEP = 50;
export const sounds = () => S.demo ? [] : S.film.sound ?? [];
const lines = () => S.film.lines ?? [], head = s => s.in ?? 0, long = s => s.out - head(s), tail = s => s.at + long(s);
const chosen = () => sounds().find(s => s.id === A.snd);

// ── 시각 맞추기
/** 씬의 t초를 쓰는 편집본 컷. 여러 번 쓰면 처음 것. */
const clipAt = (scene, t) => filmClips().find(c => c.scene === scene && t >= c.from - 1e-6 && t < c.to - 1e-6);
/** 지금 화면이 완성본의 몇 초인지. 편집본에서 뺀 순간이면 null. */
function now() { if (A.cut) return [A.T, 1]; if (A.board || !A.film) return [null, 1]; const c = clipAt(A.scene, A.t); return c ? [c.start + (A.t - c.from) / c.speed, 1 / c.speed] : [null, 1]; }
/** 씬의 a~b초가 완성본의 어디인지. [{ out: a에서 몇 초 뒤, T, len }] */
export function pieces(scene, a, b) {
  const out = []; let t = a; while (t < b - 1e-4) { const c = clipAt(scene, t); if (!c) { t = Math.min(b, ...filmClips().filter(c => c.scene === scene && c.from > t).map(c => c.from)); continue; } const end = Math.min(b, c.to); if (c.speed === 1) out.push({ out: t - a, T: c.start + t - c.from, len: end - t }); t = end; } return out;
}
/** 완성본의 T초에 보이는 씬과 그 안의 시각. */
export const spot = T => { const c = filmClips().find(c => T >= c.start - 1e-6 && T < c.start + (c.to - c.from) / c.speed - 1e-6); return c && { scene: c.scene, t: c.from + (T - c.start) * c.speed }; };
/** 내보낼 영상에 얹을 소리 조각. list는 export.js의 movie가 받는 것과 같다. */
export function partsFor(list, fps) {
  const P = []; let at = 0; for (const x of list) { const n = (x.times?.length ?? x.to - x.from) / fps; for (const p of x.times ? [{ out: 0, T: x.T, len: n }] : pieces(x.scene ?? x.film.scene.id, x.from / fps, x.to / fps)) { const q = { ...p, out: at + p.out }, l = P.at(-1); if (l && Math.abs(l.out + l.len - q.out) < .002 && Math.abs(l.T + l.len - q.T) < .002) l.len = q.out + q.len - l.out; else P.push(q); } at += n; }
  return P.flatMap(p => sounds().flatMap(s => { const lo = Math.max(p.T, s.at), hi = Math.min(p.T + p.len, tail(s)); return hi - lo > .01 && s.gain !== 0 ? [{ file: s.file, from: r3(head(s) + lo - s.at), at: r3(p.out + lo - p.T), len: r3(hi - lo), gain: s.gain ?? 1 }] : []; }));
}

// ── 재생. 그림의 시각을 따라간다. 소리는 player.js가 내고, 원본 영상은 속도로 맞춘다.
const players = new Map(), video = () => $('refv'), told = new Set(); let off = localStorage.getItem('mute') === '1', going = false;
/** 틀지 못한 이유를 화면에 한 번 알린다. */
function silent(what, why) { if (told.has(what)) return; told.add(what); toast(tr`소리를 틀지 못했습니다: ${why}`, true); }
function player(s) { let e = players.get(s.id); if (!e || e.file !== s.file) { e?.stop(); e = new Sound(`/sound/${s.file}`, x => silent(s.file, `${s.name}, ${x.message}`)); e.file = s.file; players.set(s.id, e); } return e; }
/** 원본 영상을 want초에 맞춰 튼다. 재생 중에 위치를 자주 옮기면 멈추므로, 조금 어긋난 것은 속도로 따라잡고 많이 어긋났을 때만 가끔 옮긴다. */
export function chase(v, want, rate, t) {
  if (v.readyState < 1 || v.seeking) return; const d = want - v.currentTime;
  if (v.paused) { if (Math.abs(d) > .04) { v.currentTime = want; v.sought = t; } v.playbackRate = rate; v.play().catch(() => {}); return; }
  if (Math.abs(d) > .5) { if (t - (v.sought ?? 0) > 1500) { v.currentTime = want + .05; v.sought = t; } return; }
  const r = Math.abs(d) > .06 ? rate * (d > 0 ? 1.1 : .9) : Math.abs(d) < .02 ? rate : v.playbackRate; if (v.playbackRate !== r) v.playbackRate = r;
}
export function start() {
  if (going) return; going = true; let last = null, still = 0; const began = performance.now();
  if (sounds().length && !off) wake().catch(() => {});
  let beat = performance.now(); const guardian = setInterval(() => { if (!going) return clearInterval(guardian); if (performance.now() - beat > 400) for (const e of players.values()) e.stop(); }, 200); // 창이 가려지면 그림이 멈추므로 소리도 멈춘다
  const loop = t => {
    beat = performance.now();
    const on = A.playing, [T, rate] = now(); if (T !== last) { last = T; still = t; }
    const run = on && T !== null && t - still < 250; // 다음 장면을 준비하느라 그림이 멈추면 소리도 기다린다
    if (!off && sounds().length && !awake() && t - began > 1500) silent('wake', tr('브라우저가 막았습니다. 화면을 한 번 누르고 다시 재생해 주세요'));
    for (const s of sounds()) { if (off || T === null || T < s.at - 4 || T >= tail(s)) { players.get(s.id)?.stop(); continue; } const e = player(s), want = head(s) + T - s.at; if (run && T >= s.at && rate > .24 && rate < 4.1) e.follow(want, rate, s.gain ?? 1, s.out); else { e.stop(); e.ready(want); } }
    const r = S.film.ref; if (r && !$('refbox').hidden) { const v = video(), want = T - (r.at ?? 0); if (run && want >= 0 && want < v.duration) chase(v, want, rate, t); else if (!v.paused) v.pause(); }
    if (on) requestAnimationFrame(loop); else { going = false; for (const e of players.values()) e.stop(); video().pause(); still_(); }
  }; requestAnimationFrame(loop);
}
/** 시험용: 지금 나는 소리의 위치와 크기. */
export const heard = () => ({ state: state(), level: +level().toFixed(3), at: [...players.values()].map(e => e.run && +e.pos().toFixed(3)) });
let wanted = null;
/** 멈춰 있을 때 원본 영상을 같은 순간으로. */
export function still_() {
  const r = S.film?.ref; if (!r || S.demo || A.playing || $('refbox').hidden) return; const [T] = now(), v = video(), t = T === null ? null : T - (r.at ?? 0); $('refbox').classList.toggle('none', t === null || t < 0 || t > (v.duration || 1e9)); if (t === null || t < 0) return;
  $('refname').textContent = tr`원본 영상 · ${t.toFixed(2)}초`; wanted = t + .001; if (!v.seeking && v.readyState > 0 && Math.abs(v.currentTime - wanted) > .01) { v.currentTime = wanted; wanted = null; }
}
/** 소리와 원본 영상 단추를 작품에 맞춘다. */
export function soundBar() {
  const r = !S.demo && S.film.ref, open = r && localStorage.getItem('ref') !== '0', v = video(); $('v-sound').hidden = !sounds().length; $('v-sound').setAttribute('aria-pressed', !off); $('v-sound').replaceChildren(icon(off ? 'mute' : 'sound', 18), ...(off ? [tr('소리 꺼짐')] : [])); $('v-sound').classList.toggle('sq', !off); $('v-ref').hidden = !r; $('v-ref').setAttribute('aria-pressed', !!open);
  if ($('refbox').hidden === !!open) $('refbox').hidden = !open; if (r && v.dataset.file !== r.file) { v.dataset.file = r.file; v.src = `/ref/${r.file}`; v.style.aspectRatio = `${S.film.width}/${S.film.height}`; } still_();
}
export function soundSetup() {
  const flip = (k, on) => localStorage.setItem(k, on ? '1' : '0'); $('v-sound').onclick = () => { off = !off; flip('mute', off); if (!off) wake().catch(() => {}); soundBar(); }; $('refbox').append(h('button', { id: 'refoff', title: tr('원본 숨기기 (V)'), onclick: () => $('v-ref').click() }, tr('원본 숨기기'))); $('view').append(h('span', { id: 'minename' }, tr('내 작품'))); $('v-ref').onclick = () => { flip('ref', $('refbox').hidden); soundBar(); }; const v = video(); v.muted = true; v.onloadedmetadata = still_; v.onseeked = () => { if (wanted !== null) still_(); };
}
export const toggleRef = () => { if (S.film.ref) $('v-ref').click(); };

// ── 그리기
const waves = new Map();
function wave(file, then) { const w = waves.get(file); if (w?.peaks) return w; if (!w) { waves.set(file, {}); fetch(`/sound/${file.replace(/wav$/, 'json')}`).then(r => r.ok ? r.json() : { peaks: [], missing: true }).then(j => { waves.set(file, j); then(); }).catch(() => waves.delete(file)); } return null; }
/** 파일의 a~b초에서 가장 큰 소리. 0~1 */
const loud = (w, a, b) => { let m = 0; for (let i = Math.max(0, Math.floor(a * STEP)), n = Math.min(w.peaks.length, Math.max(i + 1, Math.ceil(b * STEP))); i < n; i++) m = Math.max(m, w.peaks[i]); return m / 100; };
function fit(c, w, hh) { const d = Math.min(devicePixelRatio, 8000 / Math.max(1, w)); c.width = Math.max(1, w * d); c.height = hh * d; const g = c.getContext('2d'); g.scale(d, d); return g; }
/** 씬 타임라인 아래에 이 씬에서 들리는 소리와 대사. */
export function sceneWave() {
  const on = !A.cut && !A.board && (sounds().length || lines().length), l = $('line'), c = $('wave'); l.classList.toggle('heard', !!on); if (!on) return;
  const W = l.clientWidth, H = 34, g = fit(c, W, H), f = A.film, k = f.duration / W, L = sounds().map(s => [s, wave(s.file, sceneWave)]).filter(([, w]) => w); g.fillStyle = '#6fa8ff';
  for (let x = 0; x < W; x += 2) { const p = clipAt(A.scene, x * k); if (!p) continue; const T = p.start + (x * k - p.from) / p.speed, d = 2 * k / p.speed; let m = 0; for (const [s, w] of L) if (T >= s.at && T < tail(s)) m = Math.max(m, loud(w, head(s) + T - s.at, head(s) + T - s.at + d) * (s.gain ?? 1)); if (m > .01) g.fillRect(x, H / 2 - m * H / 2, 1.4, Math.max(1, m * H)); }
  $('said').replaceChildren(...pieces(A.scene, 0, f.duration).flatMap(p => lines().filter(x => x.end > p.T && x.t < p.T + p.len).map(x => said(x, (Math.max(x.t, p.T) - p.T + p.out) / k, (Math.min(x.end, p.T + p.len) - Math.max(x.t, p.T)) / k))));
}
const said = (x, left, w) => h('span', { class: 'said', style: `left:${left}px;width:${Math.max(3, w)}px`, title: `${x.who ? `${x.who}: ` : ''}${x.text ?? x.act ?? ''}` }, x.who && h('b', {}, `${x.who} `), x.text ?? (x.act ? `(${x.act})` : ''));
let scale = 40, end = 0, drag = null;
/** 편집본 타임라인의 소리 줄. 겹치는 소리는 아래 줄로 내린다. */
export function draw(pps, total) {
  scale = pps; end = total; const box = $('sounds'), says = lines().length ? 20 : 0, list = drag?.now ? sounds().map(s => s.id === drag.now.id ? drag.now : s) : sounds(), rows = [];
  const bars = [...list].sort((a, b) => a.at - b.at).filter(s => s.at < total).map(s => { let n = rows.findIndex(e => e <= s.at + 1e-6); if (n < 0) n = rows.push(0) - 1; rows[n] = tail(s); const w = Math.max(6, (Math.min(tail(s), total) - s.at) * pps), over = tail(s) - total, c = h('canvas', {}), data = wave(s.file, () => A.cut && draw(scale, end));
    if (data) { const g = fit(c, w, 32), step = Math.max(2, w / 4000); g.fillStyle = '#8fb8ffb0'; for (let x = 0; x < w; x += step) { const a = head(s) + x / pps, m = loud(data, a, a + step / pps) * (s.gain ?? 1); g.fillRect(x, 16 - m * 15, step * .7, Math.max(1, m * 30)); } }
    return h('div', { class: `snd ${s.id === A.snd ? 'sel' : ''}`, 'data-a': s.id, title: tr`${s.name}\n끌어서 옮기기, 양 끝을 끌어서 자르기`, style: `left:${s.at * pps}px;width:${w}px;top:${says + n * 35}px` }, c, h('span', {}, data?.missing ? tr`파일 없음 · ${s.name}` : s.name), over > .05 && h('small', {}, tr`영상보다 ${over.toFixed(1)}초 김`), h('i', { class: 'l' }), h('i', { class: 'r' })); });
  box.replaceChildren(...lines().filter(x => x.t < total).map(x => said(x, x.t * pps, (x.end - x.t) * pps)), ...bars); const tall = says + rows.length * 35; box.style.height = `${tall}px`; $('cutline').style.height = `${104 + (tall ? tall + 4 : 0)}px`;
}
const change = (id, f, label) => { const s = clone(sounds().find(x => x.id === id)); f(s); return save([{ op: 'set', path: `film/sound/${id}`, value: s }], label); };
export function laneSetup() {
  const box = $('sounds'); box.addEventListener('pointerdown', e => { const el = e.target.closest('.snd'); if (!el || e.button || A.busy) return; e.stopPropagation(); e.preventDefault(); box.setPointerCapture(e.pointerId); const s = sounds().find(x => x.id === el.dataset.a); A.snd = s.id; A.clip = null; drag = { x: e.clientX, s, side: /^[lr]$/.test(e.target.className) ? e.target.className : null }; draw(scale, end); for (const c of document.querySelectorAll('#cutin .clip.sel')) c.classList.remove('sel'); });
  box.addEventListener('pointermove', e => {
    if (!drag) return; const { s, side } = drag, fps = S.film.fps, file = waves.get(s.file)?.seconds ?? s.out; if (!drag.now && Math.abs(e.clientX - drag.x) < 4) return; let d = Math.round((e.clientX - drag.x) / scale * fps) / fps; const n = drag.now = clone(s);
    if (side === 'l') { d = clamp(d, Math.max(-head(s), -s.at), long(s) - .1); n.at = r3(s.at + d); n.in = r3(head(s) + d); } else if (side === 'r') n.out = r3(clamp(s.out + d, head(s) + .1, file)); else { let at = Math.max(0, s.at + d); for (const x of [0, A.T, ...filmClips().map(c => c.start)]) if (Math.abs(x - at) * scale < 7) { at = x; break; } n.at = r3(at); }
    draw(scale, end); $('time').textContent = tr`${n.name} · ${n.at.toFixed(2)}초부터 ${long(n).toFixed(2)}초`;
  });
  box.addEventListener('pointerup', safe(async () => { const d = drag; drag = null; if (!d) return; if (d.now) await save([{ op: 'set', path: `film/sound/${d.s.id}`, value: d.now }], d.side ? tr('소리 자르기') : tr('소리 옮기기')); else renderPanel(); })); box.addEventListener('pointercancel', () => { drag = null; draw(scale, end); });
}
const remove = safe(async () => { const s = chosen(); A.snd = null; await save([{ op: 'remove', path: `film/sound/${s.id}` }], tr('소리 빼기')); });
const cutHere = safe(async () => {
  const s = chosen(), d = A.T - s.at; if (d < .05 || tail(s) - A.T < .05) return toast(tr('재생 위치를 이 소리의 가운데로 옮긴 뒤 잘라 주세요'), true); let i = 1; while (sounds().some(x => x.id === `a${i}`)) i++; const at = r3(head(s) + d);
  A.snd = `a${i}`; await save([{ op: 'set', path: `film/sound/${s.id}/out`, value: at }, { op: 'set', path: `film/sound/a${i}`, value: { ...clone(s), id: `a${i}`, at: r3(A.T), in: at } }], tr('소리 나누기'));
});
/** 소리를 골랐을 때의 단축키. */
export function soundKeys(k) { if (!chosen()) return false; const f = { delete: remove, backspace: remove, s: cutHere, escape: () => { A.snd = null; draw(scale, end); renderPanel(); } }[k]; if (!f) return false; f(); return true; }

// ── 파일 가져오기
export const ACCEPT = 'video/*,audio/*,.mkv,.mov,.mp4,.m4a,.wav,.mp3';
/** 파일을 서버로 보내고 끝날 때까지 기다린다. tell(말, 0~1) */
export async function bring(file, { at = 0, setup = false, picture = true, tell = () => {} } = {}) {
  tell(tr('파일을 옮기는 중'), 0); const q = new URLSearchParams({ name: file.name, at, setup: setup ? 1 : 0, picture: picture ? 1 : 0 }), { id } = await call(`/api/media?${q}`, file);
  for (;;) { const j = await call(`/api/media/${id}`); if (j.error) throw new Error(relay(j.error)); if (j.done) return j.made; tell(relay(j.step), j.part); await new Promise(r => setTimeout(r, 400)); }
}
let busy = null;
function ask(picture) { const i = h('input', { type: 'file', accept: ACCEPT, onchange: safe(async () => { const f = i.files[0]; if (!f || busy) return; try { const m = await bring(f, { at: picture ? 0 : r3(A.T), picture, tell: (t, u) => { busy = `${t} ${Math.round(u * 100)}%`; const e = $('bringing'); if (e) e.textContent = busy; else renderPanel(); } }); busy = null; A.snd = m.sound?.id ?? null; await pullFilm(); toast(m.ref ? tr('원본 영상을 나란히 놓았습니다') : tr('소리를 넣었습니다')); } finally { busy = null; renderPanel(); } }) }); i.click(); }
/** 편집 탭의 소리 칸. */
export function soundGroup() {
  if (S.demo) return null; const s = chosen(), r = S.film.ref;
  return group(s ? tr`소리: ${s.name}` : tr('소리'), s && slider(tr('크기'), Math.round((s.gain ?? 1) * 100), 0, 100, 1, v => { clearTimeout(soundGroup.w); const id = s.id, now = players.get(id); if (now?.run) now.run.g.gain.value = v / 100; soundGroup.w = setTimeout(() => change(id, x => { x.gain = v / 100; }, tr('소리 크기')), 400); }),
    s && h('label', { class: 'f two' }, h('span', {}, tr('시작(초)')), h('input', { type: 'number', step: .1, min: 0, value: r3(s.at), 'aria-label': tr('소리 시작'), onchange: e => e.target.value !== '' && change(s.id, x => { x.at = Math.max(0, +e.target.value); }, tr('소리 옮기기')) })), s && row(btn([icon('split'), tr('재생 위치에서 나누기')], cutHere), btn(tr('빼기'), remove, { class: 'del' })),
    busy ? h('p', { id: 'bringing', class: 'warn' }, busy) : row(btn([icon('sound'), tr('소리 넣기')], () => ask(false)), btn([icon('film'), r ? tr('원본 영상 바꾸기') : tr('원본 영상 넣기')], () => ask(true))),
    !s && h('p', {}, sounds().length ? tr('타임라인의 파란 소리를 끌어 맞추고, 누르면 크기를 바꾸거나 나눌 수 있습니다.') : tr('소리는 재생 위치부터 들어갑니다. 원본 영상을 넣으면 소리도 함께 들어가고, 화면 옆에 나란히 보입니다.')),
    r && row(h('p', { class: 'grow' }, tr`원본: ${r.name}`), btn(tr('원본 빼기'), () => save([{ op: 'remove', path: 'film/ref' }], tr('원본 영상 빼기')), { class: 'del' })));
}
