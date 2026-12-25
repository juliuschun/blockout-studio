// 카메라 워크 모음. library/moves/<id>.json 하나가 움직임 하나다. 대상의 키와 보는 방향에 대한 상대값이라 다른 인물, 다른 화면비에도 맞는다.
// { id, name, note, tags, seconds, learned, camera: { move, space, ease, handheld, keys: [{ at, size, azimuth, elevation, lens, roll, aim }] } }
// size = 화면 세로에 담기는 길이 ÷ 대상의 키. azimuth는 컷이 시작할 때 대상이 보는 방향에서 잰 각도(0 정면, 180 뒤, 90 대상의 왼쪽).
import { called, tr } from './lang.js';
import { A, editCamera, h, save, shot, shotName, toast } from './app.js';
import { S } from './store.js';
import { icon } from './icons.js';
import { extent } from './engine/scene.js';
import { fullKey } from './engine/camera.js';
import { preview, shotPic, unpreview } from './pic.js';
import { btn, choices, fold, fresh, row } from './ui.js';

const r = (v, n = 3) => +v.toFixed(n), KEEP = ['move', 'space', 'ease', 'handheld'];
const turn = v => ((v + 540) % 360 + 360) % 360 - 180;
/** 대상의 키(m). 사람이 아니면 도형 전체의 높이. */
function tall(film, target) {
  const id = Array.isArray(target) ? target.find(x => typeof x === 'string') : target, a = film.byId.get(id); if (!a) return 1.75; const k = Array.isArray(a.scale) ? a.scale[1] : a.scale ?? 1;
  return Math.max(.2, (a.def.kind === 'person' ? a.def.height ?? 1.75 : extent(a.def)[1]) * k);
}
const facing = (film, target, t) => 90 - film.heading(target, t);
/** 컷의 카메라를 모음에 넣을 상대값으로. */
export function learn(film, s) {
  const c = s.camera, H = tall(film, c.target), aspect = film.width / film.height, off = c.space === 'subject' ? 0 : facing(film, c.target, s.start), K = (c.keys?.length ? c.keys : [{}]).map(fullKey), first = turn(K[0].azimuth - off) - K[0].azimuth;
  return { ...Object.fromEntries(KEEP.filter(k => c[k] !== undefined).map(k => [k, c[k]])), keys: K.map(k => ({ at: k.at, size: r(k.distance * 36 / k.lens / aspect / H), azimuth: r(k.azimuth + first, 1), elevation: k.elevation, lens: k.lens, ...(k.roll ? { roll: k.roll } : {}), ...(k.aim.some(v => Math.abs(v) > .005) ? { aim: (c.space === 'subject' ? k.aim : spin(k.aim, -off)).map(v => r(v / H)) } : {}) })) };
}
/** 모음의 움직임을 이 컷에 맞는 카메라 값으로. */
export function use(film, s, move, target = s.camera.target) {
  const c = move.camera, H = tall(film, target), aspect = film.width / film.height, off = c.space === 'subject' ? 0 : facing(film, target, s.start), old = s.camera;
  return { ...Object.fromEntries(Object.entries(old).filter(([k]) => !KEEP.includes(k))), target, ...Object.fromEntries(KEEP.filter(k => c[k] !== undefined).map(k => [k, c[k]])), keys: c.keys.map(k => { const aim = (k.aim ?? [0, 0, 0]).map(v => v * H); return { at: k.at, distance: r(Math.min(400, Math.max(.1, k.size * H * k.lens * aspect / 36))), azimuth: r(k.azimuth + off, 1), elevation: k.elevation, lens: k.lens, ...(k.roll ? { roll: k.roll } : {}), ...(k.aim ? { aim: (c.space === 'subject' ? aim : spin(aim, off)).map(v => r(v)) } : {}) }; }) };
}
const spin = (v, a) => { const c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180); return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]; };

/** AI가 준 { use } 와 { from } 을 실제 값으로 바꾼다. film은 씬 id로 장면을 준다. */
export async function expand(ops, film) {
  const find = async p => { const [, scene, dir, id] = p.split('/'); if (!S.scenes[scene]) throw new Error(tr`씬 ${scene}이(가) 없습니다`); const f = await film(scene), s = f.shots.find(x => x.id === id) ?? (dir === 'takes' && S.scenes[scene].takes?.find(x => x.id === id)); if (!s) throw new Error(tr`컷 ${id}이(가) 없습니다. 컷을 먼저 만든 뒤 카메라를 따로 고치세요`); return [f, s]; };
  const out = []; for (const o of ops) {
    if (o.value?.use) { const m = S.moves[o.value.use]; if (!m) throw new Error(tr`카메라 워크 "${o.value.use}"이(가) 없습니다. 있는 것: ${Object.keys(S.moves).join(', ')}`); const [f, s] = await find(o.path); if (o.value.target && typeof o.value.target === 'string' && !f.byId.has(o.value.target)) throw new Error(tr`배우 ${o.value.target}이(가) 이 씬에 없습니다`); out.push({ ...o, value: use(f, s, m, o.value.target ?? s.camera.target) }); }
    else { const { from, ...rest } = o.value, [f, s] = await find(from); out.push({ ...o, value: { seconds: r(s.end - s.start, 1), ...rest, camera: learn(f, s) } }); }
  } return out;
}

// ── 화면: 카메라 탭
export function moveShelf() {
  const f = A.film, s = shot(), all = Object.values(S.moves ?? {}), locked = s.status === 'locked';
  const one = m => { const next = () => ({ ...s, camera: use(f, s, m) }), mid = s.start + (s.end - s.start) * .5; return h('div', { class: 'choice-wrap' }, h('button', { class: 'choice', title: [called(m.note), m.learned && tr`배운 곳: ${m.learned}`].filter(Boolean).join('\n'), onpointerenter: e => e.pointerType === 'mouse' && !locked && preview(next(), called(m.name)), onpointerleave: unpreview, onclick: () => { const c = next().camera; unpreview(); if (editCamera(k => { for (const x in k) delete k[x]; Object.assign(k, c); }, called(m.name), true)) A.key = 0; } }, shotPic(next(), mid), h('span', {}, called(m.name))), !S.demo && h('button', { class: 'off', 'aria-label': tr`${called(m.name)} 모음에서 빼기`, title: tr('모음에서 빼기'), onclick: () => save([{ op: 'remove', path: `move/${m.id}` }], tr`카메라 워크 ${called(m.name)} 빼기`) }, icon('x', 12))); };
  const name = h('input', { 'aria-label': tr('카메라 워크 이름'), placeholder: tr('이름. 예: 차 옆을 스치며 따라가기') }), keep = () => { const v = name.value.trim(); if (!v) { name.focus(); return toast(tr('이름을 적어 주세요'), true); } const id = fresh('move', Object.keys(S.moves)); return save([{ op: 'set', path: `move/${id}`, value: { id, name: v, note: s.action ?? '', seconds: r(s.end - s.start, 1), learned: `${S.film.title}, ${S.scenes[A.scene].title ?? A.scene} ${shotName(s)}`, camera: learn(f, s) } }], tr`카메라 워크 ${v} 저장`); };
  return fold('shelf-moves', tr`카메라 워크 모음 ${all.length}`, all.length ? choices(3, ...all.map(one)) : h('p', {}, tr('아직 없습니다.')), h('p', {}, tr('모든 작품에서 함께 씁니다. 대상의 크기와 방향에 맞춰 들어갑니다. "지붕에서 내려오기로 찍어 줘"처럼 말로 불러도 됩니다.')), !S.demo && row(name, btn(tr('이 컷의 카메라 저장'), keep)));
}
