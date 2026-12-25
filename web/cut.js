// 편집본. 씬의 컷을 이어 붙인 순서(clips)와 그 위에 덮는 B롤(over)을 다룬다. 씬 원본은 건드리지 않는다.
// film/edit = { clips: [{ id, scene, shot, in, out, speed }], over: [{ …, on: 본편 컷 id, at: 그 컷 시작에서 몇 초 뒤 }] }. in·out은 컷 시작에서 잰 초.
import { tr } from './lang.js';
import { icon } from './icons.js';
import { wear } from './draft.js';
import { A, $, flushCamera, guard, h, layout, nearestKey, order, paint, pause, prepare, retire, save, setMode, shotName, toast } from './app.js';
import { S, clone } from './store.js';
import { clamp, len, sub } from './engine/math.js';
import { SIZES, distanceFor, toSphere } from './engine/camera.js';
import { inspect } from './engine/check.js';
import { renderPanel } from './panels.js';
import { reelPic, strips } from './reel.js';
import { draw as drawSounds, soundGroup, soundKeys } from './sound.js';

const safe = f => (...a) => guard(f)(...a); // app.js가 아직 준비되기 전에 불려도 되게 늦춘다
const r3 = v => +v.toFixed(3), sec = v => v.toFixed(1), fps = () => S.film.fps;
let P = null, draft = null, zoom = 1, pps = 40, drag = null;

// ── 시각표
/** 저장된 편집본. 없으면 모든 컷을 순서대로 이은 것. 서버 context.py의 cuts와 같은 규칙. */
const doc = () => draft ?? S.film.edit ?? { clips: order().flatMap(s => S.scenes[s].shots.map(x => ({ scene: s, shot: x.id }))).map((c, i) => ({ id: `c${i + 1}`, ...c })), over: [] };
/** 씬의 컷과 다른 앵글: id → { a, b, index, take, action } */
function shotsOf(id) { const m = new Map(), s = S.scenes[id]; let a = 0; if (!s) return m; s.shots.forEach((x, index) => { m.set(x.id, { a, b: x.end, index, action: x.action }); a = x.end; }); for (const x of s.takes ?? []) m.set(x.id, { a: x.start, b: x.end, take: true, action: x.action }); return m; }
function build(e = doc()) {
  const known = new Map(), clips = [], over = []; let t = 0;
  const seg = c => { if (!known.has(c.scene)) known.set(c.scene, shotsOf(c.scene)); const s = known.get(c.scene).get(c.shot); if (!s) return null; const from = Math.max(0, s.a + (c.in ?? 0)), to = Math.min(S.scenes[c.scene].shots.at(-1).end, c.out === undefined ? s.b : s.a + c.out), speed = c.speed ?? 1; return to - from < .04 ? null : { ...c, src: s, from, to, speed, len: (to - from) / speed }; };
  for (const c of e.clips) { const s = seg(c); if (s) { clips.push({ ...s, n: clips.length + 1, start: t, end: t + s.len }); t += s.len; } }
  for (const c of e.over ?? []) { const s = seg(c), on = clips.find(x => x.id === c.on); if (s && on && on.start + c.at < t - .02) { const start = on.start + c.at; over.push({ ...s, over: true, start, end: Math.min(t, start + s.len) }); } }
  return { clips, over, total: t, all: [...clips, ...over] };
}
/** 완성본의 본편 컷들. 소리는 이 시각에 맞춘다. */
let kept = null; export function filmClips() { if (A.cut && P) return P.clips; const key = [S.film.edit, S.film.sequences, ...order().map(id => S.scenes[id])]; if (!kept || kept.key.length !== key.length || kept.key.some((k, i) => k !== key[i])) kept = { key, clips: build(S.film.edit ?? undefined).clips }; return kept.clips; }
const pick = T => P.over.findLast(c => T >= c.start - 1e-6 && T < c.end - 1e-6) ?? P.clips.find(c => T < c.end - 1e-6) ?? P.clips.at(-1);
const under = T => P.clips.find(c => T < c.end - 1e-6) ?? P.clips.at(-1);
const inner = (c, T) => clamp(c.from + (T - c.start) * c.speed, c.from, c.to - 1e-4);
const forced = (f, c) => { const s = f.shots.find(s => s.id === c.shot); if (s) return s; const t = S.scenes[c.scene].takes.find(t => t.id === c.shot); return wear(c.scene, { ...clone(t), take: true, index: 40 }); };
const title = c => `${S.scenes[c.scene].title ?? c.scene} · ${c.src.take ? c.src.action || tr('다른 앵글') : tr`${c.src.index + 1}번 컷`}`;

