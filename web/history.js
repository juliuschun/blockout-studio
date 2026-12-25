// 수정 내역. 누가 언제 무엇을 바꿨는지 보고, 컷 하나나 작품 전체를 그때로 되돌린다. 되돌린 일도 내역에 남는다.
import { called, tr } from './lang.js';
import { A, guard, h, open, save, seek, setMode, order, toast, refresh } from './app.js';
import { EN } from './en.js';
import { S, call, put } from './store.js';
import { btn, group, row } from './ui.js';
import { fullKey } from './engine/camera.js';
import { keysOf, keyTime } from './path.js';
import { len, sub } from './engine/math.js';
import { shotPic } from './pic.js';
import { renderPanel } from './panels.js';
import { drop } from './draft.js';
import { icon } from './icons.js';

const STEP = 60; let log = null, film = null, asking = false, opened = null, many = STEP;
const load = async () => { if (asking) return; asking = true; const rev = S.history.rev; try { log = { ...await call('/api/history', { limit: many }), rev, many }; film = S.id; } finally { asking = false; } if (A.tab === '내역') renderPanel(); };

/** 카메라가 어떻게 달라졌는지 짧게. */
export function moved(a, b) {
  if (!a || !b) return ''; const x = keysOf({ camera: a }), y = keysOf({ camera: b }), w = []; if (JSON.stringify(a.target) !== JSON.stringify(b.target)) w.push(tr('찍을 대상'));
  if (x.length !== y.length) w.push(tr`구도 ${x.length}개 → ${y.length}개`); else for (const [k, name, unit, tol, n] of [['distance', tr('거리'), 'm', .04, 1], ['azimuth', tr('좌우'), '°', .6, 0], ['elevation', tr('높이'), '°', .6, 0], ['lens', tr('렌즈'), 'mm', .6, 0], ['roll', tr('기울기'), '°', .6, 0]]) {
    const i = x.reduce((m, _, j) => Math.abs(y[j][k] - x[j][k]) > Math.abs(y[m][k] - x[m][k]) ? j : m, 0); if (Math.abs(y[i][k] - x[i][k]) > tol) w.push(`${name} ${x[i][k].toFixed(n)} → ${y[i][k].toFixed(n)}${unit}`);
  }
  if (x.length === y.length) { if (x.some((k, j) => len(sub(k.aim, y[j].aim)) > .02)) w.push(tr('화면 중심')); if (x.some((k, j) => Math.abs(k.at - y[j].at) > .005)) w.push(tr('구도의 시각')); }
  if ((a.handheld ?? 0) !== (b.handheld ?? 0)) w.push(tr('흔들림')); return w.join(' · ');
}
const HAND = ['카메라 거리', '카메라 각도', '화면 중심 옮기기'].flatMap(k => [k, EN[k]]);
/** 손으로 같은 컷의 카메라를 잇달아 건드린 것은 한 줄로 묶는다. */
export function gather(rows, at) {
  const out = [], one = r => r.cams.length === 1 && r.count === 1 && !r.docs.length, hand = r => one(r) && HAND.includes(r.label);
  for (const r of rows) {
    const p = out.at(-1), q = p?.rows.at(-1); // rows는 새것이 먼저다
    if (q && hand(q) && hand(r) && q.by === r.by && q.time - r.time < 20 && (q.n > at) === (r.n > at) && ['scene', 'dir', 'shot'].every(k => q.cams[0][k] === r.cams[0][k])) p.rows.push(r); else out.push({ rows: [r] });
  }
  return out.map(({ rows }) => { const [a, z] = [rows[0], rows.at(-1)]; return { n: a.n, by: a.by, time: a.time, count: rows.length, labels: [...new Set(rows.map(r => r.label).reverse())], docs: a.docs, cams: one(a) ? [{ ...a.cams[0], before: z.cams[0].before }] : a.cams, cameras: a.count }; });
}
const day = t => { const d = new Date(t * 1000), n = new Date(), gap = Math.round((new Date(n.getFullYear(), n.getMonth(), n.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5); return gap === 0 ? tr('오늘') : gap === 1 ? tr('어제') : tr`${d.getMonth() + 1}월 ${d.getDate()}일`; };
const clock = t => { const d = new Date(t * 1000); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const KIND = { asset: [tr('인물·소품'), 'assets'], set: [tr('배경'), 'sets'], move: [tr('카메라 움직임'), 'moves'], motion: [tr('동작'), 'motions'] };
const place = doc => { const [k, id] = doc.split('/'); return k === 'film' ? tr('작품') : k === 'scene' ? S.scenes[id]?.title ?? tr('지워진 씬') : `${KIND[k][0]} ${called(S[KIND[k][1]][id]?.name) ?? id}`; };
const find = c => S.scenes[c.scene]?.[c.dir]?.find(x => x.id === c.shot), where = c => { const s = S.scenes[c.scene]; if (!s) return tr('지워진 씬'); const i = s.shots.findIndex(x => x.id === c.shot); return `${s.title ?? c.scene} · ${c.dir === 'takes' ? tr('다른 앵글') : i < 0 ? tr('지워진 컷') : tr`${i + 1}번 컷`}`; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** 고친 컷으로 가서 전과 뒤를 보여 준다. */
async function show(g) {
  if (opened === g.n) { opened = null; return renderPanel(); } opened = g.n; const c = g.cams[0], id = c?.scene ?? g.docs.find(d => d.startsWith('scene/'))?.slice(6);
  if (id && order().includes(id)) { await setMode('scene'); A.tab = '내역'; if (A.scene !== id) await open(id, 0); const s = c?.dir === 'shots' && A.film.shots.find(s => s.id === c.shot); if (s) seek(s.start); } renderPanel();
}
const restore = (c, camera) => { if (find(c)?.status === 'locked') return toast(tr('확정한 컷입니다. 장면 탭에서 확정을 풀면 고칠 수 있습니다'), true); drop(); return save([{ op: 'set', path: `scene/${c.scene}/${c.dir}/${c.shot}/camera`, value: camera }], tr('내역에서 카메라 되돌림')); };
async function whole(n, label) { drop(); const r = await call('/api/restore', { n, label }); put(r.changed); S.history = r.history; await refresh(); toast(label); }

function detail(g) {
  const c = g.cams.length === 1 && g.cams[0], now = c && find(c), s = c && now && A.scene === c.scene && !A.board && (c.dir === 'shots' ? A.film.shots.find(x => x.id === c.shot) : { ...now, take: true, start: now.start ?? 0 }), pics = s && c.before && c.after && c.dir === 'shots';
  // 가장 많이 달라진 순간을 찍는다
  const at = camera => { const K = keysOf({ camera }), B = keysOf({ camera: c.before }), E = keysOf({ camera: c.after }); let i = 0; if (B.length === E.length) i = K.reduce((m, _, j) => far(B[j], E[j]) > far(B[m], E[m]) ? j : m, 0); return keyTime(A.film, s, fullKey(K[Math.min(i, K.length - 1)])); };
  const shotOf = (camera, label) => h('div', { class: 'choice' }, shotPic({ ...s, camera }, at(camera)), h('span', {}, label)), later = log.at - g.n;
  return h('div', { class: 'more' }, pics && h('div', { class: 'choices', style: '--n:2' }, shotOf(c.before, tr('고치기 전')), shotOf(c.after, tr('고친 뒤'))),
    now && row(c.before && !same(now.camera, c.before) && btn([icon('undo'), tr('이 컷만 고치기 전으로')], () => restore(c, c.before)), c.after && !same(now.camera, c.after) && btn(tr('이 컷만 고친 뒤로'), () => restore(c, c.after))),
    later > 0 && row(btn(tr('작품 전체를 이때로'), () => whole(g.n, tr`${day(g.time)} ${clock(g.time)} 상태로 되돌림`), { title: tr`이 뒤에 고친 ${later}번을 한꺼번에 되돌립니다. 되돌린 일도 내역에 남아 다시 돌아올 수 있습니다` })));
}
const far = (a, b) => Math.abs(Math.log(b.distance / a.distance)) * 40 + Math.abs(b.azimuth - a.azimuth) + Math.abs(b.elevation - a.elevation) + Math.abs(b.lens - a.lens) + len(sub(a.aim, b.aim)) * 10;

export function historyTab() {
  if (film !== S.id) log = null; if (!log || log.rev !== S.history.rev || log.many !== many) guard(load)(); if (!log) return [h('p', {}, tr('불러오는 중'))];
  if (!log.rows.length) return [h('p', {}, tr('아직 고친 것이 없습니다. 고칠 때마다 여기에 남습니다.'))];
  const days = []; for (const g of gather(log.rows, log.at)) { const d = day(g.time); if (days.at(-1)?.d !== d) days.push({ d, list: [] }); days.at(-1).list.push(g); }
  const card = g => { const gone = g.n > log.at, c = g.cams[0], more = c && g.cams.length === 1 ? moved(c.before, c.after) : g.cameras > 1 ? tr`컷 ${g.cameras}개의 카메라` : '', spots = [...new Set([...(g.cams.length === 1 ? [where(c)] : g.cams.map(c => place(`scene/${c.scene}`))), ...g.docs.map(place)])], on = opened === g.n;
    return h('div', { class: `past ${gone ? 'gone' : ''} ${g.n === log.at ? 'latest' : ''}` }, h('button', { class: 'line', 'aria-expanded': on, 'aria-label': `${clock(g.time)} ${g.labels.join(', ')}`, onclick: guard(() => show(g)) },
      h('time', {}, clock(g.time)), h('span', {}, h('b', {}, g.labels.slice(0, 3).join(' · '), g.count > 1 && h('i', {}, tr`${g.count}번`)), h('small', {}, spots.slice(0, 2).join(', ') + (spots.length > 2 ? tr` 외 ${spots.length - 2}` : '')), more && h('small', { class: 'val' }, more)), h('em', { class: g.by === '사용자' ? '' : 'ai' }, gone ? tr('되돌림') : g.by === '사용자' ? tr('나') : g.by)), on && !gone && detail(g)); };
  return [h('p', {}, tr('누르면 그 컷으로 가서 고치기 전과 뒤를 보여 줍니다.')), ...days.map(({ d, list }) => group(d, h('div', { class: 'pasts' }, ...list.map(card)))), log.rows.at(-1).n > 1 && btn(tr('더 보기'), () => { many += STEP; renderPanel(); })];
}
