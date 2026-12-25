// 영상 모델에 줄 참고 이미지와 이름표. 화면, 내보내기, 바깥의 AI(server/live.py의 refs)가 같은 칸을 쓴다.
// asset·set 문서: tag(프롬프트에서 @로 부를 이름. 없으면 id), look(영문 겉모습), images { 칸: 파일 }, element(힉스필드에 등록한 이름),
//                looks [{ id, name, look, images, element }] 다른 옷이나 상태.  씬의 배우 wear, 씬의 setWear가 그중 하나를 고른다.
import { called, tr } from './lang.js';
import { A, guard, h, save } from './app.js';
import { S, call } from './store.js';
import { icon } from './icons.js';
import { btn, fresh, group, row } from './ui.js';
import { renderPanel } from './panels.js';

/** 이미지 칸. 앞에 있을수록 먼저 고른다. server/check.py의 SLOTS와 같아야 한다. */
export const SLOTS = { person: { face: tr('얼굴'), front: tr('앞'), side: tr('옆'), back: tr('뒤'), outfit: tr('의상') }, vehicle: { main: tr('대표'), angle: tr('다른 각도') }, prop: { main: tr('대표'), angle: tr('다른 각도') }, set: { wide: tr('넓은 화면'), angle: tr('다른 각도'), day: tr('낮'), night: tr('밤') } };
const ROLE = { face: 'the face', front: 'the front view', side: 'the side view', back: 'the back view', outfit: 'the outfit', main: 'the main view', angle: 'another angle', wide: 'the wide view', day: 'the daytime look', night: 'the night look', etc: 'an extra reference' };
/** 프롬프트에서 참고 자료를 부르는 문법. 2026-12-24 확인: kling.ai 안내서는 올린 순서대로 @Image1, @Video1. 힉스필드 Elements는 등록한 이름 앞에 @. 바뀌면 여기만 고친다. */
export const CALL = { image: n => `@Image${n}`, video: n => `@Video${n}`, element: id => `@${id}` };
export const MAX = 10; // Kling 4.0, 4.5 모두 이미지 10장까지

export const tagOf = d => d.tag ?? d.id, kindOf = d => d.kind ?? 'set';
const lookOf = (d, wear) => d.looks?.find(l => l.id === wear) ?? null;
/** 이 모습의 값. 옷이 달라도 얼굴은 기본 이미지를 이어 쓴다. */
export function worn(d, wear) { const l = lookOf(d, wear); return l ? { ...l, look: l.look || d.look, images: { ...(d.images?.face && kindOf(d) === 'person' ? { face: d.images.face } : {}), ...l.images }, element: l.element } : { id: 'base', name: tr('기본'), look: d.look, images: d.images ?? {}, element: d.element }; }

// ── 컷에 넣을 것 고르기
/** 이 컷에 보이는 인물·소품·배경과 그 이미지. film.seen은 export.js가 준다. */
export function inShotAssets(film, shot, seen) {
  const out = new Map(), add = (d, wear, path) => { const w = worn(d, wear), k = `${path}/${w.id}`; if (!out.has(k)) out.set(k, { path, d, w, tag: tagOf(d), pics: pictures(d, w, path, film) }); };
  for (const a of film.actors) if (a.asset && S.assets[a.asset] && seen(film, shot, a)) add(S.assets[a.asset], a.wear, `asset/${a.asset}`); const set = S.sets[film.scene.set]; if (set) add(set, film.scene.setWear, `set/${set.id}`);
  const rank = x => x.path.startsWith('set/') ? 1 : { person: 0, vehicle: 2, prop: 3 }[x.d.kind]; return [...out.values()].sort((a, b) => rank(a) - rank(b));
}
function pictures(d, w, path, film) {
  const names = SLOTS[kindOf(d)], dark = film.scene.light?.preset ?? film.set?.light?.preset, first = dark === 'night' ? 'night' : dark === 'day' ? 'day' : null, slots = Object.keys(names).filter(s => w.images[s] && !(kindOf(d) === 'set' && ((s === 'night' && first !== 'night') || (s === 'day' && first === 'night')))).sort((a, b) => (b === first) - (a === first));
  return [...slots.map(s => ({ key: `${path}/${w.id}/${s}`, slot: s, label: names[s], file: w.images[s] })), ...(d.refs ?? []).map((f, i) => ({ key: `${path}/etc/${i}`, slot: 'etc', label: tr('그 밖'), file: f }))];
}
/** 실제로 넣을 이미지. 직접 고른 것이 없으면 보이는 것마다 한 장씩 돌아가며 채운다. */
export function chosen(list, shot, byImage) {
  const all = list.flatMap(x => (!byImage && S.film.callBy === 'element' && x.w.element ? [] : x.pics).map(p => ({ ...p, x }))); if (shot.refs) return shot.refs.map(k => all.find(p => p.key === k)).filter(Boolean).slice(0, MAX);
  const out = []; for (let i = 0; out.length < MAX && list.some(x => x.pics[i]); i++) for (const x of list) { const p = all.find(p => p.x === x && p === all.filter(q => q.x === x)[i]); if (p && out.length < MAX) out.push(p); } return list.flatMap(x => out.filter(p => p.x === x));
}
export const VIDEO = () => `Use ${CALL.video(1)} only for blocking, camera movement and timing, not for its look. Its plain single-color figures are placeholders: do not copy their smooth bodies, blank heads or stub hands, and do not take the colors of its props or its blob-shaped fire and smoke.`;
/** @이름표를 실제로 들어가는 자료의 이름으로 바꾸고, 맨 앞에 무엇이 무엇인지 적는다. */
export function resolve(prompt, list, picked, { video = false, byImage = false } = {}) {
  const say = new Map(), head = []; list.forEach(x => { const n = picked.map((p, i) => p.x === x ? [i + 1, p] : null).filter(Boolean); if (!byImage && S.film.callBy === 'element' && x.w.element) say.set(x.tag, CALL.element(x.w.element)); else if (n.length) { say.set(x.tag, CALL.image(n[0][0])); head.push(`${n.map(([i, p]) => `${CALL.image(i)} is ${ROLE[p.slot]}`).join(', ')} of ${n.length > 1 ? 'the same ' : 'the '}${{ person: 'person', set: 'location', vehicle: 'vehicle', prop: 'object' }[kindOf(x.d)]} "${x.tag}".`); } });
  const told = new Set(), known = new Map([...Object.values(S.assets), ...Object.values(S.sets)].map(d => [tagOf(d), d])), body = prompt.replace(/@([a-z0-9][a-z0-9_-]*)/g, (m, t) => { if (say.has(t)) return say.get(t); const d = known.get(t); if (!d) return m; if (told.has(t)) return `"${t}"`; told.add(t); return d.look ? `${d.look} ("${t}")` : `"${t}"`; });
  return [...(video ? [VIDEO()] : []), ...head, body].join(' ');
}

