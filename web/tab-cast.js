// 인물·소품 탭. 보관함에서 그림을 보고 넣고, 고른 것의 자세와 동작을 바꾼다.
import { called, tr } from './lang.js';
import { A, actorPath, at, editCamera, guard, h, moveActor, nearKey, paint, patchActor, rawActor, save, seek } from './app.js';
import { icon } from './icons.js';
import { S, call, clone } from './store.js';
import { POWER, btn, choice, choices, fold, fresh, group, num, row, sel, two } from './ui.js';
import { assetPic, nameOf } from './pic.js';
import { renderPanel } from './panels.js';
import { motionPart } from './motions.js';
import { actorCard } from './refs.js';

const POSE = { stand: tr('서기'), sit: tr('앉기'), 'sit-floor': tr('바닥에 앉기'), drive: tr('운전'), ride: tr('올라타기'), crouch: tr('웅크리기'), kneel: tr('한쪽 무릎'), lie: tr('눕기'), prone: tr('엎드리기'), crawl: tr('기기'), fall: tr('떨어지기'), 'hands-up': tr('손 들기'), 'arms-crossed': tr('팔짱'), point: tr('가리키기'), reach: tr('손 뻗기'), phone: tr('전화'), carry: tr('들기'), push: tr('밀기'), fight: tr('싸울 자세'), bound: tr('묶임') };
const pick = id => { A.pick = id; paint(); renderPanel(); document.getElementById('panel').scrollTop = 0; };

