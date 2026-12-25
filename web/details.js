// 블로킹에서 뺀 디테일. scene/<씬>/details = [{ id, t, end, of, part, text, note, hide }], 시각은 씬의 처음부터 잰 초.
// 손으로 무엇을 잡았는지, 자세, 소품처럼 인형으로는 틀리기 쉬운 것을 글로 적어 둔다. 프롬프트에는 저장하지 않고 만들 때마다 여기서 읽어 붙인다.
// text는 모델에 보낼 영문, note는 감독이 읽는 말. hide가 "arms"면 그동안 블로킹에서 그 인물의 팔을, "all"이면 그 배우를 통째로 그리지 않는다(engine/scene.js).
import { called, tr } from './lang.js';
import { A, at, h, save, seek, toast } from './app.js';
import { S, call } from './store.js';
import { btn, fresh, group, row, sel } from './ui.js';
import { icon } from './icons.js';
import { CALL, tagOf } from './refs.js';
import { linesIn } from './script.js';

/** 무엇에 대한 것인지. server/check.py의 PARTS와 같아야 한다. */
const PARTS = { hands: [tr('손과 팔'), 'hands'], pose: [tr('자세'), 'pose'], face: [tr('표정과 시선'), 'face'], wear: [tr('옷차림'), 'clothing'], prop: [tr('소품'), 'props'], place: [tr('배경 물건'), 'surroundings'], light: [tr('빛'), 'light'], etc: [tr('그 밖'), ''] };
const all = id => S.scenes[id]?.details ?? [], r1 = v => +v.toFixed(1);
/** 구간에 걸린 디테일. */
export const detailsIn = (scene, from, to) => all(scene).filter(d => Math.min(d.end, to) - Math.max(d.t, from) > .05);
/** 프롬프트 뒤에 붙일 영문. 시각순으로 적고, 시각은 구간의 처음부터 잰 초로 바꾼다. video면 참고 영상보다 이 글을 따르라고 적는다. */
export function detailText(scene, from, to, video) {
  const L = detailsIn(scene, from, to).filter(d => d.text?.trim()); if (!L.length) return '';
  const who = d => { const a = S.scenes[scene].actors?.find(a => a.id === d.of), x = a && S.assets[a.asset]; return x ? `@${tagOf(x)}` : d.of ? `the ${d.of.replace(/-/g, ' ')}` : ''; };
  const when = d => d.t <= from + .1 && d.end >= to - .1 ? 'throughout' : `${r1(Math.max(d.t, from) - from)}-${r1(Math.min(d.end, to) - from)}s`;
  // 대문자로 시작하면 누구인지 스스로 밝힌 문장이다. 짧은 말이면 앞에 누구의 무엇인지 붙인다
  const say = d => { const s = d.text.trim().replace(/[.\s]+$/, ''), head = /^[A-Z]/.test(s) ? '' : [who(d), PARTS[d.part]?.[1]].filter(Boolean).join(', '); return `(${when(d)}) ${head ? `${head}: ` : ''}${s}.`; };
  const bare = video && L.some(d => d.hide === 'arms');
  return `Exact details to show${video ? `. ${CALL.video(1)} is simplified and can be wrong about hands, poses and props, so follow this text for them${bare ? ', and give every figure drawn there without arms complete, natural arms' : ''}` : ''}: ${L.map(say).join(' ')}`;
}

