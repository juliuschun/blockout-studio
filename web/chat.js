// 가리킨 자리에서 말하기. 누른 물체, 누른 지점, 끌어 고른 구간이 말에 저절로 붙고, 답도 같은 자리에 달린다.
import { relay, tr } from './lang.js';
import { A, $, guard, h, open, paint, pause, say, seek, setMode, setRange, shot, shotName, timeline } from './app.js';
import { S, noteAction } from './store.js';
import { project } from './moment.js';
import { renderPanel } from './panels.js';
import { icon } from './icons.js';
import { nameOf } from './pic.js';

export const talk = n => n.msgs?.length ? n.msgs : [...(n.text ? [{ by: '감독', text: n.text }] : []), ...(n.reply ? [{ by: n.by ?? 'AI', text: n.reply }] : [])];
export const STATE = { open: tr('열림'), queued: tr('차례를 기다리는 중'), running: tr('고치는 중'), done: tr('고침'), failed: tr('실패'), confirm: tr('확인 필요') };
const sec = t => t.toFixed(1), busy = n => ['queued', 'running'].includes(n?.status), name = id => nameOf(id);
let box = null; // { at:[가로, 세로], id: 이어진 노트 }

/** 아래 입력칸에 무엇이 붙는지 보여 준다. */
export function chips() {
  if (!A.film) return; const s = shot(), chip = (t, off) => h('span', { class: 'chip' }, t, off && h('button', { type: 'button', 'aria-label': tr`${t} 빼기`, onclick: off }, icon('x', 12)));
  $('ctx').replaceChildren(h('span', {}, tr('함께 전달')), ...(A.range ? [chip(tr`구간 ${sec(A.range[0])}~${sec(A.range[1])}초`, () => setRange(null))] : [chip(A.cut ? tr`편집본 ${A.T.toFixed(2)}초 · ${shotName(s)}` : tr`${shotName(s)} ${A.t.toFixed(2)}초`)]), ...(A.pick ? [chip(name(A.pick), () => { A.pick = null; paint(); renderPanel(); chat(); })] : []), ...(A.spot && !A.pick ? [chip(tr('누른 자리'), () => { A.spot = null; chat(); })] : []), chip(tr('카메라')));
}
export function close() { box = null; $('bubble').hidden = true; $('bubble').replaceChildren(); }
export const isOpen = () => !!box;