// ── 보기와 재생. 편집본의 시각을 씬과 그 안의 시각으로 바꿔 같은 화면에 그린다.
function place(c, f, T) {
  const old = A.film; if (old && old !== f) old.forced = null; if (A.scene !== c.scene) A.pick = A.spot = null;
  if (A.pick && !f.byId.has(A.pick)) A.pick = null; A.range = null; A.scene = c.scene; A.film = f; A.cut = c; A.T = T; A.t = inner(c, T); f.forced = forced(f, c); retire(old);
}
let turn = 0;
/** 편집본의 T초로. null이면 지금 보던 순간이 들어 있는 곳으로. */
export async function go(T = null, first = false) {
  const n = ++turn; if (first || !P) P = build(); if (!P.clips.length) throw new Error(tr('편집본에 컷이 없습니다'));
  if (T === null) { const c = P.clips.find(c => c.scene === A.scene && A.t >= c.from - 1e-6 && A.t < c.to) ?? P.clips.find(c => c.scene === A.scene); T = c ? c.start + clamp((A.t - c.from) / c.speed, 0, c.len - 1 / fps()) : 0; }
  T = clamp(Math.round(T * fps()) / fps(), 0, P.total - 1 / fps()); const c = pick(T), f = await prepare(c.scene); if (n !== turn) return;
  const other = A.cut?.id !== c.id; place(c, f, T); if (first) { (await import('./app.js')).mode(); layout(); draw(); } else if (other) mark(); if (other) A.shown = c.shot; nearestKey(); paint(); renderPanel();
}
/** 문서가 바뀐 뒤. */
export async function cutRefresh() { draft = null; P = build(); if (A.clip && !P.all.some(c => c.id === A.clip)) A.clip = null; await go(A.T); draw(); }
export function cutPaint() {
  $('time').textContent = tr`${A.T.toFixed(2)} / ${P.total.toFixed(1)}초`; const x = A.T * pps, l = $('cutline'); $('cuthead').style.left = `${x}px`;
  if (!drag && (x < l.scrollLeft || x > l.scrollLeft + l.clientWidth - 4)) l.scrollLeft = x - l.clientWidth * .15;
}
export async function cutPlay() {
  try {
    if (A.T >= P.total - 2 / fps()) await go(0); let T = A.T, wall = performance.now(), last = -1, seen = null; const ahead = c => { const n = P.clips[P.clips.findIndex(x => x.id === (c.over ? c.on : c.id)) + 1]; for (const x of [n, P.over.find(o => o.start > c.start)]) if (x && x.scene !== A.scene) prepare(x.scene).catch(() => {}); };
    while (A.playing && A.cut) {
      const now = await new Promise(requestAnimationFrame); if (!A.playing || !A.cut) return; T += Math.max(0, now - wall) / 1000; wall = Math.max(wall, now); if (T >= P.total) { await go(P.total); return pause(); }
      const n = Math.floor(T * fps() + 1e-6); if (n === last) continue; last = n; const c = pick(n / fps()), f = await prepare(c.scene); if (!A.playing || !A.cut) return;
      const jump = f !== A.film; place(c, f, n / fps()); paint(); if (jump) wall = performance.now(); if (seen !== c.id) { seen = c.id; A.shown = c.shot; ahead(c); mark(); renderPanel(); }
    }
  } catch (e) { pause(); toast(e.message, true); }
}
export function jumpCut(d, exact) { const i = P.clips.indexOf(under(A.T)), c = P.clips[exact ? d - 1 : A.T > P.clips[i].start + .3 && d < 0 ? i : i + d]; if (c) safe(go)(c.start); else if (exact) toast(tr`${d}번 컷이 없습니다`, true); }
/** 이 씬이 시작되는 곳으로. */
export async function goScene(id) { const c = P.clips.find(c => c.scene === id); await go(c ? c.start : 0); }
/** 내보낼 프레임 목록. 장면은 차례가 왔을 때 불러온다. */
export function cutList() {
  P = build(); const out = []; for (let i = 0, n = Math.round(P.total * fps()); i < n; i++) { const c = pick(i / fps()); if (out.at(-1)?.c !== c) out.push({ c, id: c.scene, angle: !!c.src.take, T: i / fps(), times: [], load: async () => { const f = await prepare(c.scene); f.forced = forced(f, c); return f; } }); out.at(-1).times.push(inner(c, i / fps())); } return out;
}

