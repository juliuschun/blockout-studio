// 카메라 탭. 이름 대신 지금 장면을 그 구도로 찍은 그림을 보고 고른다.
import { tr } from './lang.js';
import { A, addKey, camKey, editCamera, flushCamera, h, seek, setKey, shot, shotName, paint } from './app.js';
import { icon } from './icons.js';
import { S, clone } from './store.js';
import { btn, choice, choices, fold, group, row, sel, slider, two } from './ui.js';
import { fieldOf, keyTime, summary } from './path.js';
import { nameOf, preview, shotPic, unpreview } from './pic.js';
import { renderPanel } from './panels.js';
import { moveShelf } from './moves.js';
import { MOVES, framing, fullKey } from './engine/camera.js';
import { inspect } from './engine/check.js';

const SIZE = { '배경까지': '와이드', '전신': '풀샷', '허리까지': '미디엄', '얼굴 중심': '클로즈업', '얼굴 크게': '익스트림 클로즈업' };
const ANGLE = { '눈높이': k => ({ elevation: 2, roll: 0 }), '아래에서': () => ({ elevation: -14 }), '위에서': () => ({ elevation: 35 }), '바로 위에서': () => ({ elevation: 88 }), '90° 돌아서': k => ({ azimuth: k.azimuth + 90 }), '비스듬히': k => ({ roll: k.roll ? 0 : 14 }) };
const MAIN = [['고정', '고정', 'still'], ['다가가기', '밀고 들어가기', 'in'], ['멀어지기', '빠지기', 'out'], ['왼쪽으로 돌기', '왼쪽으로 돌기', 'orbitL'], ['오른쪽으로 돌기', '오른쪽으로 돌기', 'orbitR'], ['위로 올라가기', '크레인 업', 'rise']], MORE = [['위에서 내려오기', '크레인 다운', 'fall'], ['한 바퀴 돌기', '한 바퀴 돌기', 'around'], ['당겨 보기', '줌 인', 'zoom'], ['배경만 멀어지기', '돌리 줌', 'vertigo']];

