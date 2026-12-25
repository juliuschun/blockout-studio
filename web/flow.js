// 작품 전체의 흐름. 씬을 카드로 늘어놓고, 끌어서 순서를 바꾸고, 시퀀스로 묶는다.
import { called, tr } from './lang.js';
import { A, $, guard, h, open, order, pause, play, save, setMode, toast } from './app.js';
import { icon } from './icons.js';
import { S, clone } from './store.js';
import { goScene, picture } from './cut.js';
import { renderPanel } from './panels.js';

const safe = f => (...a) => guard(f)(...a), sec = v => v < 60 ? tr`${v.toFixed(1)}초` : tr`${Math.floor(v / 60)}분 ${Math.round(v % 60)}초`;
export const lengthOf = id => S.scenes[id].shots.at(-1).end;
const LIGHT = { day: tr('낮'), overcast: tr('흐림'), dusk: tr('노을'), night: tr('밤'), indoor: tr('실내') }, fresh = (p, ids) => { let i = 1; while (ids.includes(p + i)) i++; return p + i; };

// ── 순서 바꾸기
/** 편집본이 씬 순서대로 이어져 있으면 함께 옮긴다. 이미 섞어 놓았으면 그대로 둔다. */
function follow(q) {
  const e = S.film.edit; if (!e) return []; const groups = []; for (const c of e.clips) { if (groups.at(-1)?.[0].scene === c.scene) groups.at(-1).push(c); else groups.push([c]); }
  const now = groups.map(g => g[0].scene), old = order().filter(s => now.includes(s)); if (now.join() !== old.join()) { toast(tr('편집본은 따로 섞어 두셔서 순서를 그대로 두었습니다')); return []; }
  const next = q.flatMap(x => x.scenes); return [{ op: 'set', path: 'film/edit/clips', value: next.flatMap(s => groups.find(g => g[0].scene === s) ?? []) }];
}
export const arrange = (q, label) => save([{ op: 'set', path: 'film/sequences', value: q }, ...follow(q)], label);
export const moveScene = safe(async (id, seq, index) => {
  const q = clone(S.film.sequences), from = q.find(x => x.scenes.includes(id)), i = from.scenes.indexOf(id), to = q.find(x => x.id === seq); if (from === to && (index === i || index === i + 1)) return;
  from.scenes.splice(i, 1); to.scenes.splice(from === to && index > i ? index - 1 : index, 0, id); await arrange(q, tr('씬 순서'));
});
/** 한 칸 앞이나 뒤로. 시퀀스의 끝이면 옆 시퀀스로 넘어간다. */
export function nudge(id, d) { const q = S.film.sequences, i = q.findIndex(x => x.scenes.includes(id)), l = q[i].scenes, j = l.indexOf(id); if (j + d >= 0 && j + d < l.length) return moveScene(id, q[i].id, d > 0 ? j + 2 : j - 1); if (q[i + d]) return moveScene(id, q[i + d].id, d > 0 ? 0 : q[i + d].scenes.length); toast(tr('더 옮길 곳이 없습니다')); }
export const newScene = safe(async (seq, from) => {
  const id = fresh('s', Object.keys(S.scenes)), q = S.film.sequences.find(x => x.id === seq), old = S.scenes[from ?? A.scene];
  const v = from ? { ...clone(old), id, title: tr`${old.title ?? from} 복제`, shots: old.shots.map(s => ({ ...clone(s), status: 'draft' })) } : { id, title: tr('새 씬'), set: old.set, actors: [], events: [], shots: [{ id: 's1', end: 4, action: '', status: 'draft', camera: { target: [0, 1.2, 0], move: 'pan', keys: [{ at: 0, distance: 8, azimuth: 30, elevation: 14, lens: 32 }] } }] };
  const list = [...q.scenes]; list.splice(from ? list.indexOf(from) + 1 : list.length, 0, id); await save([{ op: 'set', path: `scene/${id}`, value: v }, { op: 'set', path: `film/sequences/${seq}/scenes`, value: list }], from ? tr('씬 복제') : tr('씬 추가')); await choose(id);
});
export const dropScene = id => { if (order().length < 2) return toast(tr('씬이 하나는 있어야 합니다'), true); return save([{ op: 'set', path: 'film/sequences', value: S.film.sequences.map(q => ({ ...q, scenes: q.scenes.filter(x => x !== id) })) }, { op: 'remove', path: `scene/${id}` }], tr('씬 지우기')); };
const addSequence = () => { const q = S.film.sequences, id = fresh('q', q.map(x => x.id)); return save([{ op: 'set', path: `film/sequences/${id}`, value: { id, title: tr`시퀀스 ${q.length + 1}`, scenes: [] } }], tr('시퀀스 추가')); };
const moveSequence = (id, d) => { const q = clone(S.film.sequences), i = q.findIndex(x => x.id === id), [x] = q.splice(i, 1); q.splice(i + d, 0, x); return arrange(q, tr('시퀀스 순서')); };