// ── 고치기. 언제나 편집본 전체를 저장한다.
const start = () => { const e = clone(doc()); e.over ??= []; return e; };
const commit = (e, label, more = []) => save([...more, { op: 'set', path: 'film/edit', value: e }], label);
const fresh = (p, ids) => { let i = 1; while (ids.includes(p + i)) i++; return p + i; }, newId = (e, over) => fresh(over ? 'b' : 'c', [...e.clips, ...e.over].map(c => c.id));
const raw = (e, id) => e.clips.find(c => c.id === id) ?? e.over.find(c => c.id === id);
/** 편집본의 어느 순간을 "이 본편 컷의 몇 초 뒤"로. 본편을 옮기면 B롤이 따라간다. */
const anchor = (p, T) => { T = clamp(T, 0, p.total - .1); const c = p.clips.find(c => T < c.end - 1e-6) ?? p.clips.at(-1); return { on: c.id, at: r3(Math.max(0, T - c.start)) }; };
/** 쓰는 범위를 적는다. 컷 전체면 적지 않아서, 씬에서 컷 길이를 바꾸면 따라간다. */
function setSpan(c, seg, from, to) { const s = seg.src, a = r3(from - s.a), b = r3(to - s.a); if (Math.abs(a) < .002) delete c.in; else c.in = a; if (Math.abs(to - s.b) < .002) delete c.out; else c.out = b; }
const chosen = () => P.all.find(c => c.id === A.clip), current = () => { const c = chosen(); return c && A.T >= c.start - 1e-6 && A.T < c.end ? c : pick(A.T); };

export const split = safe(async () => {
  const c = current(), t = inner(c, A.T); if (t - c.from < .08 * c.speed || c.to - t < .08 * c.speed) return toast(tr('컷의 가운데쯤에서 잘라 주세요'), true);
  const e = start(), list = c.over ? e.over : e.clips, i = list.findIndex(x => x.id === c.id), a = list[i], b = { ...a, id: newId(e, c.over) }; setSpan(a, c, c.from, t); setSpan(b, c, t, c.to); list.splice(i + 1, 0, b);
  if (c.over) Object.assign(b, anchor(P, A.T)); else for (const o of e.over) if (o.on === c.id && c.start + o.at >= A.T - 1e-6) { o.on = b.id; o.at = r3(Math.max(0, o.at - (A.T - c.start))); }
  A.clip = b.id; await commit(e, tr`${c.over ? tr('B롤') : tr('컷')} 자르기`);
});
export const drop = safe(async (id = A.clip) => {
  const c = P.all.find(c => c.id === id); if (!c) return toast(tr('타임라인에서 뺄 컷을 먼저 누르세요')); if (!c.over && P.clips.length < 2) return toast(tr('마지막 하나는 뺄 수 없습니다'), true);
  const e = start(), n = e.over.length; if (c.over) e.over = e.over.filter(x => x.id !== id); else { e.clips = e.clips.filter(x => x.id !== id); e.over = e.over.filter(x => x.on !== id); if (e.over.length < n) toast(tr('위에 얹은 B롤도 함께 뺐습니다. ⌘Z로 되돌릴 수 있습니다')); }
  A.clip = null; await commit(e, tr`${c.over ? tr('B롤') : tr('컷')} 빼기`);
});
export const copy = safe(async () => { const c = current(), e = start(), x = { ...raw(e, c.id), id: newId(e, c.over) }; if (c.over) e.over.push(Object.assign(x, anchor(P, c.end))); else e.clips.splice(e.clips.findIndex(y => y.id === c.id) + 1, 0, x); A.clip = x.id; await commit(e, tr('컷 복제')); });
const shift = d => safe(async () => { const c = chosen(), e = start(), i = e.clips.findIndex(x => x.id === c.id), [x] = e.clips.splice(i, 1); e.clips.splice(clamp(i + d, 0, e.clips.length), 0, x); await commit(e, tr('컷 순서')); await go(P.clips.find(x => x.id === c.id).start); });
/** 본편과 B롤 사이를 옮긴다. */
function lift(e, c, T) { const x = raw(e, c.id); e.clips = e.clips.filter(y => y !== x); e.over = e.over.filter(o => o.on !== c.id); if (!e.clips.length) throw new Error(tr('본편에 컷이 하나는 있어야 합니다')); e.over.push(Object.assign(x, anchor(build({ ...e, over: [] }), T))); }
function lower(e, c, i) { const x = raw(e, c.id); e.over = e.over.filter(y => y !== x); delete x.on; delete x.at; e.clips.splice(i, 0, x); }
/** 목록에서 고른 컷을 재생 위치에 넣는다. */
const insert = (scene, shot, over) => safe(async () => {
  const e = start(), s = shotsOf(scene).get(shot), c = { id: newId(e, over), scene, shot };
  if (over) { if (s.b - s.a > 2.5) c.out = 2.5; e.over.push(Object.assign(c, anchor(P, A.T))); } else e.clips.splice(e.clips.findIndex(x => x.id === under(A.T).id) + 1, 0, c);
  A.clip = c.id; await commit(e, over ? tr('B롤 넣기') : tr('컷 넣기')); await go(P.all.find(x => x.id === c.id).start);
});