// ── 화면: 이미지 칸
const pickFile = then => { const i = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', onchange: guard(async () => { const f = i.files[0]; if (!f) return; const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); }); await then(data); }) }); i.click(); };
/** 한 인물·소품·배경의 모습. wear와 choose를 주면 이 씬에서 어떤 모습인지도 고른다. */
export function assetCard(path, { wear, choose } = {}) {
  const [kind, id] = path.split('/'), d = S[`${kind}s`][id], w = worn(d, wear), base = w.id === 'base', at = base ? path : `${path}/looks/${w.id}`, own = base ? d : lookOf(d, wear), nm = called(d.name) ?? id, slots = SLOTS[kindOf(d)];
  const put = slot => pickFile(async data => { const { file } = await call('/api/ref', { of: id, data }); await save([{ op: 'set', path: `${at}/images/${slot}`, value: file }], tr`${nm} ${slots[slot]} 이미지`); });
  const more = async () => { const v = { id: fresh('look', (d.looks ?? []).map(l => l.id).concat('base')), name: tr`다른 모습 ${(d.looks?.length ?? 0) + 1}` }; await save([{ op: 'set', path: `${path}/looks/${v.id}`, value: v }], tr`${nm} 모습 추가`); await choose(v.id); };
  return group(tr('영상 모델에 줄 모습'), h('p', {}, tr('블록아웃 화면에는 안 보이고, Kling 같은 모델에 줄 자료에 들어갑니다. 이 작품들이 함께 쓰는 값입니다.')),
    choose && row(h('div', { class: 'seg', role: 'group', 'aria-label': tr('이 씬에서의 모습') }, ...[{ id: 'base', name: tr('기본') }, ...(d.looks ?? [])].map(l => btn(l.name ?? l.id, () => choose(l.id === 'base' ? null : l.id), { 'aria-pressed': l.id === w.id }))), !S.demo && btn([icon('plus'), tr('다른 모습')], more, { class: 'ghost', title: tr('옷이나 상태가 달라지는 씬에 씁니다') })),
    !base && row(h('input', { value: own.name ?? '', 'aria-label': tr('모습 이름'), placeholder: tr('예: 젖은 옷'), onchange: e => save([{ op: 'set', path: `${at}/name`, value: e.target.value }], tr('모습 이름')) }), btn(tr('이 모습 지우기'), async () => { if (Object.values(S.scenes).some(s => s.setWear === w.id && s.set === id || s.actors?.some(a => a.asset === id && a.wear === w.id && !(s.id === A.scene)))) throw new Error(tr('다른 씬에서 쓰는 모습입니다')); await choose(null); await save([{ op: 'remove', path: at }], tr('모습 지우기')); }, { class: 'del' })),
    h('div', { class: 'slots' }, ...Object.entries(slots).map(([s, t]) => { const f = own.images?.[s], from = !f && w.images[s]; return h('div', { class: 'slot-img' }, h('button', { class: f || from ? 'full' : '', disabled: S.demo, style: f || from ? `background-image:url(/refs/${f || from})` : '', title: f ? tr('다른 이미지로 바꾸기') : tr('이미지 넣기'), 'aria-label': tr`${t} 이미지`, onclick: () => put(s) }, !f && !from && icon('plus')), h('span', {}, from ? tr`${t} (기본)` : t), f && h('button', { class: 'off', 'aria-label': tr`${t} 이미지 빼기`, onclick: () => save([{ op: 'remove', path: `${at}/images/${s}` }], tr`${t} 이미지 빼기`) }, icon('x', 12))); }),
      ...(base ? d.refs ?? [] : []).map(r => h('div', { class: 'slot-img' }, h('button', { class: 'full', disabled: true, style: `background-image:url(/refs/${r})`, 'aria-label': tr('그 밖의 이미지') }), h('span', {}, tr('그 밖')), h('button', { class: 'off', 'aria-label': tr('그 밖의 이미지 빼기'), onclick: () => save([{ op: 'set', path: `${path}/refs`, value: d.refs.filter(x => x !== r) }], tr('참고 이미지 빼기')) }, icon('x', 12))))),
    h('textarea', { value: own.look ?? '', 'aria-label': tr('겉모습(영문)'), placeholder: base ? tr('겉모습을 영문으로. 예: A lean man in his thirties in a red jacket') : tr('비우면 기본 겉모습을 씁니다'), onchange: e => save([{ op: 'set', path: `${at}/look`, value: e.target.value }], tr`${nm} 겉모습`) }),
    h('label', { class: 'f two' }, h('span', {}, tr('이름표')), h('span', { class: 'at' }, '@', h('input', { value: tagOf(d), 'aria-label': tr('프롬프트에서 부를 이름'), title: tr('프롬프트에 @이름으로 적으면 내보낼 때 실제 이미지와 짝이 맞게 바뀝니다'), onchange: e => save([{ op: 'set', path: `${path}/tag`, value: e.target.value.trim().replace(/^@/, '').toLowerCase() }], tr`${nm} 이름표`) }))),
    h('label', { class: 'f two' }, h('span', {}, tr('힉스필드')), h('span', { class: 'at' }, '@', h('input', { value: own.element ?? '', 'aria-label': tr('힉스필드에 등록한 이름'), placeholder: tr('등록했으면 그 이름. 예: char_red'), onchange: e => { const v = e.target.value.trim().replace(/^@/, ''); return save([{ op: v ? 'set' : 'remove', path: `${at}/element`, value: v }], tr`${nm} 힉스필드 이름`); } }))));
}
/** 배우 카드. 고르는 모습은 이 씬에만 적용된다. */
export const actorCard = (a, raw, patch) => assetCard(`asset/${raw.asset}`, { wear: raw.wear, choose: v => patch(a.id, { wear: v ?? undefined }, tr`${called(a.def.name) ?? raw.asset} 모습`) });
export const setCard = () => { const s = S.scenes[A.scene]; return assetCard(`set/${s.set}`, { wear: s.setWear, choose: v => save([{ op: v ? 'set' : 'remove', path: `scene/${A.scene}/setWear`, value: v }], tr('배경 모습')) }); };

/** 작품에 나오는 것 모두. 이미지가 얼마나 찼는지 한눈에 본다. */
let openCard = null;
export function assetList() {
  const used = new Set(); for (const q of S.film.sequences) for (const id of q.scenes) { const s = S.scenes[id]; used.add(`set/${s.set}`); for (const a of s.actors ?? []) if (a.asset) used.add(`asset/${a.asset}`); }
  const docs = [...used].map(p => { const [k, i] = p.split('/'); return { p, d: S[`${k}s`][i] }; }).filter(x => x.d && x.d.id !== 'empty').sort((a, b) => ['person', 'set', 'vehicle', 'prop'].indexOf(kindOf(a.d)) - ['person', 'set', 'vehicle', 'prop'].indexOf(kindOf(b.d)));
  return docs.flatMap(({ p, d }) => { const n = Object.keys(d.images ?? {}).length, all = Object.keys(SLOTS[kindOf(d)]).length, first = Object.values(d.images ?? {})[0] ?? d.refs?.[0]; return [h('button', { class: 'item asset', 'aria-expanded': openCard === p, onclick: () => { openCard = openCard === p ? null : p; renderPanel(); } }, h('i', { style: first ? `background-image:url(/refs/${first})` : '' }, !first && icon({ person: 'person', set: 'map' }[kindOf(d)] ?? 'cube')), h('span', {}, h('b', {}, called(d.name) ?? d.id), h('small', {}, `@${tagOf(d)}`)), h('small', { class: n ? '' : 'none' }, n ? tr`이미지 ${n}/${all}` : tr('이미지 없음'))), openCard === p && assetCard(p, d.looks?.length ? { wear: openLook, choose: v => { openLook = v; renderPanel(); } } : { choose: v => { openLook = v; renderPanel(); } , wear: openLook })]; });
}
let openLook = null;
