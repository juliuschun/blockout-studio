// 작품 고르기와 새 작품 만들기. 왼쪽 위의 작품 이름을 누르면 열린다.
import { tr } from './lang.js';
import { A, $, guard, h, say, toast } from './app.js';
import { S, call } from './store.js';
import { icon } from './icons.js';
import { ACCEPT, bring } from './sound.js';
import { renderPanel } from './panels.js';

const RATIO = { '16:9': [tr('가로'), 1280, 720], '2.39:1': [tr('영화'), 1280, 536], '1:1': [tr('정사각'), 1024, 1024], '9:16': [tr('세로'), 720, 1280] };
const HOW = [['empty', 'plus', tr('빈 화면에서'), tr('배경과 인물을 하나씩 놓습니다')], ['story', 'spark', tr('이야기를 적어서'), tr('AI가 첫 씬을 잡아 줍니다')], ['media', 'film', tr('영상이나 소리를 따라'), tr('원본을 나란히 두고 맞춥니다')]];
const want = { title: '', ratio: '16:9', how: 'empty', story: '', file: null }; let busy = false;
const dlg = () => $('films-dlg'), close = () => { if (!busy) dlg().close(); }, frame = (title, back, ...body) => dlg().replaceChildren(h('header', {}, back && h('button', { class: 'ghost sq', onclick: list, 'aria-label': tr('작품 목록으로') }, icon('left')), h('h2', {}, title), h('span', { class: 'grow' }), h('button', { class: 'ghost sq', onclick: close, 'aria-label': tr('닫기') }, icon('x'))), h('div', { class: 'body' }, ...body));
const ago = t => { const m = (Date.now() / 1000 - t) / 60; return m < 2 ? tr('방금') : m < 60 ? tr`${Math.round(m)}분 전` : m < 1440 ? tr`${Math.round(m / 60)}시간 전` : tr`${Math.round(m / 1440)}일 전`; }, long = s => s >= 60 ? tr`${Math.floor(s / 60)}분 ${Math.round(s % 60)}초` : tr`${Math.round(s)}초`;
/** 새 작품 화면으로 곧장 열려면 make를 true로. */
export async function films(make = false) { if (dlg().open) return close(); if (!S.demo) S.films = (await call('/api/state')).films; make ? form() : list(); dlg().showModal(); dlg().querySelector('[autofocus],input')?.focus(); }
function list() {
  const go = guard(async id => { if (id === S.id) return close(); A.moving = true; await call('/api/film', { open: id }); location.reload(); });
  frame(tr('작품'), false, h('button', { class: 'big new', disabled: S.demo, onclick: form }, icon('plus', 20), h('span', {}, h('b', {}, tr('새 작품')), h('small', {}, S.demo ? tr('체험판에서는 만들 수 없습니다') : tr('제목만 정하면 바로 첫 씬이 열립니다')))),
    h('div', { class: 'list' }, ...(S.films ?? []).map(f => h('div', { class: 'shelf' }, h('button', { class: 'item film', 'aria-pressed': f.id === S.id, onclick: () => go(f.id) }, h('span', {}, h('b', {}, f.id === S.id ? S.film.title : f.title), h('small', {}, tr`씬 ${f.scenes ?? 0}개 · ${long(f.seconds ?? 0)}${f.ref ? tr(' · 원본 영상 있음') : ''}`)), h('small', {}, f.id === S.id ? tr('열려 있음') : f.time ? ago(f.time) : '')), S.mac && h('button', { class: 'ghost sq', title: tr('Finder에서 이 작품 폴더 보기'), 'aria-label': tr`${f.title} 폴더 보기`, onclick: guard(() => call('/api/reveal', { where: 'film', id: f.id })) }, icon('folder'))))),
    !S.demo && h('div', { class: 'place' }, h('p', {}, tr('모든 작품은 고칠 때마다 이 Mac의 아래 폴더에 자동으로 저장됩니다.'), h('code', {}, S.home)), S.mac && h('button', { onclick: guard(() => call('/api/reveal', { where: 'films' })) }, icon('folder'), tr('Finder에서 보기'))));
}
function form() {
  const title = h('input', { class: 'title', value: want.title, placeholder: tr('예: 비 오는 날의 추격'), maxLength: 120, 'aria-label': tr('새 작품 제목'), autofocus: true, oninput: e => { want.title = e.target.value; ready(); }, onkeydown: e => { if (e.key === 'Enter' && !e.isComposing) go.click(); } });
  const file = h('input', { type: 'file', accept: ACCEPT, hidden: true, onchange: e => { want.file = e.target.files[0] ?? null; if (want.file && !want.title) want.title = want.file.name.replace(/\.[^.]+$/, ''); form(); } });
  const go = h('button', { class: 'main wide-btn', onclick: guard(make) }, tr('만들고 시작하기')), ready = () => { go.disabled = !want.title.trim() || (want.how === 'media' && !want.file) || (want.how === 'story' && !want.story.trim()); }, no = !S.editors.length;
  frame(tr('새 작품'), true, h('label', { class: 'field' }, tr('제목'), title),
    h('div', { class: 'field', role: 'group', 'aria-label': tr('시작하는 방법') }, tr('어떻게 시작할까요?'), h('div', { class: 'choices', style: '--n:3' }, ...HOW.map(([id, i, t, d]) => h('button', { class: 'big', 'aria-pressed': want.how === id, disabled: id === 'story' && no, onclick: () => { want.how = id; form(); if (id === 'media' && !want.file) dlg().querySelector('input[type=file]').click(); } }, icon(i, 20), h('b', {}, t), h('small', {}, id === 'story' && no ? tr('연결된 AI가 없습니다') : d))))),
    want.how === 'story' && h('label', { class: 'field' }, tr('첫 씬 이야기'), h('textarea', { value: want.story, placeholder: tr('예: 밤 골목. 레드가 뛰어오다 막다른 벽 앞에서 멈추고, 뒤에서 차 불빛이 비친다.'), oninput: e => { want.story = e.target.value; ready(); } })),
    want.how === 'media' ? h('div', { class: 'field' }, tr('따라 만들 파일'), h('div', { class: 'row' }, h('button', { onclick: () => file.click() }, icon('film'), want.file ? tr('다른 파일') : tr('파일 고르기')), h('span', { class: 'dim' }, want.file?.name ?? tr('MP4, MOV, MP3, WAV 등'))), h('p', {}, tr('영상이면 화면 비율과 초당 장 수를 원본에 맞춥니다. 파일은 이 Mac의 작품 폴더에만 저장됩니다.')), file)
      : h('div', { class: 'field', role: 'group', 'aria-label': tr('화면 비율') }, tr('화면 비율'), h('div', { class: 'ratios' }, ...Object.entries(RATIO).map(([k, [t, w, hh]]) => h('button', { 'aria-pressed': want.ratio === k, onclick: () => { want.ratio = k; form(); } }, h('i', { style: `aspect-ratio:${w}/${hh};${w >= hh ? 'width:34px' : 'height:34px'}` }), h('span', {}, `${t} ${k}`))))), go);
  ready(); if (want.how === 'story') dlg().querySelector('textarea').focus(); else if (!want.title) title.focus();
}
async function make() {
  const [, width, height] = RATIO[want.how === 'media' ? '16:9' : want.ratio], done = id => { busy = false; sessionStorage.setItem('fresh', JSON.stringify({ id, story: want.how === 'story' ? want.story.trim() : '' })); location.reload(); };
  A.moving = busy = true; let id; try { id = (await call('/api/film', { title: want.title.trim(), width, height })).id; } catch (e) { A.moving = busy = false; throw e; } if (want.how !== 'media') return done(id);
  const step = h('p', { role: 'status' }), bar = h('i', {}); frame(tr('새 작품을 준비하고 있습니다'), false, step, h('div', { class: 'meter' }, bar), h('p', {}, tr('긴 영상은 몇 분 걸릴 수 있습니다. 창을 닫지 마세요.')));
  try { await bring(want.file, { setup: true, tell: (t, u) => { step.textContent = `${t} ${Math.round(u * 100)}%`; bar.style.width = `${u * 100}%`; } }); done(id); }
  catch (e) { step.className = 'err'; step.textContent = tr`작품은 만들었지만 파일을 넣지 못했습니다. ${e.message}`; step.after(h('button', { class: 'main', onclick: () => done(id) }, tr('파일 없이 열기'))); }
}
/** 방금 만든 작품이면 첫 씬에서 할 일을 보여 준다. */
export function welcome() {
  const f = JSON.parse(sessionStorage.getItem('fresh') ?? 'null'); if (f?.id !== S.id) return; sessionStorage.removeItem('fresh'); A.tab = '장면'; renderPanel(); toast(tr`"${S.film.title}" 작품을 만들었습니다`); if (f.story) say(tr`새 작품의 첫 씬입니다. 이 이야기로 배경, 인물, 동선, 컷과 카메라를 잡아 주세요: ${f.story}`, {}, 'request');
}
export function filmsSetup() { $('films').onclick = guard(() => films()); dlg().addEventListener('click', e => { if (e.target === dlg()) close(); }); dlg().addEventListener('cancel', e => { if (busy) e.preventDefault(); }); }