/** 지금 이 순간을 다른 카메라로 찍어 B롤로 덮는다. 동작은 본편과 이어진다. */
export const ANGLES = {
  '클로즈업': (k, tall, r) => ({ distance: distanceFor(SIZES['클로즈업'] * tall, 50, r), elevation: 3, lens: 50, azimuth: k.azimuth + 25, aim: tall === 1 ? [0, .2, 0] : undefined }), '와이드': k => ({ distance: Math.max(9, k.distance * 1.8), elevation: 14, lens: 24, azimuth: k.azimuth + 15 }),
  '반대편': k => ({ distance: clamp(k.distance, 2.5, 9), elevation: Math.max(3, k.elevation), lens: 35, azimuth: k.azimuth + 180 }), '위에서': k => ({ distance: 9, elevation: 78, lens: 28, azimuth: k.azimuth }), '낮은 곳에서': (k, tall) => ({ distance: 2.6 * tall, elevation: -18, lens: 24, azimuth: k.azimuth + 30 }),
};
export const angle = safe(async name => {
  await flushCamera(); const m = under(A.T), f = await prepare(m.scene), t = r3(inner(m, A.T)); let to = m.to; for (const c of P.clips.slice(P.clips.indexOf(m) + 1)) { if (c.scene !== m.scene || c.speed !== m.speed || Math.abs(c.from - to) > .02) break; to = c.to; } const end = r3(Math.min(to, t + 1.5 * m.speed)); // 장면이 그대로 이어지면 컷을 넘어서도 덮는다
  if (end - t < .3) return toast(tr('컷이 끝나기 직전입니다. 조금 앞에서 눌러 주세요'), true);
  f.forced = forced(f, m); const now = f.camera(t), base = f.forced.camera, near = f.actors.filter(a => a.def.kind === 'person').map(a => [len(sub(f.at(a, t).pos, now.look)), a.id]).sort((a, b) => a[0] - b[0])[0], id = [A.pick, ...[base.target].flat(), near?.[0] < 6 && near[1]].find(x => typeof x === 'string' && f.byId.has(x));
  const k = toSphere(sub(now.eye, now.look)), tall = f.byId.get(id)?.def.kind === 'vehicle' ? 1.6 : 1, want = ANGLES[name](k, tall, S.film.width / S.film.height), scene = S.scenes[m.scene];
  const make = turnBy => ({ start: t, end, action: name, camera: { target: id ?? now.look.map(r3), move: 'track', keys: [{ at: 0, distance: r3(want.distance), azimuth: +(((want.azimuth + turnBy + 540) % 360 + 360) % 360 - 180).toFixed(1), elevation: +want.elevation.toFixed(1), lens: want.lens, ...(want.aim ? { aim: want.aim } : {}) }] } });
  const tries = [0, 30, -30, 60, -60, 90, -90, 130, -130, 180].map(make), take = tries.find(x => !inspect(f, [{ ...x, id: 'x', index: 40 }]).length) ?? tries[0]; // 가려지거나 벽 속이면 옆으로 돌려 본다
  const e = start(), tid = fresh('t', [...scene.shots, ...(scene.takes ?? [])].map(x => x.id)), c = { id: newId(e, true), scene: m.scene, shot: tid, ...(m.speed !== 1 ? { speed: m.speed } : {}), ...anchor(P, A.T) }; e.over.push(c); A.clip = c.id;
  await commit(e, tr`B롤 ${name}`, [{ op: 'set', path: `scene/${m.scene}/takes/${tid}`, value: { id: tid, ...take } }]);
});

