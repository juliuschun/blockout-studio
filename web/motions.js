// 인물 탭의 실제 사람 동작. 지금 시각에 넣고, 넣은 것을 고치거나 뺀다. 재생은 engine/motion.js.
import { called, tr } from './lang.js';
import { A, guard, h, patchActor, seek, toast } from './app.js';
import { S, call } from './store.js';
import { icon } from './icons.js';
import { assetPic, nameOf } from './pic.js';
import { btn, choice, choices, fold, group, num, row } from './ui.js';

const FIRST = ['walk', 'run', 'cartwheel', 'jump-kick', 'punch', 'duck', 'laugh', 'pick-up'];
export function motionPart(a, raw) {
  const all = S.motions ?? {}, ids = Object.keys(all), list = raw.motions ?? [], nm = nameOf(a.id); if (!ids.length) return null;
  const put = (motions, label) => patchActor(a.id, { motions: motions.length ? motions.sort((x, y) => x.t - y.t) : undefined }, label), change = (i, patch, label) => put(list.map((m, j) => j === i ? Object.fromEntries(Object.entries({ ...m, ...patch }).filter(([, v]) => v !== undefined)) : m), label);
  const t = +A.t.toFixed(2), tile = id => choice(assetPic(a.def, { color: a.color, motion: id }), called(all[id].name), () => put([...list.filter(m => Math.abs(m.t - t) > .02), { t, use: id }], `${nm} ${called(all[id].name)}`), { title: tr`${all[id].seconds}초${all[id].loop ? tr(', 되풀이') : ''}` });
  const file = h('input', { type: 'file', accept: '.bvh', hidden: true, onchange: guard(async e => {
    const f = e.target.files[0]; if (!f) return; const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); });
    const r = await call('/api/motion', { name: f.name.replace(/\.bvh$/i, ''), file: f.name, data }); S.motions[r.id] = (await call('/api/state')).motions[r.id]; S.history = r.history; await put([...list, { t, use: r.id }], `${nm} ${called(S.motions[r.id].name)}`); toast(tr('동작을 넣었습니다'));
  }) });
  return group(tr('실제 사람 동작'), h('p', {}, tr`누르면 ${t.toFixed(1)}초부터 합니다. 걷기와 뛰기는 정한 자리로 가는 동안 발을 맞춥니다.`),
    ...list.map((m, i) => row(btn(tr`${m.t}초 ${called(all[m.use]?.name) ?? m.use}`, () => seek(m.t), { style: 'flex:1;text-align:left' }), num(m.speed ?? 1, v => change(i, { speed: v === 1 ? undefined : v }, tr('동작 빠르기')), tr('빠르기')), tr('배'), btn(icon('x', 14), () => put(list.filter((_, j) => j !== i), tr('동작 빼기')), { class: 'del sq', 'aria-label': tr`${called(all[m.use]?.name) ?? m.use} 빼기` }))),
    choices(4, ...FIRST.filter(k => all[k]).map(tile)), fold('motions', tr`다른 동작 ${ids.length - FIRST.filter(k => all[k]).length}`, choices(4, ...ids.filter(k => !FIRST.includes(k)).map(tile)), !S.demo && row(btn([icon('plus'), tr('동작 파일 넣기 (BVH)')], () => file.click()), file)));
}
