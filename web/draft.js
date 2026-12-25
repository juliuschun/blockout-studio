// 바꿔 보는 구도. 화면을 끌거나 휠을 돌려 바꾼 카메라는 여기에만 있고, 저장을 눌러야 작품에 남는다.
import { tr } from './lang.js';
import { A, $, h, paint, renderAll, save, shot, shotName, tidyCam, toast } from './app.js';
import { S, clone } from './store.js';
import { icon } from './icons.js';

let offered = null;
const pathOf = d => `scene/${d.scene}/${d.dir}/${d.id}/camera`, kept = d => S.scenes[d.scene]?.[d.dir]?.find(x => x.id === d.id)?.camera, same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const mine = (d, s, scene = A.scene) => !!d && d.scene === scene && d.id === s.id && d.dir === (s.take ? 'takes' : 'shots');
export const trying = s => mine(A.draft, s);

/** 컷의 카메라를 화면에서만 바꾼다. 다른 컷에서 바꿔 보던 것은 저장하지 않고 놓아 준다. */
export function hold(s, cam, label) {
  if (A.draft && !trying(s)) letGo();
  if (!A.draft && offered && pathOf(offered) === `scene/${A.scene}/${s.take ? 'takes' : 'shots'}/${s.id}/camera`) { offered = null; toast.off?.(); } // 같은 컷을 새로 바꿔 보면 앞의 것은 권하지 않는다
  A.draft ??= { scene: A.scene, dir: s.take ? 'takes' : 'shots', id: s.id, name: shotName(s), base: clone(kept({ scene: A.scene, dir: s.take ? 'takes' : 'shots', id: s.id })), labels: [] };
  A.draft.cam = s.camera = cam; if (!A.draft.labels.includes(label)) A.draft.labels.push(label);
}
/** 장면을 새로 준비할 때 바꿔 보던 구도를 다시 입힌다. 그 사이 저장된 카메라가 바뀌었으면 저장된 쪽을 따른다. */
export function wear(scene, s) {
  const d = A.draft; if (!mine(d, s, scene)) return s;
  if (!same(kept(d), d.base)) { A.draft = null; setTimeout(() => { bar(); toast(tr`${d.name}의 카메라가 다른 수정으로 바뀌어, 바꿔 보던 구도는 놓았습니다`); }); return s; }
  s.camera = d.cam; return s;
}
/** 저장된 카메라로 잠깐 바꾼다. 돌려주는 함수를 부르면 바꿔 보던 구도로 돌아온다. */
export function original(f, scene = A.scene) {
  const d = A.draft, s = [...f.shots, ...(f.forced ? [f.forced] : [])].find(s => mine(d, s, scene)); if (!s) return () => {};
  s.camera = clone(d.base); return () => { s.camera = d.cam; };
}
export const drop = () => { const d = A.draft; if (!d) return null; if (A.film) original(A.film); A.draft = null; renderAll(); return d; };
async function store(d) {
  if (!same(kept(d), d.base)) return toast(tr('그 사이 이 컷의 카메라가 바뀌어 저장하지 않았습니다'), true); const value = tidyCam(d.cam), text = d.labels.slice(0, 3).join(' · ');
  await save([{ op: 'set', path: pathOf(d), value }], text); if (same(kept(d), d.base) && !same(value, d.base)) { A.draft = d; renderAll(true); } // 저장하지 못했으면 그대로 둔다
}
/** 저장. */
export const keep = async () => { const d = A.draft; if (!d) return; A.draft = null; bar(); await store(d); };
/** 원래대로. */
export const revert = () => { const d = drop(); if (d) toast(tr('저장된 구도로 돌렸습니다'), false, [tr('다시 보기'), () => { if (A.draft || !same(kept(d), d.base)) return; A.draft = d; renderAll(true); }]); };
/** 다른 일로 넘어갈 때. 저장하지 않았다고 알리고, 원하면 그 자리에서 저장하게 한다. */
export const letGo = () => { const d = offered = drop(); if (d) toast(tr`${d.name}에서 바꿔 본 구도는 저장하지 않았습니다`, false, [tr('저장하기'), () => store(d)]); };

let shown = '';
/** 화면 아래의 저장 띠. */
export function bar() {
  const d = A.draft, e = $('try'), here = d && A.film && mine(d, shot()), key = d ? `${d.scene}/${d.id}/${here}` : ''; if (key === shown) return; shown = key; e.hidden = !d; if (!d) return;
  let back = null; const peek = () => { back ??= original(A.film); paint(); }, end = () => { back?.(); back = null; paint(); };
  e.replaceChildren(...[h('span', {}, h('b', {}, here ? tr`${d.name} 구도를 바꿔 보는 중` : tr`${d.name}에 바꿔 본 구도가 있습니다`), h('small', {}, tr('아직 저장되지 않았습니다'))),
    here && h('button', { class: 'ghost', title: tr('누르고 있는 동안 저장된 구도를 보여 줍니다'), onpointerdown: peek, onpointerup: end, onpointerleave: end, onpointercancel: end }, tr('비교')),
    h('button', { onclick: revert, title: 'Esc' }, icon('undo'), tr('원래대로')), h('button', { class: 'main', onclick: keep, title: 'Enter' }, icon('check'), tr('저장'))].filter(Boolean));
}
