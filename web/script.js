// 대본과 연기. film/lines = [{ id, t, end, who, of, text, voice, act, lang, off }], 시각은 완성본의 초다.
// 프롬프트에는 적어 두지 않고 내보낼 때마다 여기서 만들어 붙인다. 그래서 대사를 고쳐도 프롬프트가 오래되지 않는다.
import { called, tr } from './lang.js';
import { A, h, open as openScene, paint, save, setMode, toast } from './app.js';
import { S } from './store.js';
import { btn, fold, fresh, group, row, sel } from './ui.js';
import { icon } from './icons.js';
import { pieces, spot } from './sound.js';
import { tagOf } from './refs.js';

const lines = () => S.film.lines ?? [], r2 = v => +v.toFixed(2);
/** 이 컷(또는 { start, end } 구간)에서 나오는 대사와 연기. 여러 컷에 걸치면 가운데가 있는 컷의 것이다. from, to는 컷의 처음부터 잰 초. */
export function linesIn(sceneId, shot) {
  const P = pieces(sceneId, shot.start, shot.end);
  return lines().flatMap(l => { const m = (l.t + l.end) / 2, p = P.find(p => m >= p.T && m < p.T + p.len); return p ? [{ l, from: r2(Math.max(0, l.t - p.T + p.out)), to: r2(Math.min(shot.end - shot.start, l.end - p.T + p.out)) }] : []; });
}
const LANG = { ko: 'Korean', en: 'English', ja: 'Japanese', zh: 'Chinese', es: 'Spanish', fr: 'French', de: 'German', pt: 'Portuguese', hi: 'Hindi' };
const guess = s => /[가-힣]/.test(s) ? 'ko' : /[぀-ヿ]/.test(s) ? 'ja' : /[一-鿿]/.test(s) ? 'zh' : null;
const person = l => S.assets[l.of] ? `@${tagOf(S.assets[l.of])}` : l.who ? `the ${/^(the|a|an) /i.test(l.who) ? l.who.replace(/^\S+ /, '') : l.who}` : 'someone';
/** 프롬프트 뒤에 붙일 영문. 대사는 원래 말 그대로 따옴표에 넣는다. */
export function scriptText(sceneId, shot) {
  const L = linesIn(sceneId, shot), acts = L.filter(x => x.l.act), says = L.filter(x => x.l.text), at = x => `${x.from}-${x.to}s`, dot = s => s.trim().replace(/[.\s]+$/, '');
  return [acts.length && `Performance: ${acts.map(x => `${at(x)} ${person(x.l)}: ${dot(x.l.act)}`).join('; ')}.`,
    says.length && `Dialogue${says.length > 1 ? ', one speaker at a time' : ''}: ${says.map(x => { const lang = LANG[x.l.lang ?? guess(x.l.text)]; return `${at(x)} ${person(x.l)}${x.l.off ? ' (off-screen voice)' : ''} says${lang ? ` in ${lang}` : ''}${x.l.voice ? `, ${dot(x.l.voice)}` : ''}: "${x.l.text.replace(/["“”]/g, "'")}"`; }).join(' ')} No subtitles.`].filter(Boolean).join(' ');
}