// ── 타임라인 그리기
const thumbs = new Map(), stamp = new WeakMap(); let stamps = 0;
const thumbKey = c => { const s = S.scenes[c.scene]; if (!stamp.has(s)) stamp.set(s, ++stamps); return `${stamp.get(s)}|${c.shot}|${r3(c.from)}|${r3(c.to)}`; };
const bg = c => { const p = (!c.src?.take && reelPic(c.scene, (c.from + c.to) / 2)) || thumbs.get(thumbKey(c)); return p ? `linear-gradient(#0005,#0002),url(${p})` : ''; };
export function draw() {
  if (!A.cut) return; const l = $('cutline'), W = l.clientWidth; if (!drag) pps = W * zoom / P.total; const w = Math.max(W, P.total * pps), r = $('cutruler'), d = Math.min(devicePixelRatio, 16000 / w), g = r.getContext('2d'); $('cutin').style.width = `${w}px`; r.width = w * d; r.height = 18 * d; g.scale(d, d); g.fillStyle = '#a2a6ac'; g.font = '11px system-ui';
  const every = [.5, 1, 2, 5, 10, 30, 60].find(s => s * pps > 46) ?? 300; for (let t = 0; t <= P.total; t += every) { g.fillRect(t * pps, 12, 1, 6); g.fillText(`${t}`, t * pps + 3, 12); }
  const one = c => h('div', { class: `clip ${c.over ? 'over' : ''}`, 'data-c': c.id, title: tr`${title(c)}\n${c.src.action ?? ''}\n끌어서 옮기기, 양 끝을 끌어서 길이 바꾸기, 두 번 눌러 씬에서 고치기`, style: `left:${c.start * pps}px;width:${Math.max(3, (c.end - c.start) * pps)}px;background-image:${bg(c)}` }, h('span', {}, c.over ? c.src.take ? c.src.action || tr('다른 앵글') : title(c) : `${c.n}  ${c.src.action || title(c)}`), h('small', {}, tr`${sec(c.end - c.start)}초${c.speed !== 1 ? tr` · ${c.speed}배` : ''}`), c.src.take ? [] : strips(c.scene, c.from, c.to), h('i', { class: 'l' }), h('i', { class: 'r' }));
  $('clips').replaceChildren(...P.clips.map(one)); $('overs').replaceChildren(...P.over.map(one), ...(P.over.length ? [] : [h('p', {}, tr('B롤 자리 · 위의 "다른 앵글로 덮기"나 오른쪽 목록에서 넣고, 본편 컷을 이 줄로 끌어 올려도 됩니다'))])); drawSounds(pps, P.total); mark(); cutPaint(); clearTimeout(draw.w); if (!drag) draw.w = setTimeout(paintThumbs, 400);
}
function mark() { for (const e of document.querySelectorAll('#cutin .clip')) { e.classList.toggle('sel', e.dataset.c === A.clip); e.classList.toggle('now', e.dataset.c === A.cut?.id); } }
/** 컷 한 장의 그림. make면 없을 때 만든다. c = { scene, shot, from, to } */
export function picture(c, make) { const key = thumbKey(c); return make && !thumbs.has(key) ? render(c, key) : thumbs.get(key) ?? null; }
async function render(c, key) {
  const f = await prepare(c.scene).catch(() => null); if (!f || A.playing || A.busy || drag) return null;
  const held = f.forced, k = document.createElement('canvas'); k.width = 240; k.height = 240 * S.film.height / S.film.width; f.forced = forced(f, c); f.pose((c.from + c.to) / 2); A.gl.render(f.three, f.cam); k.getContext('2d').drawImage(A.gl.domElement, 0, 0, k.width, k.height); f.forced = f === A.film ? held : null; paint();
  if (thumbs.size > 600) thumbs.clear(); thumbs.set(key, k.toDataURL('image/jpeg', .7)); return thumbs.get(key);
}
async function paintThumbs() { // 놀고 있을 때 한 장씩
  if (!A.cut || A.playing || A.busy || drag) return; const c = P.all.find(c => !thumbs.has(thumbKey(c))); if (!c) return; const key = thumbKey(c); if (!await render(c, key)) return;
  for (const x of P.all) if (thumbKey(x) === key) { const e = document.querySelector(`#cutin [data-c="${x.id}"]`); if (e) e.style.backgroundImage = bg(x); } draw.w = setTimeout(paintThumbs, 40);
}
const setZoom = k => { zoom = clamp(zoom * k, 1, 40); draw(); const l = $('cutline'); l.scrollLeft = A.T * pps - l.clientWidth / 2; };