export const choose = safe(async id => { await open(id, 0); A.tab = '작품'; renderPanel(); draw(); });
export const enter = safe(async (id, t = 0) => { await setMode('scene'); await open(id, t); });
/** 이 씬부터 편집본으로 이어 본다. */
export const watch = safe(async id => { await setMode('cut'); await goScene(id); play(); });

// ── 그리기
export function draw() {
  if (!A.board) return; const all = order(), total = all.reduce((n, id) => n + lengthOf(id), 0), b = $('board'), y = b.scrollTop, Q = S.film.sequences; let n = 0;
  const card = id => {
    const s = S.scenes[id], notes = S.notes.filter(x => x.scene === id && x.status !== 'done').length, locked = s.shots.filter(x => x.status === 'locked').length; let a = 0;
    return h('div', { class: `card ${id === A.scene ? 'sel' : ''}`, 'data-s': id, tabIndex: 0, role: 'button', 'aria-label': tr`${n + 1}번 씬 ${s.title ?? id}`, onkeydown: e => { if (e.key === 'Enter') enter(id); } },
      h('header', {}, h('b', {}, `${++n}. ${s.title ?? id}`), h('small', {}, sec(lengthOf(id)))),
      h('div', { class: `frames ${s.shots.length === 1 ? 'one' : ''}` }, ...s.shots.slice(0, s.shots.length > 6 ? 5 : 6).map((x, i) => { const c = { scene: id, shot: x.id, from: a, to: x.end }; a = x.end; return h('div', { class: 'frame', title: x.action ?? '', style: `background-image:${picture(c) ? `url(${picture(c)})` : ''}` }, h('i', {}, i + 1)); }), s.shots.length > 6 && h('div', { class: 'frame more' }, `＋${s.shots.length - 5}`)),
      h('p', { class: s.memo ? '' : 'empty' }, s.memo || s.shots.map(x => x.action).filter(Boolean)[0] || tr('아직 적은 내용이 없습니다')),
      h('footer', {}, h('span', {}, called(S.sets[s.set]?.name) ?? s.set), s.light?.preset && h('span', {}, LIGHT[s.light.preset]), h('span', { class: locked === s.shots.length ? 'good' : '' }, locked ? tr`확정 ${locked}/${s.shots.length}` : tr`${s.shots.length}컷`), notes > 0 && h('span', { class: 'on' }, tr`노트 ${notes}`), h('span', { class: 'grow' }), h('button', { onclick: e => { e.stopPropagation(); enter(id); } }, tr('열기'))));
  };
  b.replaceChildren(
    h('div', { class: 'whole', 'aria-label': tr('작품 전체 길이') }, ...Q.flatMap((q, i) => q.scenes.map(id => h('button', { class: `${id === A.scene ? 'sel' : ''} hue${i % 4}`, style: `flex:${lengthOf(id)}`, title: `${S.scenes[id].title ?? id} · ${sec(lengthOf(id))}`, onclick: () => choose(id) }, S.scenes[id].title ?? id)))),
    h('div', { class: 'row' }, h('p', {}, tr`${sec(total)} · 씬 ${all.length}개. 카드를 끌면 순서가 바뀌고, 두 번 누르면 그 씬이 열립니다.`), h('span', { class: 'grow' }), h('button', { class: 'main', onclick: () => watch(all[0]) }, icon('play'), tr('처음부터 보기'))),
    ...Q.map((q, i) => h('section', { class: `seq hue${i % 4}`, 'data-q': q.id }, h('header', {}, h('input', { value: q.title ?? '', placeholder: tr('시퀀스 이름'), 'aria-label': tr`시퀀스 ${i + 1} 이름`, onchange: e => save([{ op: 'set', path: `film/sequences/${q.id}/title`, value: e.target.value }], tr('시퀀스 이름')) }), h('small', {}, sec(q.scenes.reduce((n, id) => n + lengthOf(id), 0))), h('span', { class: 'grow' }), i > 0 && h('button', { onclick: () => moveSequence(q.id, -1), class: 'ghost sq', 'aria-label': tr('이 시퀀스 위로') }, icon('up')), i < Q.length - 1 && h('button', { onclick: () => moveSequence(q.id, 1), class: 'ghost sq', 'aria-label': tr('이 시퀀스 아래로') }, icon('down')), !q.scenes.length && Q.length > 1 && h('button', { onclick: () => save([{ op: 'remove', path: `film/sequences/${q.id}` }], tr('시퀀스 지우기')) }, tr('지우기'))),
      h('div', { class: 'cards' }, ...q.scenes.map(card), h('button', { class: 'plus', onclick: () => newScene(q.id) }, icon('plus'), tr('새 씬'))))),
    h('button', { class: 'addseq', onclick: addSequence }, icon('plus'), tr('시퀀스'))); b.scrollTop = y; clearTimeout(draw.w); draw.w = setTimeout(fill, 200);
}
async function fill() { // 그림이 없는 컷을 한 장씩 채운다
  if (!A.board || drag?.on || A.busy) return; for (const id of order()) { let a = 0; for (const [i, x] of S.scenes[id].shots.entries()) { const c = { scene: id, shot: x.id, from: a, to: x.end }; a = x.end; if (i > 5 || picture(c)) continue; const url = await picture(c, true); if (!A.board) return; const e = document.querySelector(`#board [data-s="${id}"] .frames`)?.children[i]; if (e && url && !e.classList.contains('more')) e.style.backgroundImage = `url(${url})`; draw.w = setTimeout(fill, 30); return; } }
}