const change = (l, patch, label) => { const v = { ...l, ...patch }; for (const k in v) if (v[k] === '' || v[k] === undefined || v[k] === false) delete v[k]; return save([{ op: 'set', path: `film/lines/${l.id}`, value: v }], label); };
let open = null;
function card(l, when, sceneId) {
  const cast = [...new Map((S.scenes[sceneId]?.actors ?? []).filter(a => S.assets[a.asset]?.kind === 'person').map(a => [a.asset, called(S.assets[a.asset].name) ?? a.asset])), ...(l.of && S.assets[l.of] ? [[l.of, called(S.assets[l.of].name) ?? l.of]] : [])], on = open === l.id;
  const name = called(S.assets[l.of]?.name) ?? l.who ?? tr('누구인지 없음'), area = (k, label, hint) => h('label', { class: 'f two' }, h('span', {}, label), h('textarea', { value: l[k] ?? '', 'aria-label': label, placeholder: hint, style: 'min-height:44px', onchange: e => change(l, { [k]: e.target.value.trim() }, label) }));
  const time = (k, label) => h('input', { type: 'number', step: .1, min: 0, value: r2(l[k]), 'aria-label': label, onchange: e => { const v = +e.target.value; if (e.target.value === '' || (k === 'end' ? v <= l.t : v >= l.end)) return toast(tr('끝이 시작보다 뒤여야 합니다'), true); change(l, { [k]: v }, label); } });
  return h('div', { class: 'line-card' }, h('button', { class: 'item', 'aria-expanded': on, onclick: async () => { open = on ? null : l.id; await visit(l); } }, h('span', {}, h('b', {}, name), ` ${l.text ?? (l.act ? `(${l.act})` : '')}`), h('small', {}, tr`${when.toFixed(1)}초`)),
    on && h('div', { class: 'inner' },
      row(sel({ '': l.who && !l.of ? l.who : tr('인물 고르기'), ...Object.fromEntries(new Map(cast)) }, l.of ?? '', v => change(l, v ? { of: v, who: S.assets[v].name ?? v } : { of: '' }, tr('말하는 인물')), tr('말하는 인물')), h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!l.off, onchange: e => change(l, { off: e.target.checked }, tr('화면 밖 목소리')) }), tr('화면 밖 목소리'))),
      area('text', tr('대사'), tr('말없는 연기면 비워 두세요')), area('voice', tr('말투'), tr('예: 떨리는 목소리로 천천히')), area('act', tr('연기'), tr('예: 눈을 피하며 주먹을 쥔다')),
      row(tr('시작'), time('t', tr('대사 시작')), tr('끝'), time('end', tr('대사 끝')), btn(tr('지우기'), () => save([{ op: 'remove', path: `film/lines/${l.id}` }], tr('대사 지우기')), { class: 'del' }))));
}
const visit = async l => { const p = spot(l.t); if (!p) return paint(); if (A.board) await setMode('scene'); await openScene(p.scene, p.t); };
/** 장면 탭: 고른 컷의 대본. */
export function shotScript(shot) {
  const L = linesIn(A.scene, shot), add = () => { const p = pieces(A.scene, A.t, shot.end)[0]; if (!p) return toast(tr('편집본에서 쓰지 않는 자리라 대사를 넣을 수 없습니다'), true); const id = fresh('l1', lines().map(l => l.id)), a = S.scenes[A.scene].actors?.find(a => a.id === A.pick && S.assets[a.asset]?.kind === 'person'); open = id; return save([{ op: 'set', path: `film/lines/${id}`, value: { id, t: r2(p.T), end: r2(p.T + Math.min(2, Math.max(.3, p.len))), ...(a ? { of: a.asset, who: S.assets[a.asset].name ?? a.asset } : {}), act: '' } }], tr('대사 넣기')); };
  return group(tr('대본과 연기'), ...L.map(x => card(x.l, x.from, A.scene)), !L.length && h('p', {}, tr('이 컷에는 아직 대사나 연기 지시가 없습니다.')), !S.demo && row(btn([icon('plus'), tr`${A.t.toFixed(1)}초에 넣기`], add)), L.length > 0 && h('p', {}, tr('내보낼 때 이 컷의 프롬프트 뒤에 자동으로 붙습니다.')));
}
/** 작품 탭: 대본 전체. */
export const filmScript = () => fold('script', tr`대본${lines().length ? tr` ${lines().length}줄` : ''}`, ...(lines().length ? lines().map(l => card(l, l.t, spot(l.t)?.scene)) : [h('p', {}, tr('씬을 열고 장면 탭의 "대본과 연기"에서 넣습니다. AI에게 "이 장면 대사 써 줘"라고 해도 됩니다.'))]));