// ── 타임라인에서 끌기
const timeAt = e => clamp((e.clientX - $('cutin').getBoundingClientRect().left) / pps, 0, P.total);
const snap = (T, n, skip) => { const near = [...P.clips.map(c => c.start), P.total, A.T, ...P.over.filter(c => c.id !== skip).flatMap(c => [c.start, c.end])].flatMap(x => [x, x - n]).filter(x => Math.abs(x - T) * pps < 7).sort((a, b) => Math.abs(a - T) - Math.abs(b - T))[0]; return near ?? T; };
function down(e) {
  if (A.snd) { A.snd = null; drawSounds(pps, P.total); }
  if (e.button || A.busy) return; pause(); $('cutin').setPointerCapture(e.pointerId); const el = e.target.closest('.clip'), c = el && P.all.find(c => c.id === el.dataset.c); drag = { x: e.clientX, y: e.clientY, base: P, c };
  if (e.target.id === 'cutruler' || !c) { drag.scrub = true; safe(go)(timeAt(e)); return; } drag.side = e.target.classList.contains('l') ? 'l' : e.target.classList.contains('r') ? 'r' : null;
}
function move(e) {
  if (!drag) return; if (drag.scrub) return safe(go)(timeAt(e)); if (!drag.on && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return; if (!drag.on) { drag.on = true; A.clip = drag.c.id; mark(); }
  const c = drag.c, dt = (e.clientX - drag.x) / pps; draft = null; const x = start(), me = raw(x, c.id), end = S.scenes[c.scene].shots.at(-1).end;
  if (drag.side) { // 길이
    const l = drag.side === 'l', q = v => Math.round(v * fps()) / fps(), cut = clamp(q(dt) * c.speed, l ? -c.from : c.from - c.to + .1 * c.speed, l ? c.to - c.from - .1 * c.speed : end - c.to), d = cut / c.speed; setSpan(me, c, l ? c.from + cut : c.from, l ? c.to : c.to + cut);
    if (l && c.over) Object.assign(me, anchor(drag.base, c.start + d)); else if (l) for (const o of x.over) if (o.on === c.id) o.at = r3(Math.max(0, o.at - d)); // 얹은 B롤은 같은 그림 위에 남긴다
    show(x); const n = P.all.find(y => y.id === c.id); if (n) safe(go)(l ? n.start : n.end - 1 / fps()); return;
  }
  const up = e.clientY < $('clips').getBoundingClientRect().top, T = snap(Math.max(0, c.start + dt), c.end - c.start, c.id), gap = $('drop');
  if (up) { gap.hidden = true; try { if (c.over) Object.assign(me, anchor(drag.base, T)); else lift(x, c, Math.min(T, drag.base.total)); } catch { return; } drag.to = null; show(x); return; }
  if (P !== drag.base) { P = drag.base; draw(); } const m = timeAt(e), rest = drag.base.clips.filter(y => y.id !== c.id), i = rest.filter(y => (y.start + y.end) / 2 < m).length; drag.to = i; gap.hidden = false; gap.style.left = `${(rest[i]?.start ?? drag.base.total) * pps}px`; // 이 자리에 끼운다
}
const show = x => { draft = x; P = build(x); draw(); };
const up = safe(async () => {
  const d = drag, x = draft; drag = null; draft = null; $('drop').hidden = true; if (!d) return; if (d.scrub) { if (A.clip) { A.clip = null; mark(); renderPanel(); } return; }
  if (!d.on) { A.clip = d.c.id; mark(); await go(clamp(d.at ?? d.c.start, d.c.start, d.c.end)); return; }
  if (d.to !== undefined && d.to !== null) { const e = start(), c = d.c; if (c.over) lower(e, c, d.to); else { const i = e.clips.findIndex(y => y.id === c.id), [y] = e.clips.splice(i, 1); e.clips.splice(d.to, 0, y); if (i === d.to) { P = build(); return draw(); } } await commit(e, c.over ? tr('B롤을 본편으로') : tr('컷 순서')); return go(P.all.find(y => y.id === c.id).start); }
  if (x) return commit(x, d.side ? tr`${d.c.over ? tr('B롤') : tr('컷')} 길이` : d.c.over ? tr('B롤 옮기기') : tr('B롤로 올리기')); P = build(); draw();
});
export function cutSetup() {
  const l = $('cutin'); l.addEventListener('pointerdown', e => { down(e); if (drag && !drag.scrub) drag.at = timeAt(e); }); l.addEventListener('pointermove', move); l.addEventListener('pointerup', up); l.addEventListener('pointercancel', () => { drag = draft = null; $('drop').hidden = true; P = build(); draw(); });
  l.addEventListener('dblclick', e => { if (e.target.closest('.clip')) toScene(); }); $('cutline').addEventListener('wheel', e => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom(Math.exp(-clamp(e.deltaY, -60, 60) * .01)); } }, { passive: false });
  new ResizeObserver(() => { if (A.cut) draw(); }).observe($('cutline')); const b = (t, f, title, pic) => h('button', { onclick: f, title, class: pic ? 'ghost' : '', 'aria-label': t || title }, pic && icon(pic), t);
  $('cuttools').replaceChildren(b(tr('자르기'), split, tr('재생 위치에서 자르기 (S)'), 'split'), b(tr('빼기'), () => drop(), tr('고른 컷 빼기 (Delete)'), 'trash'), b(tr('복제'), copy, tr('고른 컷 복제 (D)'), 'copy'), h('span', { class: 'sep' }, tr('다른 앵글로 덮기')), ...Object.keys(ANGLES).map(n => b(tr(n), () => angle(n), tr`지금 순간부터 1.5초를 ${tr(n)} 앵글의 B롤로 덮기`)), h('span', { class: 'grow' }), b('', () => setZoom(1 / 1.6), tr('타임라인 줄이기'), 'minus'), b('', () => setZoom(1.6), tr('타임라인 늘리기'), 'plus'));
}
export function cutKeys(k, e) { if (!e.shiftKey && soundKeys(k)) return true; const f = { s: split, delete: () => drop(), backspace: () => drop(), d: copy, escape: () => { if (!A.clip) return false; A.clip = null; mark(); renderPanel(); } }[k]; return f && !e.shiftKey ? f() !== false : false; }
const toScene = safe(async () => { await setMode('scene'); A.tab = '카메라'; renderPanel(); });

