// 오른쪽 패널: 작품, 노트, 내보내기. 카메라는 tab-camera.js, 인물·소품은 tab-cast.js, 편집은 cut.js에 있다.
import { called, tr } from './lang.js';
import { A, $, at, flushCamera, guard, h, inShot, order, paint, pause, prepare, open, refresh, save, say, shot, shotName, timeline, toast } from './app.js';
import { S, call, clone, noteAction } from './store.js';
import { btn, choice, choices, fold, fresh, group, row, sel, two } from './ui.js';
import { dropScene, enter, newScene, nudge } from './flow.js';
import { cutList, cutTab } from './cut.js';
import { reelAny } from './reel.js';
import { icon } from './icons.js';
import { side } from './side.js';
import { STATE, messages, openAt, talk, visit } from './chat.js';
import { notes } from './live.js';
import { letGo } from './draft.js';
import { historyTab } from './history.js';
import { cameraTab } from './tab-camera.js';
import { castTab } from './tab-cast.js';
import { nameOf, unpreview } from './pic.js';
import { sounds } from './sound.js';
import { basicPrompt, isOld, material, movie, packageShot, suggest } from './export.js';
import { MAX, assetList, setCard } from './refs.js';
import { connectAI } from './connect.js';
import { filmScript, shotScript } from './script.js';
import { shotDetails } from './details.js';
import { takesTab } from './takes.js';

/** 지금 하는 일에 필요한 탭만 보여 준다. 맨 앞이 기본이다. */
const TABS = { flow: ['작품', '노트'], scene: ['장면', '카메라', '물체', '노트'], cut: ['편집', '카메라', '물체', '노트'] };
const OUT = { 내보내기: tr('내보내기'), 내역: tr('수정 내역'), 영상: tr('AI 영상') }, LABEL = { 물체: tr('인물·소품'), 노트: tr('노트·채팅') }, STATUS = { draft: tr('작업 중'), review: tr('검토 중'), locked: tr('확정') }, LIGHT = { day: tr('낮'), overcast: tr('흐림'), dusk: tr('노을'), night: tr('밤'), indoor: tr('실내') };