/** 한 키를 고친다. '컷 전체'면 나머지 키도 같은 만큼 바뀌어 움직임이 그대로 남는다. */
export function spread(keys, i, patch) {
  const a = fullKey(keys[i]), b = { ...a, ...patch }; if (!A.whole) return keys.map((k, j) => j === i ? b : k);
  return keys.map((k, j) => { if (j === i) return b; k = fullKey(k); return { ...k, distance: k.distance * b.distance / a.distance, lens: k.lens * b.lens / a.lens, azimuth: k.azimuth + b.azimuth - a.azimuth, elevation: Math.max(-88, Math.min(88, k.elevation + b.elevation - a.elevation)), roll: k.roll + b.roll - a.roll, aim: k.aim.map((v, n) => v + b.aim[n] - a.aim[n]) }; });
}
export function cameraTab() {
  const f = A.film, s = shot(), c = s.camera, K = c.keys?.length ? c.keys : [{}], i = Math.min(A.key, K.length - 1), k = camKey(), aspect = S.film.width / S.film.height, who = f.byId.get([c.target].flat()[0]);
  const with_ = patch => ({ ...s, camera: { ...c, keys: spread(K, i, patch) } }), t0 = keyTime(f, s, fullKey(K[i])), put = (patch, label) => { setKey(patch, label); return flushCamera(); };
  const targets = Object.fromEntries(f.actors.filter(a => a.origin === 'scene' || a.id === c.target).map(a => [a.id, nameOf(a.id)])), tv = Array.isArray(c.target) ? (typeof c.target[0] === 'number' ? '#' : '&') : c.target;
  if (tv === '#') targets['#'] = tr('정해 둔 자리'); if (tv === '&') targets['&'] = c.target.map(x => nameOf(x)).join(' + '); if (A.pick && f.byId.has(A.pick)) targets[A.pick] = nameOf(A.pick);
  const warnings = checks().filter(w => w.shot === s.id), when = x => x.at < .02 ? tr('시작') : x.at > .98 ? tr('끝') : tr`${((s.end - s.start) * x.at).toFixed(1)}초`, locked = s.status === 'locked';
  const move = ([say, name, art]) => { const label = tr(say); const next = () => MOVES[name](fullKey(K[0])).map((x, j) => ({ ...x, at: j })), show = () => !locked && preview({ ...s, camera: { ...c, keys: next() } }, label); return h('button', { class: 'choice move', onpointerenter: e => e.pointerType === 'mouse' && show(), onpointerleave: unpreview, onclick: () => { const keys = next(); unpreview(); if (editCamera(c => { c.keys = keys; }, label, true)) A.key = 0; } }, h('i', {}, icon(art, 22)), h('span', {}, label)); };
  return [
    group(null, h('h2', {}, tr`${shotName(s)} · ${tv === '#' ? tr('정해 둔 자리를') : withObject(targets[tv] ?? nameOf(tv))} 촬영 중`), s.take && h('p', {}, tr('편집본에서만 쓰는 앵글입니다. 본편 카메라는 바뀌지 않습니다.')), locked && h('p', { class: 'warn' }, tr('확정한 컷이라 고칠 수 없습니다. 장면 탭에서 확정을 풀어 주세요.')), h('p', {}, tr`움직임: ${summary(f, s)}`),
      two(tr('찍을 대상'), sel(targets, tv, v => { if (v === '#' || v === '&') return; editCamera(c => { c.target = v; for (const k of c.keys) delete k.aim; }, tr`${nameOf(v)} 촬영`, true); }, tr('볼 대상'))), ...warnings.map(w => h('p', { class: 'warn' }, icon('warn'), w.text))),
    group(tr('언제의 구도를 바꿀까요?'), choices(3, ...K.map((x, j) => choice(shotPic(s, keyTime(f, s, fullKey(x))), when(fullKey(x)), () => { seek(keyTime(f, s, fullKey(x))); A.key = j; paint(); renderPanel(); }, { 'aria-pressed': j === i, 'aria-label': tr`카메라 키 ${j + 1}` })), h('button', { class: 'choice add', onclick: addKey, title: tr('재생 위치를 옮긴 뒤 누르면 그 순간의 구도가 하나 더 생깁니다 (K)') }, h('i', {}, icon('plus', 22)), h('span', {}, tr('이 순간에 추가')))),
      K.length > 1 && row(h('div', { class: 'seg', role: 'group', 'aria-label': tr('바꿀 범위') }, btn(tr('이 순간만'), () => { A.whole = false; paint(); renderPanel(); }, { 'aria-pressed': !A.whole }), btn(tr('컷 전체'), () => { A.whole = true; paint(); renderPanel(); }, { 'aria-pressed': !!A.whole })), h('span', { class: 'grow' }), btn(tr('이 순간 지우기'), () => { if (editCamera(c => c.keys.splice(i, 1), tr('카메라 키 지우기'), true)) A.key = 0; }, { class: 'del' })),
      K.length > 1 && h('p', {}, A.whole ? tr('아래에서 고르거나 화면을 끌면 컷 전체가 같은 만큼 바뀝니다. 움직임은 그대로입니다.') : tr`아래에서 고르거나 화면을 끌면 ‘${when(fullKey(K[i]))}’의 구도만 바뀝니다.`)),
    group(tr('얼마나 크게 찍을까요?'), choices(3, ...Object.entries(SIZE).map(([say, name]) => { const label = tr(say), p = framing(k, name, aspect, who?.def.kind), on = Math.abs(k.distance / p.distance - 1) < .06; return choice(shotPic(with_(p), t0), label, () => put(p, label), { 'aria-pressed': on, title: tr(name) }); }))),
    group(tr('얼마나 넓게 담을까요?'), wide(k), h('p', {}, tr('화면 위 지도의 주황색 부분이 지금 담기는 곳입니다.'))),
    group(tr('어디서 볼까요?'), choices(3, ...Object.entries(ANGLE).map(([say, fn]) => { const label = tr(say), p = fn(k); return choice(shotPic(with_(p), t0), label, () => put(p, label), { 'aria-pressed': Object.entries(p).every(([n, v]) => Math.abs(k[n] - v) < 1.5) }); }))),
    group(tr('어떻게 움직일까요?'), choices(3, ...MAIN.map(move)), fold('moves', tr('다른 움직임'), choices(3, ...MORE.map(move))), moveShelf(), h('p', {}, matchMedia('(hover:hover)').matches ? tr('마우스를 올리면 왼쪽 화면에서 미리 보여 줍니다.') : '')),
    fold('camera', tr('자세히 (숫자, 기준, 흔들림)'), slider(tr('거리 m'), k.distance, .3, 40, .05, v => setKey({ distance: v }, tr('카메라 거리'))), slider(tr('좌우 °'), k.azimuth, Math.min(-180, k.azimuth), Math.max(180, k.azimuth), 1, v => setKey({ azimuth: v }, tr('카메라 좌우 각도'))), slider(tr('높이 °'), k.elevation, -60, 88, .5, v => setKey({ elevation: v }, tr('카메라 높이 각도'))), slider(tr('기울기 °'), k.roll, -45, 45, 1, v => setKey({ roll: v }, tr('기울기'))),
      two(tr('따라가기'), sel({ pan: tr('제자리에서 따라 보기'), track: tr('대상과 함께 움직이기') }, c.move ?? 'track', v => editCamera(c => { c.move = v; }, v === 'pan' ? tr('제자리 카메라') : tr('함께 움직이는 카메라'), true), tr('카메라 몸체'))),
      two(tr('각도 기준'), sel({ world: tr('장면 방향'), subject: tr('대상이 보는 방향') }, c.space ?? 'world', v => { const d = 90 - f.heading(c.target, s.start); editCamera(c => { if ((c.space ?? 'world') === v) return; c.space = v; for (const k of c.keys) k.azimuth = Math.round(((k.azimuth + (v === 'subject' ? -d : d) + 540) % 360 + 360) % 360 - 180); }, tr('카메라 기준'), true); }, tr('각도 기준'))),
      slider(tr('흔들림'), c.handheld ?? 0, 0, 2, .05, v => editCamera(c => { if (v) c.handheld = v; else delete c.handheld; }, tr('핸드헬드'))), slider(tr('조리개 f'), c.fstop ?? 4, 1.2, 22, .1, v => editCamera(c => { c.fstop = v; }, tr('조리개'))), h('p', {}, tr('화면을 끌면 각도, 휠이나 두 손가락은 거리, Shift를 누르고 끌면 화면 중심이 바뀝니다. 이렇게 바꾼 것은 저장을 눌러야 남습니다.'))),
  ];
}
/** 화각. 오른쪽으로 갈수록 넓게. */
function wide(k) {
  const lo = Math.log(12), hi = Math.log(135), r = h('input', { type: 'range', min: 0, max: 1, step: .005, 'aria-label': tr('화각') }), out = h('b', {}), n = h('input', { type: 'number', value: Math.round(k.lens), 'aria-label': tr('렌즈 mm'), style: 'width:64px', onchange: e => { if (+e.target.value >= 8) { setKey({ lens: +e.target.value }, tr('렌즈')); flushCamera(); } } });
  const show = v => { out.textContent = tr`좌우 ${Math.round(fieldOf(v))}°`; }; r.value = (hi - Math.log(k.lens)) / (hi - lo); show(k.lens);
  r.oninput = () => { const v = Math.round(Math.exp(hi - r.value * (hi - lo))); n.value = v; show(v); setKey({ lens: v }, tr('렌즈')); }; r.onchange = () => flushCamera(); return h('div', { class: 'wide-row' }, h('span', {}, tr('좁게')), r, h('span', {}, tr('넓게')), out, h('label', {}, n, ' mm'));
}
/** 을/를 붙이기. */
export const withObject = w => { const c = w.charCodeAt(w.length - 1) - 0xac00; return `${w}${c >= 0 && c < 11172 ? (c % 28 ? tr('을') : tr('를')) : /[013678lmnr]$/i.test(w) ? tr('을') : tr('를')}`; };
let checked = [null, '', []];
export function checks() { const key = JSON.stringify(S.scenes[A.scene].shots.map(s => [s.end, s.camera])); if (A.playing || A.busy) return checked[2]; if (checked[0] !== A.film || checked[1] !== key) { checked = [A.film, key, checked[0] === A.film ? checked[2] : []]; clearTimeout(checks.w); const f = A.film; checks.w = setTimeout(() => { if (A.playing || A.busy || f !== A.film) { checked[1] = ''; return; } checked[2] = inspect(f); paint(); if (A.tab === '카메라' && checked[2].length) renderPanel(); }, 700); } return checked[2]; }