// ── 오른쪽 패널
const group = (t, ...k) => h('div', { class: 'group' }, t && h('h3', {}, t), ...k), row = (...k) => h('div', { class: 'row' }, ...k), btn = (t, f, o = {}) => h('button', { onclick: f, ...o }, t);
const field = (label, value, set, o = {}) => h('label', { class: 'f two' }, h('span', {}, label), h('input', { type: 'number', step: .1, value: r3(value), 'aria-label': label, onchange: safe(e => Number.isFinite(+e.target.value) && e.target.value !== '' && set(+e.target.value)), ...o }));
export function cutTab() {
  const c = chosen(), edited = !!S.film.edit, used = new Map(); for (const x of P.all) used.set(`${x.scene}/${x.shot}`, (used.get(`${x.scene}/${x.shot}`) ?? 0) + 1);
  const patch = (label, f) => { const e = start(); f(raw(e, c.id), e); return commit(e, label); }, list = order().flatMap(id => [...shotsOf(id)].map(([shot, s]) => ({ id, shot, s }))), missing = list.filter(x => !x.s.take && !used.has(`${x.id}/${x.shot}`)).length;
  return [
    group(null, h('p', { style: 'color:var(--text)' }, tr`${Math.floor(P.total / 60)}분 ${sec(P.total % 60)}초 · 본편 ${P.clips.length}컷 · B롤 ${P.over.length}개`), h('p', {}, edited ? tr('여기서 자르고 옮겨도 씬 원본은 그대로입니다.') : tr('지금은 모든 컷이 순서대로 이어져 있습니다. 아래 타임라인에서 고치면 편집본이 저장됩니다.')), missing > 0 && h('p', { class: 'warn' }, tr`편집본에 없는 컷이 ${missing}개 있습니다.`), edited && row(btn(tr('처음 순서로 되돌리기'), () => { A.clip = null; return save([{ op: 'remove', path: 'film/edit' }], tr('편집본 처음으로')); }))),
    c ? group(`${c.over ? tr('B롤') : tr`본편 ${c.n}번째`}: ${title(c)}`, c.src.action && !c.src.take && h('p', {}, c.src.action),
      field(tr('길이(초)'), c.end - c.start, v => patch(tr('컷 길이'), x => setSpan(x, c, c.from, clamp(c.from + v * c.speed, c.from + .1, S.scenes[c.scene].shots.at(-1).end)))), field(tr('앞 자르기'), c.from - c.src.a, v => patch(tr('앞 자르기'), x => setSpan(x, c, clamp(c.src.a + v, 0, c.to - .1), c.to))),
      h('label', { class: 'f two' }, h('span', {}, tr('속도')), h('select', { 'aria-label': tr('속도'), onchange: e => { const v = +e.target.value; return patch(tr('컷 속도'), x => { if (v === 1) delete x.speed; else x.speed = v; }); } }, ...[...new Set([.25, .5, .75, 1, 1.5, 2, 4, c.speed])].sort((a, b) => a - b).map(v => h('option', { value: v, selected: v === c.speed }, v === 1 ? tr('원래 속도') : tr`${v}배${v < 1 ? tr(' 느리게') : tr(' 빠르게')}`)))),
      row(!c.over && btn([icon('left'), tr('앞으로')], shift(-1), { disabled: c.n === 1 }), !c.over && btn([tr('뒤로'), icon('right')], shift(1), { disabled: c.n === P.clips.length }), c.over ? btn(tr('본편으로 내리기'), safe(async () => { const e = start(); lower(e, c, P.clips.indexOf(under(c.start)) + 1); await commit(e, tr('B롤을 본편으로')); })) : btn(tr('B롤로 올리기'), safe(async () => { const e = start(); lift(e, c, c.start); await commit(e, tr('B롤로 올리기')); }))), row(btn(c.src.take ? tr('앵글 고치기') : tr('카메라 고치기'), safe(async () => { await go(clamp(A.T, c.start, c.end - 1 / fps())); A.tab = '카메라'; renderPanel(); })), !c.src.take && btn(tr('씬에서 고치기'), safe(async () => { await go(clamp(A.T, c.start, c.end - 1 / fps())); await toScene(); })), btn(tr('빼기'), () => drop(c.id), { class: 'del' }))) : group(tr('고른 컷'), h('p', {}, tr('타임라인에서 컷을 누르면 길이, 속도, 순서를 여기서 바꿀 수 있습니다.'))),
    soundGroup(),
    group(tr('쓸 수 있는 컷'), h('p', {}, tr('누른 버튼에 따라 재생 위치 다음에 끼우거나, 재생 위치부터 B롤로 덮습니다.')), h('div', { class: 'list' }, ...order().flatMap(id => [h('h4', {}, S.scenes[id].title ?? id), ...list.filter(x => x.id === id).map(({ shot, s }) => { const n = used.get(`${id}/${shot}`); return h('div', { class: 'source' }, h('span', {}, s.take ? tr`다른 앵글 · ${s.action ?? ''}` : tr`${s.index + 1}번  ${s.action ?? ''}`), h('small', {}, tr`${sec(s.b - s.a)}초${n ? '' : tr(' · 안 씀')}`), btn(tr('본편'), insert(id, shot, false), { title: tr('재생 위치의 컷 다음에 끼우기') }), btn(tr('B롤'), insert(id, shot, true), { title: tr('재생 위치부터 덮기') }), s.take && !n && btn(icon('x', 14), () => save([{ op: 'remove', path: `scene/${id}/takes/${shot}` }], tr('다른 앵글 지우기')), { class: 'del sq', 'aria-label': tr('이 앵글 지우기') })); })]))),
  ];
}