/** 누른 자리에 말풍선을 연다. at은 화면(#view) 안의 비율. */
export function openAt(at, note = null, focus = true) {
  box = { at, id: note?.id ?? null }; const b = $('bubble'), input = h('textarea', { rows: 1, 'aria-label': tr('이 자리에서 말하기'), oninput: e => { e.target.style.height = 'auto'; e.target.style.height = `${Math.min(110, e.target.scrollHeight + 2)}px`; } });
  const send = guard(async kind => {
    const text = input.value.trim(), n = S.notes.find(x => x.id === box?.id); if (!text) return input.focus(); if (n && busy(n) && kind === 'request') return; input.value = ''; input.style.height = 'auto';
    try { if (n && kind === 'request') { const r = await noteAction('say', { id: n.id, text }); Object.assign(n, r); } else { const mine = box, made = await say(text, { quiet: true }, kind); if (!made) { if (!input.value) input.value = text; } else if (box === mine) box.id = made.id; } } catch (e) { input.value = text; throw e; }
    chat(); renderPanel(); timeline();
  });
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(S.demo || !S.editors.length ? 'note' : 'request'); } if (e.key === 'Escape') { e.stopPropagation(); close(); } });
  b.replaceChildren(h('header', {}, h('b', { id: 'b-title' }), h('span', { class: 'grow' }), h('button', { class: 'ghost', id: 'b-values', onclick: () => { A.tab = '물체'; renderPanel(); } }, tr('값 보기')), h('button', { class: 'ghost sq', 'aria-label': tr('닫기'), onclick: close }, icon('x'))), h('div', { id: 'b-talk', role: 'log' }), input, h('div', { class: 'row', id: 'b-send' }, h('button', { class: 'main', id: 'b-ai', onclick: () => send('request') }, tr('AI에게')), h('button', { id: 'b-note', onclick: () => send('note') }, tr('노트만'))));
  b.hidden = false; chat(); if (focus && matchMedia('(pointer:fine)').matches) input.focus({ preventScroll: true });
}
/** 말풍선 내용 갱신. 쓰던 글은 건드리지 않는다. */
export function chat() {
  chips(); if (!box) return; const b = $('bubble'), v = $('view'), n = S.notes.find(x => x.id === box.id); if (box.id && !n) return close();
  $('b-title').textContent = n ? (n.object ? name(n.object) + (n.range ? tr` · ${sec(n.range[0])}~${sec(n.range[1])}초` : '') : n.range ? tr`구간 ${sec(n.range[0])}~${sec(n.range[1])}초` : tr`${sec(n.t)}초`) : A.pick ? name(A.pick) : A.range ? tr`구간 ${sec(A.range[0])}~${sec(A.range[1])}초` : tr('이 자리'); $('b-values').hidden = !A.pick;
  if (!n && A.pick && A.range) $('b-title').textContent += tr` · ${sec(A.range[0])}~${sec(A.range[1])}초`;
  const t = $('b-talk'), key = JSON.stringify([n && talk(n), n?.status]);
  if (t.dataset.key !== key) { t.dataset.key = key; t.replaceChildren(...(n ? messages(n) : [])); t.scrollTop = 1e6; } t.hidden = !n;
  $('b-ai').disabled = busy(n) || (!S.demo && !S.editors.length); $('b-ai').textContent = busy(n) ? STATE[n.status] : tr('AI에게'); $('b-note').hidden = !!n; b.querySelector('textarea').placeholder = n ? tr('이어서 말하기') : A.range ? tr('이 구간을 어떻게 할까요?') : A.pick ? tr('이걸 어떻게 할까요?') : tr('여기를 어떻게 할까요?');
  const w = v.clientWidth, H = v.clientHeight, x = box.at[0] * w, y = box.at[1] * H, bw = b.offsetWidth, bh = b.offsetHeight; b.style.left = `${Math.max(8, Math.min(w - bw - 8, x + 70 + bw > w ? x - bw - 70 : x + 70))}px`; b.style.top = `${Math.max(8, Math.min(H - bh - 8, y - 20))}px`;
}
const act = (what, body) => guard(async () => { await noteAction(what, body); });
export const messages = n => [...talk(n).map(m => h('div', { class: `msg ${m.by === '감독' ? 'me' : ''}` }, m.by !== '감독' && h('small', {}, tr(m.by)), m.by === '스튜디오' ? relay(m.text) : m.text)), busy(n) && h('div', { class: 'msg wait' }, STATE[n.status], ' ', h('button', { onclick: act('cancel', { id: n.id }) }, tr('멈추기'))),
  n.status === 'failed' && h('div', { class: 'msg err' }, relay(n.reply)), n.status === 'confirm' && h('div', { class: 'msg warn' }, tr`아직 적용하지 않았습니다. 여러 씬이 함께 바뀝니다: ${n.affects.map(x => S.scenes[x]?.title ?? x).join(', ')}`, h('div', { class: 'row' }, h('button', { class: 'main', onclick: act('confirm', { id: n.id, yes: true }) }, tr('모두 바꾸기')), h('button', { onclick: act('confirm', { id: n.id, yes: false }) }, tr('적용 안 함'))))].filter(Boolean);

/** 노트가 가리키는 곳으로 가서 대화를 연다. */
export const visit = n => guard(async () => {
  pause(); await setMode('scene'); if (n.scene !== A.scene) await open(n.scene, n.t); setRange(n.range ?? null, true); seek(n.t); A.pick = A.film.byId.has(n.object) ? n.object : null; A.spot = n.point ?? null; paint(); renderPanel(); openAt(where(n) ?? [.5, .6], n);
})();
function where(n) { // 노트를 화면의 어디에 꽂을지. 물체에 단 노트는 물체를 따라간다.
  const a = A.film.byId.get(n.object), p = a ? A.film.at(a, A.t).pos.map((v, i) => v + (i === 1 ? .9 : 0)) : n.point; if (!p) return null;
  const q = project(p, A.film.cam), c = $('c').getBoundingClientRect(), v = $('view').getBoundingClientRect(); return q && q[0] > 0 && q[0] < 1 && q[1] > 0 && q[1] < 1 ? [(c.left - v.left + q[0] * c.width) / v.width, (c.top - v.top + q[1] * c.height) / v.height] : null;
}
export function pins() {
  const now = A.playing || A.free || !A.film ? [] : S.notes.filter(n => n.scene === A.scene && n.status !== 'done' && (n.range ? A.t >= n.range[0] - .01 && A.t < n.range[1] : Math.abs(n.t - A.t) < .3 && n.shot === shot().id)).map(n => [n, where(n)]).filter(x => x[1]);
  $('pins').replaceChildren(...now.map(([n, p]) => h('button', { class: `pin ${n.status}`, style: `left:${p[0] * 100}%;top:${p[1] * 100}%`, title: talk(n).at(-1)?.text ?? tr('녹음'), 'aria-label': tr`노트: ${talk(n).at(-1)?.text ?? tr('녹음')}`, onclick: () => visit(n) })));
}