// ── 끌기
let drag = null;
export function flowSetup() {
  const b = $('board'), slot = h('div', { class: 'slot' });
  b.addEventListener('pointerdown', e => { const el = e.target.closest('.card'); if (!el || e.button || e.target.closest('button') || e.pointerType === 'touch') return; drag = { el, id: el.dataset.s, x: e.clientX, y: e.clientY }; });
  addEventListener('pointermove', e => {
    if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (!drag.on && Math.hypot(dx, dy) < 6) return; if (!drag.on) { drag.on = true; drag.el.classList.add('moving'); document.body.classList.add('dragging'); }
    drag.el.style.transform = `translate(${dx}px,${dy}px)`; const r = b.getBoundingClientRect(); if (e.clientY < r.top + 40) b.scrollTop -= 12; else if (e.clientY > r.bottom - 40) b.scrollTop += 12;
    const row = [...b.querySelectorAll('.seq')].map(q => [q, q.getBoundingClientRect()]).find(([, r]) => e.clientY >= r.top && e.clientY <= r.bottom)?.[0]; if (!row) { slot.remove(); drag.to = null; return; }
    const cards = [...row.querySelectorAll('.card')].filter(c => c !== drag.el), next = cards.find(c => { const r = c.getBoundingClientRect(); return e.clientY < r.bottom && (e.clientX < r.left + r.width / 2 || e.clientY < r.top); }) ?? row.querySelector('.plus');
    if (slot.nextSibling !== next || slot.parentNode !== next.parentNode) next.before(slot); const q = S.film.sequences.find(q => q.id === row.dataset.q); drag.to = [q.id, next.dataset.s ? q.scenes.indexOf(next.dataset.s) : q.scenes.length];
  });
  addEventListener('pointerup', safe(async () => { const d = drag; drag = null; if (!d) return; slot.remove(); document.body.classList.remove('dragging'); d.el.classList.remove('moving'); d.el.style.transform = ''; if (!d.on) return choose(d.id); if (d.to) await moveScene(d.id, ...d.to); draw(); }));
  b.addEventListener('click', e => { const el = e.target.closest('.card'); if (el && e.pointerType === 'touch' && !e.target.closest('button')) choose(el.dataset.s); });
  b.addEventListener('dblclick', e => { const el = e.target.closest('.card'); if (el && !e.target.closest('button')) enter(el.dataset.s); });
}
