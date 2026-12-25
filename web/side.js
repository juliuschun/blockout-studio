// 왼쪽 사이드바. 어디를 작업할지는 모두 여기서 고른다: 전체 흐름, 씬, 편집본. 오른쪽은 고른 것을 고치는 곳이다.
import { LANG, tr } from './lang.js';
import { connectAI } from './connect.js';
import { A, $, flushCamera, guard, h, order } from './app.js';
import { icon } from './icons.js';
import { S, call } from './store.js';
import { enter, lengthOf, newScene } from './flow.js';
import { picture } from './cut.js';

const small = () => { const v = localStorage.getItem('side'); return v ? v === 'small' : innerWidth < 1200; };
let seen = '';
export function side() {
  if (!A.film) return; const at = A.board ? 'flow' : A.cut ? 'cut' : A.scene, notes = id => S.notes.filter(n => n.scene === id && n.status !== 'done').length;
  const scene = id => { const x = S.scenes[id]; let c = { scene: id, shot: x.shots[0].id, from: 0, to: x.shots[0].end }; return { id, title: x.title ?? id, long: lengthOf(id), cuts: x.shots.length, sure: x.shots.filter(s => s.status === 'locked').length, notes: notes(id), c, url: picture(c) }; };
  const Q = S.film.sequences.map(q => ({ id: q.id, title: q.title, list: q.scenes.map(scene) })), key = JSON.stringify([at, Q.map(q => ({ ...q, list: q.list.map(x => ({ ...x, url: x.url?.length })) })), S.film.edit?.clips.length]); if (key === seen) return; seen = key;
  for (const [m, on] of [['flow', A.board], ['cut', !!A.cut]]) $(`m-${m}`).setAttribute('aria-current', on ? 'page' : 'false');
  let n = 0; $('scenes').replaceChildren(...Q.flatMap((q, i) => [Q.length > 1 && h('h4', {}, q.title || tr`시퀀스 ${i + 1}`), ...q.list.map(x => h('button', { class: 'go', 'data-go': x.id, title: tr`${++n}. ${x.title} · ${x.long.toFixed(1)}초 · 컷 ${x.cuts}개`, 'aria-current': at === x.id ? 'page' : 'false', onclick: guard(() => enter(x.id)) },
    h('span', { class: 'pic', 'data-pic': x.id, style: x.url ? `background-image:url(${x.url})` : '' }, h('i', {}, n)), h('span', { class: 'name' }, h('b', {}, x.title), h('small', {}, tr`${x.long.toFixed(1)}초 · 컷 ${x.cuts}${x.sure ? tr` · 확정 ${x.sure}` : ''}`)), x.notes > 0 && h('span', { class: 'badge', title: tr`남은 노트 ${x.notes}개` }, x.notes)))]).filter(Boolean));
  crumb(at); clearTimeout(side.w); side.w = setTimeout(fill, 400);
}
function crumb(at) { const q = S.film.sequences.find(q => q.scenes.includes(at)); $('where').replaceChildren(...(at === 'flow' ? [tr('전체 흐름')] : at === 'cut' ? [tr('편집본')] : [S.film.sequences.length > 1 && h('span', {}, `${q?.title ?? ''} ›`), ` ${order().indexOf(at) + 1}. ${S.scenes[at].title ?? at}`]).filter(Boolean)); }
/** 그림이 없는 씬을 화면이 쉴 때 한 장씩 채운다. */
async function fill() {
  const id = order().find(id => { const s = S.scenes[id].shots[0]; return !picture({ scene: id, shot: s.id, from: 0, to: s.end }); }); if (!id) return; if (A.playing || A.busy || A.previewing) { side.w = setTimeout(fill, 600); return; }
  const s = S.scenes[id].shots[0]; let url; try { url = await picture({ scene: id, shot: s.id, from: 0, to: s.end }, true); } catch (e) { return console.warn(e); } const e = $('scenes').querySelector(`[data-pic="${id}"]`); if (url && e) { e.style.backgroundImage = `url(${url})`; side.w = setTimeout(fill, 60); }
}