export function castTab() { const a = A.film.byId.get(A.pick); return A.shelf ? shelf() : a ? one(a) : all(); }
function shelf() {
  const kinds = { person: tr('인물'), vehicle: tr('탈것'), prop: tr('소품') };
  const add = as => async () => { const f = A.film, look = f.camera(A.t).look, id = fresh(as.id, [...f.byId.keys()]); await save([{ op: 'set', path: at(`actors/${id}`), value: { id, asset: as.id, pos: [+look[0].toFixed(2), Math.max(0, f.ground.y ?? 0), +look[2].toFixed(2)], yaw: 0 } }], tr`${called(as.name) ?? as.id} 넣기`); A.shelf = false; pick(id); };
  // 바깥에서 만든 모델(GLB)
  const long = h('input', { type: 'number', min: .01, step: .1, placeholder: tr('그대로'), 'aria-label': tr('긴 쪽의 실제 길이(m)'), style: 'width:84px' }), kind = h('select', { 'aria-label': tr('종류') }, h('option', { value: 'prop' }, tr('소품')), h('option', { value: 'vehicle' }, tr('탈것')));
  const file = h('input', { type: 'file', accept: '.glb,model/gltf-binary', hidden: true, onchange: guard(async e => {
    const f = e.target.files[0]; if (!f) return; e.target.value = ''; const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(new Error(tr('파일을 읽지 못했습니다'))); r.readAsDataURL(f); });
    const r = await call('/api/model', { name: f.name.replace(/\.[^.]+$/, ''), kind: kind.value, size: +long.value || null, data }); S.assets[r.id] = r.asset; S.history = r.history; await add(r.asset)();
  }) });
  return [row(btn([icon('left'), tr('돌아가기')], () => { A.shelf = false; renderPanel(); }), h('p', {}, tr('누르면 화면 가운데에 놓입니다.'))),
    !S.demo && group(tr('3D 모델 파일 넣기'), h('p', {}, tr('Blender나 모델 사이트에서 받은 GLB 파일을 보관함에 넣습니다. 쓰기 전에 그 모델의 라이선스를 확인하세요.')), row(kind, tr('긴 쪽'), long, 'm', btn([icon('plus'), tr('파일 고르기')], () => file.click(), { class: 'main' }), file)), ...Object.entries(kinds).map(([k, t]) => group(t, choices(4, ...Object.values(S.assets).filter(x => x.kind === k).map(x => choice(assetPic(x), called(x.name) ?? x.id, add(x))))))];
}
function all() {
  const f = A.film, sc = S.scenes[A.scene], items = f.actors.filter(a => a.id === a.item || a.origin === 'scene'), mine = items.filter(a => a.origin === 'scene'), hidden = Object.entries(sc.overrides ?? {}).filter(([, o]) => o.hide).map(([k]) => k);
  const tiles = list => { const seen = new Map(); for (const a of list) (seen.get(a.item) ?? seen.set(a.item, []).get(a.item)).push(a); return choices(3, ...[...seen.values()].map(g => choice(assetPic(g[0].def, { color: g[0].color }), `${g.length > 1 ? `${called(g[0].def.name) ?? g[0].item} ${g.length}` : nameOf(g[0].id)}`, () => pick(g[0].id)))); };
  const people = mine.filter(a => a.def.kind === 'person'), things = mine.filter(a => a.def.kind !== 'person'), set = f.actors.filter(a => a.origin === 'set' && a.id === a.item);
  return [group(null, h('p', {}, tr('화면에서 직접 누르거나 여기서 고르세요.')), btn([icon('plus'), tr('인물·소품 넣기')], () => { A.shelf = true; renderPanel(); }, { class: 'main' })), people.length > 0 && group(tr('인물'), tiles(people)), things.length > 0 && group(tr('탈것·소품'), tiles(things)), events(),
    fold('set', tr`배경에 있는 것 ${set.length}개 (${called(S.sets[sc.set]?.name) ?? sc.set})`, h('div', { class: 'list' }, ...set.map(a => h('button', { class: 'item', onclick: () => pick(a.id) }, nameOf(a.id)))), hidden.length > 0 && row(...hidden.map(id => btn(tr`${id} 다시 보이기`, () => save([{ op: 'remove', path: at(`overrides/${id}/hide`) }], tr('다시 보이기'))))))];
}
/** 보관함 모델의 크기와 앞쪽을 고친다. 상자(parts)도 함께 맞춘다. */
function resize(d, id) {
  const m = d.model, box = d.parts[0], long = Math.max(...box.size), put = (model, size, label) => save([{ op: 'set', path: `asset/${id}/model`, value: { ...m, ...model } }, { op: 'set', path: `asset/${id}/parts`, value: [{ ...box, size, pos: [0, +(size[1] / 2).toFixed(3), 0] }] }], label);
  return [tr('긴 쪽 m'), num(long, v => { const k = v / long; if (k > 0) return put({ scale: +(m.scale * k).toFixed(6), offset: m.offset.map(x => +(x * k).toFixed(4)) }, box.size.map(x => Math.max(.01, +(x * k).toFixed(3))), tr`${called(d.name)} 크기`); }, tr('모델의 긴 쪽 길이')), btn(tr('90° 돌리기'), () => put({ yaw: ((m.yaw ?? 0) + 90) % 360 }, [box.size[2], box.size[1], box.size[0]], tr`${called(d.name)} 돌리기`)), m.credit && h('p', {}, tr`파일에 적힌 출처: ${m.credit}`)];
}
function events() {
  const list = S.scenes[A.scene].events ?? []; if (!list.length) return null;
  return group(tr('충돌과 폭발'), ...list.map(e => row(btn(e.type === 'blast' ? tr('폭발') : tr`${nameOf(e.target)} 밀기`, () => seek(e.t), { style: 'flex:1 0 100%;text-align:left' }), num(e.t, v => save([{ op: 'set', path: at(`events/${e.id}/t`), value: v }], tr('사건 시각')), tr`${e.id} 시각`), tr('초'), sel(typeof e.strength === 'number' ? { [e.strength]: `${e.strength}`, ...POWER } : POWER, e.strength ?? 'medium', v => save([{ op: 'set', path: at(`events/${e.id}/strength`), value: v }], tr('세기')), tr`${e.id} 세기`), btn(icon('x', 14), () => save([{ op: 'remove', path: at(`events/${e.id}`) }], tr('사건 지우기')), { class: 'del sq', 'aria-label': tr`${e.id} 지우기` }))));
}
function one(a) {
  const f = A.film, sc = S.scenes[A.scene], raw = rawActor(a.id), nm = nameOf(a.id), i = nearKey(raw), key = i >= 0 ? raw.keys[i] : null, now = f.at(a, A.t), pos = key?.pos ?? raw.pos ?? now.pos, move = (j, v) => moveActor(a.id, pos.map((p, n) => n === j ? v : p)), person = a.def.kind === 'person';
  const yaw = key ? key.yaw ?? a.track.yaw(A.t) : raw.yaw ?? 0, setYaw = v => key ? patchActor(a.id, { keys: raw.keys.map((k, j) => j === i ? { ...k, yaw: v } : k) }, tr`${nm} 방향`) : patchActor(a.id, { yaw: v }, tr`${nm} 방향`);
  const withKey = (patch, label) => { const t = +A.t.toFixed(3), keys = clone(raw.keys ?? [{ t: 0, pos: raw.pos ?? [0, 0, 0], yaw: raw.yaw ?? 0 }]), n = keys.findIndex(k => Math.abs(k.t - t) < .021); if (n >= 0) Object.assign(keys[n], patch); else { keys.push({ t, pos: a.track.pos(t).map(v => +v.toFixed(2)), ...(raw.keys?.length > 1 ? {} : { yaw: Math.round(a.track.yaw(t)) }), ...patch }); keys.sort((x, y) => x.t - y.t); } return patchActor(a.id, { keys }, label); };
  const event = e => { const id = fresh(e.type, (sc.events ?? []).map(x => x.id)); return save([{ op: 'set', path: at(`events/${id}`), value: { id, t: +A.t.toFixed(2), ...e } }], e.type === 'blast' ? tr('폭발 넣기') : tr`${nm} 밀기`); };
  const aim = () => { const d = A.dir ?? 'camera'; if (d !== 'camera' && d !== 'away') return d; const c = f.camera(A.t), m = d === 'camera' ? 1 : -1, v = [(c.eye[0] - now.pos[0]) * m, 0, (c.eye[2] - now.pos[2]) * m], l = Math.hypot(...v) || 1; return [+(v[0] / l).toFixed(2), .5, +(v[2] / l).toFixed(2)]; };
  const uses = Object.values(S.scenes).filter(s => (s.actors ?? []).some(x => x.asset === raw.asset) || S.sets[s.set]?.items?.some(x => x.asset === raw.asset)).length, posed = [...(raw.keys ?? [])].filter(k => k.pose && k.t <= A.t + .01).at(-1)?.pose ?? 'stand';
  A.hit ??= 'push'; A.power ??= 'medium'; const poses = ['stand', 'sit', 'crouch', 'lie', 'hands-up', 'point', 'phone', 'fight'], tile = v => choice(assetPic(a.def, { color: a.color, pose: v }), POSE[v], () => withKey({ pose: v }, `${nm} ${POSE[v]}`), { 'aria-pressed': v === posed });
  return [
    group(null, row(btn([icon('left'), tr('목록')], () => pick(null), { class: 'ghost back' })), h('div', { class: 'who' }, assetPic(a.def, { color: a.color }), h('div', {}, h('h2', {}, nm), h('p', {}, a.origin === 'set' ? tr('배경에 있는 것. 여기서 바꾸면 이 씬에만 적용됩니다.') : raw.repeat?.count > 1 ? tr`${raw.repeat.count * (raw.repeat.count2 ?? 1)}개가 한 묶음입니다.` : raw.keys?.length > 1 ? tr`${raw.keys[0].t}초부터 ${raw.keys.at(-1).t}초까지 움직입니다.` : tr('제자리에 있습니다.')))),
      row(btn([icon('camera'), tr('카메라로 찍기')], () => { editCamera(c => { c.target = a.id; for (const k of c.keys) delete k.aim; }, tr`${nm} 촬영`, true); }), a.origin === 'set' ? btn(tr('이 씬에서 숨기기'), () => { const id = a.id; A.pick = null; return patchActor(id, { hide: true }, tr`${nm} 숨기기`); }) : btn(tr('지우기'), () => { const p = actorPath(a.id); A.pick = null; return save([{ op: 'remove', path: p }, ...(S.scenes[A.scene].details ?? []).filter(d => d.of === a.id).map(d => ({ op: 'remove', path: at(`details/${d.id}`) }))], tr`${nm} 지우기`); }, { class: 'del' }))),
    person && group(tr`${A.t.toFixed(1)}초부터 어떤 자세인가요?`, choices(4, ...poses.map(tile)), fold('poses', tr('다른 자세'), choices(4, ...Object.keys(POSE).filter(v => !poses.includes(v)).map(tile)))),
    person && a.def.body !== 'athlete' && motionPart(a, raw),
    group(tr('어디로 움직이나요?'), h('p', {}, raw.keys?.length > 1 ? tr('시각을 누르면 그 순간으로 갑니다. 자유 시점에서 끌면 그 순간의 자리가 바뀝니다.') : tr('재생 위치를 옮겨 자리를 저장한 뒤, 자유 시점에서 끌어 옮기면 그 사이를 움직입니다.')), raw.keys?.length > 0 && row(...raw.keys.map((k, j) => btn(tr`${k.t}초`, () => seek(k.t), { 'aria-pressed': j === i }))), row(btn([icon('plus'), tr`${A.t.toFixed(1)}초 자리 저장`], () => withKey({}, tr`${nm} 자리 저장`)), raw.keys?.length > 1 && btn(tr`${key.t}초 지우기`, () => patchActor(a.id, { keys: raw.keys.filter((_, j) => j !== i) }, tr`${nm} 키 지우기`)), person && btn(tr('여기서 점프'), () => patchActor(a.id, { actions: [...(raw.actions ?? []), { do: 'jump', t: +A.t.toFixed(2), height: .5 }] }, tr`${nm} 점프`)), person && raw.actions?.length > 0 && btn(tr('점프·시선 지우기'), () => patchActor(a.id, { actions: undefined }, tr('동작 지우기'))))),
    group(tr('부딪히거나 날아가게'), h('div', { class: 'row say' }, tr`${A.t.toFixed(1)}초에`, sel({ push: tr('밀려서'), blast: tr('폭발로') }, A.hit, v => { A.hit = v; renderPanel(); }, tr('충돌 종류')), sel(POWER, A.power, v => { A.power = v; }, tr('세기')), A.hit === 'push' && sel({ up: tr('위로'), forward: tr('앞으로'), back: tr('뒤로'), left: tr('왼쪽으로'), right: tr('오른쪽으로'), camera: tr('카메라 쪽으로'), away: tr('카메라 반대쪽으로') }, A.dir ?? 'camera', v => { A.dir = v; }, tr('날아갈 방향')), btn(tr('넣기'), () => event(A.hit === 'push' ? { type: 'push', target: a.id, strength: A.power, direction: aim() } : { type: 'blast', at: now.pos.map(v => +v.toFixed(2)), radius: 4, strength: A.power }), { class: 'main' }))),
    raw.asset && fold('refs', tr('영상 모델에 줄 이미지와 이름표'), actorCard(a, raw, patchActor)),
    fold('cast', tr('자세히 (위치, 색, 물리)'), h('p', {}, key ? tr`${key.t}초의 위치 (앞뒤, 높이, 좌우)` : tr('위치 (앞뒤, 높이, 좌우)')), row(...pos.map((v, j) => num(v, x => move(j, x), [tr('앞뒤'), tr('높이'), tr('좌우')][j]))), row(tr('방향 °'), num(yaw, setYaw, tr('방향'), 5), tr('색'), h('input', { type: 'color', value: a.color ?? a.def.color ?? '#999999', 'aria-label': tr('이 물체 색'), onchange: e => patchActor(a.item === a.id || a.origin === 'set' ? a.id : a.item, { color: e.target.value }, tr`${nm} 색`) })),
      two(tr('물리'), sel({ off: tr('정해 준 대로 움직임'), start: tr('처음부터 물리'), now: tr`${A.t.toFixed(1)}초부터 물리`, ...(raw.physics?.from ? { keep: tr`${raw.physics.from}초부터 물리` } : {}) }, !raw.physics ? 'off' : raw.physics.from ? 'keep' : 'start', v => v !== 'keep' && patchActor(a.id, { physics: v === 'off' ? undefined : v === 'start' ? {} : { from: +A.t.toFixed(2) } }, tr`${nm} 물리`), tr('물리 상태'))),
      raw.asset && h('h4', {}, tr`보관함의 ${called(a.def.name) ?? raw.asset}`), raw.asset && h('p', {}, tr`여기부터는 이것을 쓰는 씬 ${uses}개가 모두 바뀝니다.`), raw.asset && row(tr('색'), h('input', { type: 'color', value: a.def.color ?? '#999999', 'aria-label': tr('보관함 색'), onchange: e => save([{ op: 'set', path: `asset/${raw.asset}/color`, value: e.target.value }], tr`보관함 ${called(a.def.name)} 색`) }), person && tr('키 m'), person && num(a.def.height ?? 1.75, v => save([{ op: 'set', path: `asset/${raw.asset}/height`, value: v }], tr`${called(a.def.name)} 키`), tr('키'), .01), ...(a.def.model ? resize(a.def, raw.asset) : []), person && sel({ mannequin: tr('팔다리 있음'), pill: tr('알약'), athlete: tr('운동선수') }, a.def.body ?? 'mannequin', v => save([{ op: 'set', path: `asset/${raw.asset}/body`, value: v }], tr`${called(a.def.name)} 몸`), tr('몸 형태')))),
    events(),
  ];
}