const change = (d, patch, label) => { const v = { ...d, ...patch }; for (const k in v) if (v[k] === '' || v[k] === undefined || v[k] === null) delete v[k]; return save([{ op: 'set', path: at(`details/${d.id}`), value: v }], label); };
let open = null;
const nameIn = id => { const a = S.scenes[A.scene].actors?.find(a => a.id === id); return a ? called(S.assets[a.asset]?.name) ?? a.asset : id; };
function card(d) {
  const on = open === d.id, person = S.assets[S.scenes[A.scene].actors?.find(a => a.id === d.of)?.asset]?.kind === 'person', cast = Object.fromEntries((S.scenes[A.scene].actors ?? []).filter(a => a.asset).map(a => [a.id, nameIn(a.id)])), what = PARTS[d.part]?.[0] ?? '';
  const area = (k, label, hint) => h('label', { class: 'f two' }, h('span', {}, label), h('textarea', { value: d[k] ?? '', 'aria-label': label, placeholder: hint, style: 'min-height:44px', onchange: e => change(d, { [k]: e.target.value.trim() }, label) }));
  const time = (k, label) => h('input', { type: 'number', step: .1, min: 0, value: +d[k].toFixed(2), 'aria-label': label, onchange: e => { const v = +e.target.value; if (e.target.value === '' || (k === 'end' ? v <= d.t : v >= d.end)) return toast(tr('끝이 시작보다 뒤여야 합니다'), true); change(d, { [k]: v }, label); } });
  return h('div', { class: 'line-card' }, h('button', { class: 'item', 'aria-expanded': on, onclick: () => { open = on ? null : d.id; seek(Math.min(d.end, Math.max(d.t, A.t))); } }, h('span', {}, h('b', {}, [d.of && nameIn(d.of), what].filter(Boolean).join(' · ')), ` ${d.note ?? d.text ?? ''}`), h('small', {}, `${r1(d.t)}~${r1(d.end)}`)),
    on && h('div', { class: 'inner' },
      row(sel({ '': tr('화면 전체'), ...cast, ...(d.of && !cast[d.of] ? { [d.of]: d.of } : {}) }, d.of ?? '', v => change(d, { of: v, hide: undefined }, tr('디테일의 대상')), tr('디테일의 대상')), sel(Object.fromEntries(Object.entries(PARTS).map(([k, x]) => [k, x[0]])), d.part ?? 'etc', v => change(d, { part: v }, tr('디테일 종류')), tr('디테일 종류'))),
      area('text', tr('모델에 보낼 글 (영문)'), tr('예: both hands grip the roll bar above his head')), korean(d.text) && h('p', { class: 'warn' }, tr('영문이면 모델이 더 잘 알아듣습니다.')), area('note', tr('메모'), tr('감독이 읽을 설명. 모델에는 보내지 않습니다')),
      d.of && row(tr('이동안 블로킹에'), sel({ '': tr('그대로 그리기'), ...(person ? { arms: tr('팔만 빼기') } : {}), all: tr('통째로 빼기') }, d.hide ?? '', v => change(d, { hide: v }, tr('블로킹에서 빼기')), tr('블로킹에서 빼기'))),
      row(tr('시작'), time('t', tr('디테일 시작')), tr('끝'), time('end', tr('디테일 끝')), btn(tr('지우기'), () => save([{ op: 'remove', path: at(`details/${d.id}`) }], tr('디테일 지우기')), { class: 'del' }))));
}
/** 장면 탭: 고른 컷의 디테일. 새로 넣으면 고른 구간이나 컷 전체에 걸린다. */
export function shotDetails(shot) {
  const L = detailsIn(A.scene, shot.start, shot.end), add = () => { const id = fresh('d1', all(A.scene).map(d => d.id)), [t, end] = A.range ?? [shot.start, shot.end], mine = S.scenes[A.scene].actors?.some(a => a.id === A.pick); open = id; return save([{ op: 'set', path: at(`details/${id}`), value: { id, t: +t.toFixed(3), end: +end.toFixed(3), part: mine ? 'hands' : 'etc', ...(mine ? { of: A.pick } : {}), text: '' } }], tr('디테일 넣기')); };
  return group(tr('디테일 기록'), ...L.map(card), !L.length && h('p', {}, tr('인형으로는 틀리기 쉬운 손, 자세, 소품을 글로 적어 두는 곳입니다.')), !S.demo && row(btn([icon('plus'), A.range ? tr('고른 구간에 넣기') : tr('이 컷에 넣기')], add)), L.length > 0 && h('p', {}, tr('AI 영상을 만들 때 프롬프트에 자동으로 들어갑니다.')));
}
/** 따옴표 안의 대사가 아닌 곳에 한글이 남았는지. */
export const korean = s => /[가-힣]/.test((s ?? '').replace(/["“][^"”]*["”]/g, ''));
/** 이 씬에 나오는 인물과 탈것의 외형 [[이름, 외형]]. 옮길 때 누구인지 알려 준다. */
const looks = () => [...new Map((S.scenes[A.scene]?.actors ?? []).map(a => [a.asset, S.assets[a.asset]]).filter(([, d]) => d?.look && ['person', 'vehicle'].includes(d.kind)))].map(([, d]) => [[d.name, `@${tagOf(d)}`].filter(Boolean).join(' '), d.look]);
/** 이름표나 외형이 바뀌었는지 알아보는 짧은 표시. 사람을 동물로 바꾸면 전에 옮긴 "the man"은 못 쓴다. */
const castKey = () => { let n = 2166136261; for (const c of looks().map(x => x.join(' ')).sort().join('|')) n = Math.imul(n ^ c.codePointAt(0), 16777619); return (n >>> 0).toString(36); };
/** 컷 내용의 영문. 한글로 적었으면 옮겨 둔 것이 지금 글과 지금 외형의 것일 때만 쓴다. */
export const actionText = s => !s.action?.trim() ? '' : !korean(s.action) ? s.action.trim() : s.actionEn?.of === s.action && (!s.actionEn.cast || s.actionEn.cast === castKey()) ? s.actionEn.text : '';
/** 이 구간의 프롬프트에 들어가야 하는데 아직 영문이 아닌 글. */
export function gaps(shots, from, to) {
  const out = [], put = (text, op, kind) => korean(text) && out.push({ text: text.replace(/\s+/g, ' ').trim(), op, kind });
  for (const s of shots) if (!s.prompt && s.action && !actionText(s)) put(s.action, t => ({ op: 'set', path: at(`${s.take ? 'takes' : 'shots'}/${s.id}/actionEn`), value: { of: s.action, text: t, cast: castKey() } }), '컷에서 일어나는 일');
  for (const d of detailsIn(A.scene, from, to)) put(d.text, t => ({ op: 'set', path: at(`details/${d.id}`), value: { ...d, text: t, note: d.note ?? d.text } }), '화면에 보일 디테일');
  for (const { l } of linesIn(A.scene, { start: from, end: to })) for (const k of ['act', 'voice']) put(l[k], t => ({ op: 'set', path: `film/lines/${l.id}/${k}`, value: t }), k === 'act' ? `${l.who ?? '인물'}의 연기` : '대사의 말투');
  return out;
}
/** 한 낱말로 적은 연기. 문맥 없이 옮기면 "말"이 horse가 되므로 여기서 바로 바꾼다. */
const ACTS = { 말: 'speaking', 말하기: 'speaking', 말함: 'speaking', 대화: 'talking', 외침: 'shouting', 고함: 'shouting', 비명: 'screaming', 속삭임: 'whispering', 웃음: 'laughing', 미소: 'smiling', 울음: 'crying', 한숨: 'sighing', 신음: 'groaning', 기침: 'coughing', 침묵: 'silent', 숨소리: 'breathing audibly', 노래: 'singing' };
const wish = G => ['각 줄의 "n1: " 같은 번호 뒤에 있는 글을 영상 모델에 줄 자연스러운 영문으로 옮겨 줘. 줄의 수와 차례, 줄 앞의 번호는 그대로 두고, 뜻을 더하거나 빼지 마. 고유한 이름은 소리 나는 대로 적어.', `각 줄의 쓰임: ${G.map((g, i) => `n${i + 1}은 ${g.kind}`).join(', ')}. 뜻이 여럿인 낱말은 쓰임에 맞게 골라(연기의 "말"은 동물이 아니라 말하는 것).`,
  looks().length && `나오는 인물과 탈것의 실제 외형: ${looks().map(([n, l]) => `${n} = ${l}`).join(' / ')}. 원문이 이들을 다르게 불러도(예: 동물인데 "남자") 외형에 맞는 짧은 영어 명사로 불러. 외형을 길게 되풀이하지는 마.`].filter(Boolean).join('\n').slice(0, 3900);
/** 남은 한글을 AI가 한 번에 영문으로 옮겨 장면에 적어 둔다. 옮긴 개수를 돌려준다. */
export async function fill(shots, from, to) {
  const G = gaps(shots, from, to); if (!G.length) return 0;
  const ready = G.filter(g => g.kind.endsWith('의 연기') && ACTS[g.text]), rest = G.filter(g => !ready.includes(g));
  const r = rest.length ? await call('/api/take/revise', { body: rest.map((g, i) => `n${i + 1}: ${g.text}`).join('\n'), wish: wish(rest), id: null }) : { body: '' };
  const got = new Map([...r.body.matchAll(/^\s*n(\d+):\s*(.+)$/gm)].map(m => [+m[1] - 1, m[2].trim()])), ops = [...ready.map(g => g.op(ACTS[g.text])), ...rest.flatMap((g, i) => got.has(i) && !korean(got.get(i)) ? [g.op(got.get(i))] : [])];
  if (!ops.length) throw new Error(tr('영문으로 바꾸지 못했습니다. 다시 해 주세요')); await save(ops, tr('프롬프트에 넣을 글을 영문으로')); return ops.length;
}