export function renderPanel() {
  if (!A.film) return; side(); const list = TABS[A.board ? 'flow' : A.cut ? 'cut' : 'scene'], out = OUT[A.tab], left = S.notes.filter(n => n.status !== 'done').length; if (!out && !list.includes(A.tab)) A.tab = list[0]; $('export').setAttribute('aria-pressed', A.tab === '내보내기'); $('history').setAttribute('aria-pressed', A.tab === '내역'); $('takes').setAttribute('aria-pressed', A.tab === '영상');
  const names = JSON.stringify([out, list, left]); if ($('tabs').dataset.key !== names) { $('tabs').dataset.key = names; $('tabs').replaceChildren(...(out ? [h('b', {}, out), h('button', { class: 'x', onclick: () => toggleOut(A.tab) }, icon('x'), tr('닫기'))] : list.map(t => h('button', { role: 'tab', 'data-tab': t, onclick: () => { A.tab = t; A.shelf = false; renderPanel(); $('panel').scrollTop = 0; } }, `${LABEL[t] ?? tr(t)}${t === '노트' && left ? ` ${left}` : ''}`)))); }
  for (const b of $('tabs').querySelectorAll('[data-tab]')) b.setAttribute('aria-selected', b.dataset.tab === A.tab);
  const p = $('panel'), a = document.activeElement; if (p.contains(a) && /TEXTAREA/.test(a.tagName)) return; // 글 쓰는 중에는 다시 그리지 않는다
  if (A.playing && A.tab !== '카메라') return; unpreview(); const y = p.scrollTop, focus = p.contains(a) ? a.getAttribute('aria-label') : null;
  p.replaceChildren(...({ 작품: filmTab, 장면: sceneTab, 편집: cutTab, 카메라: cameraTab, 물체: castTab, 노트: noteTab, 내보내기: exportTab, 내역: historyTab, 영상: takesTab })[A.tab]().filter(Boolean)); p.scrollTop = y;
  if (focus) p.querySelector(`[aria-label="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
}

let before = null;
/** 내보내기와 수정 내역은 어느 단계에서나 위쪽 단추로 열고 닫는다. */
export function toggleOut(tab) { if (!A.film || (tab !== '내보내기' && S.demo)) return; if (A.tab === tab) A.tab = before; else { if (!OUT[A.tab]) before = A.tab; A.tab = tab; want.scope = A.cut ? 'edit' : A.board ? 'all' : 'cut'; } renderPanel(); $('panel').scrollTop = 0; }

// ── 작품: 흐름 화면에서
function filmTab() {
  const f = S.film, total = order().reduce((n, id) => n + S.scenes[id].shots.at(-1).end, 0), shots = order().flatMap(id => S.scenes[id].shots), sure = shots.filter(s => s.status === 'locked').length, seq = f.sequences.find(q => q.scenes.includes(A.scene));
  return [
    group(null, h('input', { class: 'title', value: f.title, 'aria-label': tr('작품 제목'), onchange: e => save([{ op: 'set', path: 'film/title', value: e.target.value }], tr('작품 제목')) }), h('div', { class: 'meter', role: 'img', 'aria-label': tr`컷 ${shots.length}개 중 ${sure}개 확정` }, h('i', { style: `width:${sure / shots.length * 100}%` })), h('p', {}, tr`컷 ${shots.length}개 중 ${sure}개 확정 · ${total >= 60 ? tr`${Math.floor(total / 60)}분 ` : ''}${Math.round(total % 60)}초`)),
    fold('assets', tr('영상 모델에 줄 인물·배경 이미지'), h('p', {}, tr('이 작품에 나오는 것입니다. 누르면 이미지와 이름표를 고칩니다.')), ...assetList()),
    group(tr('인물 모습'), h('div', { class: 'seg', role: 'group', 'aria-label': tr('인물 모습') }, btn(tr('단순하게'), () => save([{ op: 'remove', path: 'film/figures' }], tr('인물 모습')), { 'aria-pressed': !['detailed', 'core'].includes(f.figures) }), (f.figures === 'core' || S.scenes[A.scene].actors?.some(a => S.assets[a.asset]?.body === 'flyer')) && btn(tr('팔다리 없이'), () => save([{ op: 'set', path: 'film/figures', value: 'core' }], tr('인물 모습')), { 'aria-pressed': f.figures === 'core', title: tr('하늘을 나는 인물을 몸통과 머리만 그립니다. 가슴의 밝은 점이 앞입니다.') }), btn(tr('자세하게'), () => save([{ op: 'set', path: 'film/figures', value: 'detailed' }], tr('인물 모습')), { 'aria-pressed': f.figures === 'detailed' })), h('p', {}, tr('단순하게는 크기, 자세, 방향, 색만 남깁니다. 영상 모델이 블로킹 인물의 얼굴이나 손을 따라 그리지 않게 합니다. 동작과 카메라는 그대로입니다.'))),
    (order().some(id => S.scenes[id].fx?.length || S.scenes[id].hits?.length || S.scenes[id].wrecks?.length) || f.effects) && group(tr('빛과 연기 효과'), h('div', { class: 'seg', role: 'group', 'aria-label': tr('빛과 연기 효과') }, btn(tr('켜기'), () => save([{ op: 'remove', path: 'film/effects' }], tr('빛과 연기 효과')), { 'aria-pressed': f.effects !== 'off' }), btn(tr('끄기'), () => save([{ op: 'set', path: 'film/effects', value: 'off' }], tr('빛과 연기 효과')), { 'aria-pressed': f.effects === 'off' })), h('p', {}, tr('끄면 불빛, 고리, 연기만 사라집니다. 부서지는 돌과 물기둥, 카메라 흔들림은 남습니다. 영상 모델이 효과를 그대로 베낄 때 끕니다.'))),
    filmScript(),
    !S.demo && fold('place', tr('저장 위치'), h('p', {}, tr('고칠 때마다 자동으로 저장됩니다.')), h('code', {}, `${S.home}/${S.id}`), S.mac && row(btn([icon('folder'), tr('작품 폴더')], () => call('/api/reveal', { where: 'film', id: S.id })), btn([icon('export'), tr('내보낸 영상')], () => call('/api/reveal', {})))),
    aboutScene(), group(null, row(btn(tr('이 씬 열기'), () => enter(A.scene), { class: 'main' }), btn([icon('copy'), tr('복제')], () => newScene(seq.id, A.scene)), btn([icon('up'), tr('앞으로')], () => nudge(A.scene, -1)), btn([icon('down'), tr('뒤로')], () => nudge(A.scene, 1)), order().length > 1 && btn(tr('지우기'), () => dropScene(A.scene), { class: 'del' }))),
  ];
}
// ── 장면: 씬을 열었을 때
/** 나는 인물이 있는 씬에서만. 멀리 나는 컷은 팔다리 없이, 가까운 컷은 팔다리 있게 고른다. */
function shotLook(s, sc) {
  if (!s.figures && !sc.actors?.some(a => S.assets[a.asset]?.body === 'flyer')) return null;
  const pick = (v, t) => btn(t, () => save([v ? { op: 'set', path: at(`shots/${s.id}/figures`), value: v } : { op: 'remove', path: at(`shots/${s.id}/figures`) }], tr('컷의 인물 모습')), { 'aria-pressed': (s.figures ?? '') === v });
  return row(h('div', { class: 'seg full', role: 'group', 'aria-label': tr('컷의 인물 모습'), title: tr('이 컷에서만 인물의 모습을 바꿉니다. 이어지는 롱테이크에서는 한 가지로 둡니다.') }, pick('', tr('작품대로')), pick('simple', tr('팔다리 있게')), pick('core', tr('팔다리 없이'))));
}
function sceneTab() {
  const s = shot(), sc = S.scenes[A.scene], blank = !sc.actors?.length;
  return [
    blank && group(tr('여기서 시작하세요'), two(tr('1. 배경'), sel(Object.fromEntries(Object.values(S.sets).map(x => [x.id, x.id === 'empty' ? tr('아직 없음') : called(x.name) ?? x.id])), sc.set, v => save([{ op: 'set', path: at('set'), value: v }], tr('배경 고르기')), tr('배경 고르기'))), two(tr('2. 인물'), btn([icon('plus'), tr('인물이나 소품 넣기')], () => { A.tab = '물체'; A.shelf = true; renderPanel(); }, { class: sc.set === 'empty' ? '' : 'main' })), !S.demo && S.editors.length > 0 && two(tr('또는'), btn([icon('spark'), tr('말로 만들어 달라고 하기')], () => { $('words').placeholder = tr('예: 밤 골목에서 레드가 뛰어오다 멈춘다. 컷 두 개로'); $('words').focus(); })), h('p', {}, tr('다 놓은 뒤 카메라 탭에서 구도를 고르면 첫 컷이 됩니다.'))),
    group(tr`${s.index + 1}번 컷`, h('textarea', { value: s.action ?? '', 'aria-label': tr('컷 내용'), placeholder: tr('이 컷에서 일어나는 일'), onchange: e => save([{ op: 'set', path: at(`shots/${s.id}/action`), value: e.target.value }], tr('컷 내용')) }),
      row(h('div', { class: 'seg full', role: 'group', 'aria-label': tr('컷 상태') }, ...Object.entries(STATUS).map(([v, t]) => btn(t, () => save([{ op: 'set', path: at(`shots/${s.id}/status`), value: v }], tr`컷 ${t}`), { 'aria-pressed': (s.status ?? 'draft') === v })))), s.status === 'locked' && h('p', {}, tr('확정한 컷은 AI도 고치지 않습니다.')), shotLook(s, sc),
      row(btn([icon('split'), tr`${A.t.toFixed(1)}초에서 나누기`], splitShot), A.film.shots.length > 1 && btn(tr('컷 지우기'), () => save([{ op: 'remove', path: at(`shots/${s.id}`) }], tr('컷 지우기')), { class: 'del' }))),
    shotScript(s), shotDetails(s), aboutScene(), S.scenes[A.scene].set !== 'empty' && fold('setrefs', tr`배경 참고 이미지: ${called(A.film.set.name) ?? ''}`, setCard()),
  ];
}
function aboutScene() {
  const sc = S.scenes[A.scene];
  return group(tr('이 씬'), h('input', { value: sc.title ?? '', 'aria-label': tr('씬 제목'), onchange: e => save([{ op: 'set', path: at('title'), value: e.target.value }], tr('씬 제목')) }), h('textarea', { value: sc.memo ?? '', 'aria-label': tr('씬 메모'), placeholder: tr('이 씬의 이야기 (AI도 읽습니다)'), onchange: e => save([{ op: e.target.value.trim() ? 'set' : 'remove', path: at('memo'), value: e.target.value.trim() }], tr('씬 메모')) }),
    two(tr('배경'), sel(Object.fromEntries(Object.values(S.sets).map(x => [x.id, called(x.name) ?? x.id])), sc.set, v => save([{ op: 'set', path: at('set'), value: v }, ...(sc.overrides ? [{ op: 'remove', path: at('overrides') }] : [])], tr('세트 바꾸기')), tr('세트'))),
    two(tr('빛'), sel({ '': tr('배경 기본값'), ...LIGHT }, sc.light?.preset ?? '', v => save([v ? { op: 'set', path: at('light'), value: { preset: v } } : { op: 'remove', path: at('light') }], tr('빛 바꾸기')), tr('빛'))));
}
function splitShot() { const s = shot(), t = +A.t.toFixed(3); if (t - s.start < .2 || s.end - t < .2) return toast(tr('컷의 가운데쯤에서 나눠 주세요'), true); const ids = A.film.shots.map(x => x.id), id = fresh(`${s.id}-b`, ids), raw = clone(S.scenes[A.scene].shots.find(x => x.id === s.id)); if (s.status === 'locked') return toast(tr('확정한 컷입니다'), true); return save([{ op: 'set', path: at(`shots/${id}`), value: { ...raw, id } }, { op: 'set', path: at(`shots/${s.id}/end`), value: t }], tr('컷 나누기')); }

// ── 노트
function noteTab() {
  const rank = (a, b) => order().indexOf(a.scene) - order().indexOf(b.scene) || a.t - b.t, todo = S.notes.filter(n => n.status !== 'done').sort(rank), over = S.notes.filter(n => n.status === 'done').sort(rank), ready = todo.filter(n => talk(n).length && (n.status === 'failed' || (n.status === 'open' && talk(n).at(-1).by === '감독')));
  const act = (name, body) => guard(async () => { await noteAction(name, body); if (S.demo) { renderPanel(); timeline(); } else await notes(); }), s = shot();
  const card = n => { const sc = S.scenes[n.scene], i = sc?.shots.findIndex(x => x.id === n.shot) ?? -1, busy = ['queued', 'running'].includes(n.status), when = n.range ? tr`${n.range[0].toFixed(1)}~${n.range[1].toFixed(1)}초` : tr`${n.t.toFixed(1)}초`;
    return h('div', { class: `note ${n.status}` }, h('button', { class: 'to', title: tr('그 자리로 가기'), onclick: () => visit(n) }, n.still && h('img', { src: `/media/${n.id}.jpg`, alt: tr('노트를 남긴 화면'), loading: 'lazy' }), h('span', {}, h('b', {}, `${sc?.title ?? n.scene} · ${i >= 0 ? tr`${i + 1}번 컷` : tr('지워진 컷')}`), h('small', {}, `${when}${n.object ? ` · ${n.scene === A.scene ? nameOf(n.object) : n.object}` : ''}`)), h('span', { class: `st ${n.status}` }, STATE[n.status])),
      n.audio && h('audio', { src: `/media/${n.id}.webm`, controls: true, preload: 'none' }),
      n.audio && n.status === 'open' && talk(n).length < 2 ? h('textarea', { value: n.text, 'aria-label': tr`노트 ${n.id}`, placeholder: tr('받아쓰기가 없으면 내용을 적어 주세요'), onchange: guard(async e => { await noteAction('text', { id: n.id, text: e.target.value }); }) }) : h('div', { class: 'talk' }, ...messages(n)),
      !busy && row(sc && n.status !== 'done' && btn(talk(n).length > 1 ? tr('이어서 말하기') : tr('열기'), () => visit(n)), S.editors.length > 0 && ready.includes(n) && btn(n.status === 'failed' ? tr('다시 시도') : tr('AI에게'), act('apply', { ids: [n.id] })), h('span', { class: 'grow' }), n.status === 'open' && btn(tr('끝냄'), act('done', { id: n.id })), btn(tr('지우기'), act('remove', { id: n.id }), { class: 'del' }))); };
  return [
    !A.board && group(tr('지금 가리킨 곳'), h('p', { class: 'here' }, [A.cut ? tr('편집본') : null, shotName(s), A.range ? tr`${A.range[0].toFixed(1)}~${A.range[1].toFixed(1)}초` : tr`${A.t.toFixed(1)}초`, A.pick && nameOf(A.pick)].filter(Boolean).join(' · ')), h('p', {}, tr('화면에서 물체를 누르거나, 타임라인의 컷 띠를 끌어 구간을 고르면 바뀝니다.')), row(!S.demo && btn([icon('mic'), tr('말하기')], () => $('mic').click(), { class: 'main' }), btn([icon('note'), tr('글로 남기기')], () => openAt([.5, .6])))),
    group(todo.length ? tr`남은 노트 ${todo.length}` : null, ready.length > 1 && !S.demo && S.editors.length > 0 && btn(tr`${ready.length}개 한 번에 AI에게 맡기기`, act('apply', { ids: ready.map(n => n.id) })), ...todo.map(card), !todo.length && h('p', {}, tr('남은 노트가 없습니다. 이렇게 말해 보세요.')), !todo.length && h('ul', { class: 'eg' }, ...[tr('여기서 레드가 한 박자 더 망설이게'), tr('이 구간은 더 낮은 앵글로'), tr('차를 조금 더 늦게 들어오게')].map(x => h('li', {}, x)))),
    over.length > 0 && fold('done', tr`끝난 노트 ${over.length}`, ...over.map(card)), !S.demo && group(null, !S.editors.length && h('p', { class: 'warn' }, tr('AI가 아직 연결되지 않아 노트만 남길 수 있습니다.')), row(btn([icon('spark'), tr('AI 연결과 받아쓰기')], connectAI)))];
}

// ── 내보내기
const opt = { sound: true, blur: false, dof: false, depth: false, id: false, ai: false }, want = { what: 'movie', scope: 'cut' };
let stop = false;
function exportTab() {
  const f = A.film, s = shot(), m = suggest(f, s), text = tr`이 씬의 컷마다 영상 모델용 영문 prompt와 model을 써 줘. 확정한 컷은 건너뛰고, 카메라와 동선은 바꾸지 마. 인물과 배경은 @이름표로 불러. 대사와 연기는 내보낼 때 따로 붙으니 넣지 마.`, again = s => tr`${shotName(s)}(${s.id})의 영문 prompt만 지금 장면에 맞게 고쳐 줘. 있던 문장은 되도록 그대로 두고, 카메라나 동작이 달라진 부분만 바꿔. 다른 값은 건드리지 마. 대사와 연기는 내보낼 때 따로 붙으니 넣지 마.`, movies = want.what === 'movie';
  const check = (k, t) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: opt[k], onchange: e => { opt[k] = e.target.checked; } }), t), prompt = group(tr`${shotName(s)}에 쓸 영상 모델`, h('p', {}, tr`${m.model.replace('kling', 'Kling').replace('-', ' ')} 추천. ${m.why}.`));
  if (S.demo) return [h('p', {}, tr('체험판에서는 영상을 만들 수 없습니다. Mac에 설치한 버전에서 MP4, 깊이 영상, 컷별 자료 묶음을 내보냅니다.')), prompt, h('textarea', { value: s.prompt || basicPrompt(f, s), readOnly: true, 'aria-label': tr('프롬프트') })];
  const done = (r, dir) => { A.last = { ...r, dir }; renderPanel(); }, film = (list, path, dir) => run(async o => done(await movie(A.gl, await list(), path, o), dir)), locked = order().flatMap(id => S.scenes[id].shots.filter(s => s.status === 'locked').map(s => [id, s.id]));
  const scopes = movies ? { edit: [tr('편집본'), tr('자르고 B롤을 덮은 완성본'), () => film(() => cutList(), ['edit.mp4'], '')], cut: [shotName(s), tr`${(s.end - s.start).toFixed(1)}초`, () => film(() => [range(f, s)], [A.scene, `shot-${s.take ? s.id : s.index + 1}.mp4`], A.scene)], scene: [tr('이 씬'), tr`${f.duration.toFixed(1)}초`, () => film(() => [{ film: f, from: 0, to: f.frames }], [`${A.scene}.mp4`], '')], all: [tr('모든 씬 이어서'), tr`씬 ${order().length}개`, () => film(() => order().map(id => ({ scene: id, from: 0, to: Math.max(1, Math.round((S.scenes[id].shots.at(-1)?.end ?? 5) * S.film.fps)), load: () => prepare(id) })), ['film.mp4'], '')] }
    : { ...(s.take ? {} : { cut: [shotName(s), tr`${(s.end - s.start).toFixed(1)}초`, () => pack([[A.scene, s.id]])] }), scene: [tr('이 씬의 모든 컷'), tr`컷 ${f.shots.length}개`, () => pack(f.shots.map(s => [A.scene, s.id]))], sure: [tr('확정한 컷 모두'), tr`컷 ${locked.length}개`, () => pack(locked)] };
  const scope = scopes[want.scope] ? want.scope : Object.keys(scopes)[0], big = (v, t, d) => h('button', { class: 'big', 'aria-pressed': want.what === v, onclick: () => { want.what = v; renderPanel(); } }, h('b', {}, t), h('small', {}, d));
  return [
    !S.ffmpeg && h('p', { class: 'err' }, tr('FFmpeg가 없어 영상을 만들 수 없습니다. 터미널에서 brew install ffmpeg 를 실행하세요.')),
    group(tr('무엇을 만들까요?'), big('movie', tr('영상 파일'), tr('블록아웃을 바로 재생할 수 있는 MP4')), big('pack', tr('AI 영상 제작용 자료'), tr('컷마다 클립, 첫·끝 장면, 영문 프롬프트, 참고 이미지'))),
    group(tr('어디까지?'), h('div', { class: 'list' }, ...Object.entries(scopes).map(([v, [t, d]]) => h('button', { class: 'item', 'aria-pressed': v === scope, onclick: () => { want.scope = v; renderPanel(); } }, t, h('small', {}, d))))),
    group(null, btn(movies ? tr('영상 만들기') : tr('자료 만들기'), scopes[scope][2], { class: 'main wide-btn', id: 'make', disabled: !S.ffmpeg }), h('p', {}, tr`${S.film.width}×${S.film.height} · 초당 ${S.film.fps}장${sounds().length ? '' : tr(' · 소리 없음')}`), sounds().length > 0 && check('sound', tr('소리 넣기')), movies && reelAny() && check('ai', tr('AI 영상이 있는 곳은 AI 영상으로')),
      fold('export', tr('화질과 덧붙일 것'), row(check('blur', tr('빠른 움직임 흐리게')), check('dof', tr('초점 밖 흐리게'))), !movies && row(check('depth', tr('깊이 영상')), check('id', tr('물체 구분 영상'))))),
    !movies && !s.take && packGroup(f, s),
    A.last && group(tr('결과'), A.last.url && h('video', { src: `${A.last.url}?${Date.now()}`, controls: true, style: 'width:100%' }), h('p', {}, A.last.path ?? ''), row(A.last.url && h('a', { href: A.last.url, download: '', style: 'color:var(--on)' }, tr('내려받기')), S.mac && btn(tr('Finder에서 보기'), () => call('/api/reveal', { dir: A.last.dir })))),
    prompt, isOld(A.scene, s) && group(null, h('p', { class: 'warn' }, tr('이 컷은 프롬프트를 쓴 뒤에 장면이 바뀌었습니다.')), row(btn([icon('spark'), tr('이 컷만 다시 쓰기')], () => say(again(s), {}, 'request'), { disabled: !S.editors.length }), btn(tr('그대로 쓰기'), () => save([{ op: 'set', path: inShot(s, 'promptOf'), value: 'now' }], tr('프롬프트 확인'))))),
    fold('prompt', tr('프롬프트와 모델 고치기'), h('textarea', { value: s.prompt ?? '', placeholder: basicPrompt(f, s), 'aria-label': tr('영문 프롬프트'), style: 'min-height:150px', onchange: e => save([{ op: e.target.value.trim() ? 'set' : 'remove', path: inShot(s, 'prompt'), value: e.target.value.trim() }], tr('프롬프트')) }), h('p', {}, tr('비워 두면 장면 값으로 만든 기본 문장을 씁니다.')), btn(tr('이 씬 프롬프트를 AI로 쓰기'), () => say(text, {}, 'request'), { disabled: !S.editors.length }),
      two(tr('모델'), sel({ '': tr`자동: ${m.model}`, 'kling-4.0': tr('Kling 4.0 (참고 영상)'), 'kling-4.5': tr('Kling 4.5 (첫·끝 프레임)') }, s.model ?? '', v => save([{ op: v ? 'set' : 'remove', path: inShot(s, 'model'), value: v }], tr('영상 모델')), tr('영상 모델'))), h('p', {}, tr('길이 제한은 2026년 12월 24일 조사 기준입니다.')),
      h('h4', {}, tr('작품 전체 분위기 (영문)')), h('textarea', { value: S.film.look ?? '', 'aria-label': tr('분위기'), onchange: e => save([{ op: 'set', path: 'film/look', value: e.target.value }], tr('분위기')) })),
  ];
}
/** 이 컷의 자료에 들어갈 이미지. 눌러서 빼거나 넣는다. */
function packGroup(f, s) {
  const { list, picked, prompt } = material(f, s), on = new Set(picked.map(p => p.key)), all = list.flatMap(x => x.pics.map(p => ({ ...p, x }))), put = keys => save([{ op: keys ? 'set' : 'remove', path: inShot(s, 'refs'), value: keys }], tr('넣을 이미지')), bare = list.filter(x => !x.pics.length && !x.w.element && x.d.id !== 'empty' && x.d.kind !== 'prop'), byName = S.film.callBy === 'element';
  const flip = p => { if (on.has(p.key)) return put(picked.filter(q => q.key !== p.key).map(q => q.key)); if (picked.length >= MAX) return toast(tr`이미지는 ${MAX}장까지입니다. 하나를 먼저 빼 주세요`, true); return put([...picked.map(q => q.key), p.key]); };
  return group(tr`${shotName(s)}에 넣을 이미지 ${picked.length}/${MAX}`, h('p', {}, all.length ? tr('이 컷에 보이는 것만 골랐습니다. 눌러서 빼거나 넣을 수 있습니다.') : tr('이 컷에 보이는 인물과 배경에 아직 이미지가 없습니다.')),
    all.length > 0 && h('div', { class: 'slots' }, ...all.map(p => h('div', { class: 'slot-img' }, h('button', { class: 'full', 'aria-pressed': on.has(p.key), style: `background-image:url(/refs/${p.file})`, 'aria-label': `${called(p.x.d.name) ?? p.x.d.id} ${p.label}`, onclick: () => flip(p) }, on.has(p.key) && h('b', {}, picked.findIndex(q => q.key === p.key) + 1)), h('span', {}, `${called(p.x.d.name) ?? p.x.d.id} · ${p.label}`)))), s.refs && row(btn(tr('자동으로 고르기'), () => put(null))),
    bare.length > 0 && h('p', { class: 'warn' }, tr`이미지 없음: ${bare.map(x => called(x.d.name) ?? x.d.id).join(', ')}. 인물·소품 탭이나 작품 탭에서 넣을 수 있습니다.`),
    h('div', { class: 'seg', role: 'group', 'aria-label': tr('프롬프트에서 부르는 방식') }, btn(tr('이미지 순서로 (@Image1)'), () => save([{ op: 'remove', path: 'film/callBy' }], tr('부르는 방식')), { 'aria-pressed': !byName }), btn(tr('힉스필드 등록 이름으로'), () => save([{ op: 'set', path: 'film/callBy', value: 'element' }], tr('부르는 방식')), { 'aria-pressed': byName })),
    byName && list.some(x => !x.w.element) && h('p', {}, tr('등록 이름을 적지 않은 것은 이미지 순서로 부릅니다.')), fold('final', tr('실제로 나갈 프롬프트'), h('p', { class: 'final' }, prompt), btn([icon('copy'), tr('복사')], async () => { await navigator.clipboard.writeText(prompt); toast(tr('복사했습니다')); })));
}
export const range = (film, s) => ({ film, forced: s.take ? s : null, from: Math.round(s.start * film.fps), to: Math.round(s.end * film.fps) });
export async function run(job, over = tr('내보냈습니다')) {
  pause(); await flushCamera(); letGo(); if (A.busy) return; stop = false; const b = $('busy'), t = h('div', {}, tr('준비 중')), here = [A.scene, A.t]; b.replaceChildren(t, h('button', { onclick: () => { stop = true; } }, tr('멈추기'))); b.hidden = false; A.pick = null; const free = A.free; A.free = false; paint(); A.busy = true; A.film.forced = null;
  A.gl.domElement.style.visibility = 'hidden';
  try { await job({ ...opt, stop: () => stop, onProgress: (n, all) => { t.textContent = tr`${A.step ?? ''}${n} / ${all} 프레임`; } }); if (over) toast(over); } finally { A.busy = false; A.step = ''; A.gl.domElement.style.visibility = ''; b.hidden = true; A.free = free; if (A.cut) await refresh(); else await open(here[0], here[1]); }
}
const pack = list => { if (!list.length) return toast(tr('확정한 컷이 없습니다'), true); return run(async o => { let i = 0; for (const [id, sid] of list) { A.step = tr`컷 ${++i}/${list.length} · `; const film = await prepare(id); await packageShot(A.gl, film, film.shots.find(s => s.id === sid), o); } A.last = { path: tr`자료 ${list.length}개를 exports 폴더에 만들었습니다`, dir: list.length === 1 || new Set(list.map(x => x[0])).size === 1 ? list[0][0] : '' }; }); };