const HELP = [
  [tr('어디를 작업할까'), [[tr('작품'), tr('왼쪽 위의 작품 이름을 누르면 다른 작품을 열거나 새로 만듭니다.')], [tr('전체 흐름'), tr('모든 씬을 카드로 봅니다. 끌어서 순서를 바꾸고, 씬과 시퀀스를 더합니다.'), '1'], [tr('씬'), tr('한 장면의 컷, 카메라, 인물을 고칩니다.'), '2'], [tr('편집본'), tr('컷을 자르고 잇고 B롤과 소리를 얹습니다. 씬 원본은 바뀌지 않습니다.'), '3']]],
  [tr('씬에서 고치기'), [[tr('장면 탭'), tr('컷의 내용과 확정, 씬의 제목·이야기·배경·빛')], [tr('카메라 탭'), tr('그림을 보고 크기, 각도, 움직임을 고릅니다. 화면을 끌거나 휠을 돌리면 바꿔 보기만 하고, 저장을 눌러야 남습니다.')], [tr('인물·소품 탭'), tr('넣기, 자세, 이동, 밀기와 폭발')], [tr('노트·채팅 탭'), tr('남긴 노트와 AI의 답')]]],
  [tr('말로 고치기'), [[tr('화면에서 누르기'), tr('누른 물체나 자리를 가리켜 말합니다.'), 'Enter'], [tr('컷 띠 끌기'), tr('구간을 골라 말합니다.')], [tr('말하기'), tr('목소리로 지시합니다.'), 'R']]],
  [tr('단축키'), [[tr('재생, 멈춤'), '', tr('스페이스')], [tr('한 프레임씩'), '', '← →'], [tr('앞뒤 컷'), '', '[ ]'], [tr('이 순간에 구도 추가'), '', 'K'], [tr('자유 시점'), '', 'F'], [tr('블로킹과 AI 영상 바꿔 보기'), '', 'B'], [tr('카메라 지도'), '', 'M'], [tr('카메라 줄 접기, 펴기'), '', 'C'], [tr('원본 영상 나란히'), '', 'V'], [tr('바꿔 본 구도 저장, 원래대로'), '', 'Enter · Esc'], [tr('되돌리기'), '', '⌘Z'], [tr('수정 내역'), '', 'H'], [tr('AI 영상'), '', 'G'], [tr('사이드바 접기'), '', '\\']]],
];
export const toggleSide = () => { localStorage.setItem('side', small() ? 'wide' : 'small'); size(); };
const size = () => { document.body.classList.toggle('rail', small()); $('side-size').setAttribute('aria-expanded', !small()); };
export const help = () => $('help').open ? $('help').close() : $('help').showModal();
export function sideSetup() {
  size(); addEventListener('resize', size); $('side-size').onclick = toggleSide; $('m-new').onclick = guard(() => newScene((S.film.sequences.find(q => q.scenes.includes(A.scene)) ?? S.film.sequences[0]).id)); $('m-help').onclick = help; const other = LANG === 'en' ? 'ko' : 'en'; $('m-lang').querySelector('.name').textContent = other === 'en' ? 'English' : '한국어'; $('m-lang').onclick = guard(async () => { await flushCamera(); if (S.demo) localStorage.setItem('lang', other); else await call('/api/lang', { lang: other }); location.reload(); }); $('m-ai').hidden = S.demo; $('m-ai').onclick = guard(connectAI); $('ai-dlg').addEventListener('click', e => { if (e.target === $('ai-dlg')) e.target.close(); });
  $('help').replaceChildren(h('header', {}, h('h2', {}, tr('사용법')), h('span', { class: 'grow' }), h('button', { class: 'ghost sq', onclick: help, 'aria-label': tr('닫기') }, icon('x'))), h('div', { class: 'cols' }, ...HELP.map(([t, list]) => h('section', {}, h('h3', {}, t), h('dl', {}, ...list.map(([a, b, k]) => h('div', {}, h('dt', {}, a, k && h('kbd', {}, k)), b && h('dd', {}, b))))))));
  $('help').addEventListener('click', e => { if (e.target === $('help')) help(); });
}
