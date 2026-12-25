// 서버와 이어 둔 선. 바깥의 Claude Code나 Codex가 고치면 바로 다시 그리고, "지금 보는 것"을 물으면 답한다.
import { tr } from './lang.js';
import { A, flushCamera, frames, guard, open, order, paint, pause, play, prepare, refresh, seek, setFree, setMode, setRange, shot, timeline, toast, context, header } from './app.js';
import { S, call, pull, pullNotes, pullTakes } from './store.js';
import { original } from './draft.js';
import { moment, moments } from './moment.js';
import { renderPanel } from './panels.js';
import { chat, pins } from './chat.js';
import { go } from './cut.js';
import { expand } from './moves.js';
import { takesChanged } from './takes.js';

let build = null, waiting = null;
/** 도구 자체가 고쳐지면 하던 자리 그대로 다시 연다. 글을 쓰거나 내보내는 중이면 끝날 때까지 기다린다. */
function renew() {
  if (waiting) return; const typing = () => [...document.querySelectorAll('#words,#bubble textarea,#panel textarea:focus,#panel input:focus')].some(e => e === document.activeElement || (e.value && !e.closest('#panel'))), busy = () => A.busy || A.playing || document.querySelector('.rec') || typing();
  if (busy()) toast(tr('스튜디오가 새로 고쳐졌습니다. 하던 일을 마치면 바로 반영합니다')); waiting = setInterval(() => { if (busy()) return; clearInterval(waiting); Promise.resolve(flushCamera()).finally(() => location.reload()); }, 600);
}
const page = [...crypto.getRandomValues(new Uint8Array(8))].map(v => v.toString(16).padStart(2, '0')).join('');
export const sync = async () => { const label = await pull(); if (label === null) return; try { await refresh(); } catch (e) { throw new Error(tr`이 값으로는 장면을 만들 수 없습니다 (${e.message}).`); } if (label) toast(label); };
export const notes = async () => { if (await pullNotes()) { renderPanel(); timeline(); chat(); pins(); } };

/** 가리킨 곳을 값과 그림으로. 화면은 그대로 둔다. */
export async function look(d) {
  if (A.busy) throw new Error(tr('영상을 내보내는 중입니다. 끝난 뒤 다시 하세요')); if (!A.film) throw new Error(tr('화면이 아직 준비되지 않았습니다'));
  if (d.scene && !S.scenes[d.scene]) throw new Error(tr`씬 ${d.scene}이(가) 없습니다. 있는 씬: ${order().join(', ')}`);
  const scene = d.scene ?? A.scene, f = scene === A.scene ? A.film : await prepare(scene), here = scene === A.scene && d.from == null, max = f.duration - 1 / f.fps;
  const from = Math.min(Math.max(0, d.from ?? (here ? A.range?.[0] ?? A.t : 0)), max), to = d.from != null ? d.to ?? from : here ? A.range?.[1] ?? from : f.duration, object = d.object ?? (here ? A.pick : null), point = d.point ?? (here && !d.object ? A.spot : null);
  if (object && !f.byId.has(object) && d.from == null) throw new Error(tr`물체 ${object}이(가) 이 씬에 없습니다`);
  const held = f.forced, take = d.shot && S.scenes[scene].takes?.find(x => x.id === d.shot); f.forced = take ? { ...take, take: true } : here ? held : null; const again = original(f, scene); // 저장된 값을 본다
  try {
  const free = A.free && here && !A.range, m = moment(f, { scene, from, to, object, point }), times = d.times?.length ? d.times.map(t => Math.min(Math.max(0, t), max)) : moments(f, from, to);
  const picture = d.picture === false ? null : { data: frames(f, times, { object, point }), frames: times.map(t => ({ t: +t.toFixed(3), shot: f.shotOf(t).id })) };
  return { view: { ...context(), playing: A.playing, 자유_시점: free || undefined }, moment: m, picture };
  } finally { again(); f.forced = held; paint(); }
}
const DO = {
  look,
  async check(d) { await sync(); for (const id of d.scenes) if (S.scenes[id]) try { await prepare(id); } catch (e) { throw new Error(tr`이 값으로는 ${id} 장면을 만들 수 없습니다 (${e.message}).`); } },
  async expand(d) { await sync(); return { ops: await expand(d.ops, id => id === A.scene && A.film ? A.film : prepare(id)) }; },
  async go(d) {
    if (d.scene && !order().includes(d.scene)) throw new Error(tr`씬 ${d.scene}이(가) 없습니다. 있는 씬: ${order().join(', ')}`);
    if (d.play === false || d.t !== undefined || d.shot !== undefined || d.scene || d.cut !== undefined) pause(); if (d.cut !== undefined) { await setMode('cut'); await go(d.cut); } else if ((A.cut || A.board) && (d.scene || d.shot !== undefined || d.t !== undefined || d.range)) await setMode('scene'); if (d.scene && d.scene !== A.scene) await open(d.scene, 0);
    if (d.shot !== undefined) { const s = A.film.shots.find((s, i) => s.id === d.shot || String(i + 1) === String(d.shot)); if (!s) throw new Error(tr`컷 ${d.shot}이(가) 없습니다`); seek(s.start); }
    if (d.range) { setRange(d.range); seek(d.range[0]); } if (d.t !== undefined) seek(d.t); if (d.free !== undefined && d.free !== A.free) setFree(d.free);
    if (d.select !== undefined) { if (d.select && !A.film.byId.has(d.select)) throw new Error(tr`물체 ${d.select}이(가) 없습니다`); A.pick = d.select || null; A.spot = null; paint(); renderPanel(); chat(); } if (d.play) play();
    return { view: { ...context(), playing: A.playing } };
  },
};
async function answer(q) {
  try { if (q.film && q.film !== S.id) throw new Error(tr('화면에 다른 작품이 열려 있습니다')); await call('/api/answer', { id: q.id, value: await DO[q.do](q) }); }
  catch (e) { await call('/api/answer', { id: q.id, error: e.message || String(e) }).catch(() => {}); }
}
export function connect() {
  const es = new EventSource(`/api/live/${page}`), touch = () => call('/api/touch', { page }).catch(() => {});
  es.onmessage = guard(async e => {
    const d = JSON.parse(e.data); if (d.film !== S.id) return A.moving || location.reload(); if (build && d.build !== build) renew(); build ??= d.build;
    for (const q of d.asks) answer(q); if (d.notes !== S.noteRev) notes().catch(() => {}); if (d.takes !== S.takeRev) pullTakes().then(takesChanged).catch(() => {}); if (d.rev !== S.history.rev && !d.asks.some(q => q.do === 'check')) await sync();
  });
  addEventListener('focus', touch); document.addEventListener('pointerdown', touch);
}
