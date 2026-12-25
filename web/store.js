// 문서를 읽고 고치는 창구. 서버가 없으면(체험 페이지) 메모리에서만 동작한다.
import { relay, tr } from './lang.js';
export const S = { film: null, scenes: {}, sets: {}, assets: {}, moves: {}, motions: {}, notes: [], history: {}, editors: [], demo: false };
export const clone = o => structuredClone(o);
const head = { 'Content-Type': 'application/json', 'X-Studio': '1' };

export async function call(path, body) {
  const r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: head, body: body instanceof Blob || ArrayBuffer.isView(body) ? body : JSON.stringify(body) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(relay(j.error) ?? tr`서버가 답하지 않습니다 (${r.status})`);
  return j;
}
const undo = [], redo = [];
export async function load() {
  let s = null;
  try { const r = await fetch('/api/state'); if (r.ok && r.headers.get('content-type')?.includes('json')) s = await r.json(); } catch { /* 서버 없음 */ }
  if (!s) { s = await (await fetch('./demo.json')).json(); s.demo = true; }
  Object.assign(S, s); return S;
}

/** 서버 docs.py의 apply와 같은 규칙. */
function applyOps(ops) {
  const out = {};
  for (const op of ops) {
    const p = op.path.split('/').filter(Boolean), n = p[0] === 'film' ? 1 : 2, doc = p.slice(0, n).join('/'), rest = p.slice(n);
    out[doc] ??= clone(getDoc(doc) ?? null);
    if (!rest.length) { out[doc] = op.op === 'remove' ? null : clone(op.value); continue; }
    let node = out[doc]; const at = (o, k) => Array.isArray(o) ? (o.findIndex(x => x?.id === k) + 1 || (/^\d+$/.test(k) && +k < o.length ? +k + 1 : 0)) - 1 : k;
    for (const k of rest.slice(0, -1)) { const i = at(node, k); if (!Array.isArray(node) && node[i] === undefined) node[i] = ['actors', 'events', 'keys', 'actions', 'items', 'takes', 'clips', 'over', 'sound', 'lines', 'referenceFrames', 'looks'].includes(i) ? [] : {}; node = node[i]; }
    const k = rest.at(-1), i = at(node, k);
    if (op.op === 'remove') Array.isArray(node) ? node.splice(i, 1) : delete node[i];
    else if (Array.isArray(node) && (i === -1 || k === '+')) node.push(clone(op.value)); else node[i] = clone(op.value);
  }
  for (const d of Object.values(out)) { if (!d) continue; d.lines?.sort((a, b) => a.t - b.t); d.shots?.sort((a, b) => a.end - b.end); for (const a of [...(d.actors ?? []), ...(d.items ?? [])]) for (const k of ['keys', 'actions']) a[k]?.sort((x, y) => x.t - y.t); for (const s of [...(d.shots ?? []), ...(d.takes ?? [])]) s.camera?.keys?.sort((a, b) => a.at - b.at); }
  return out;
}
export const getDoc = d => { const [k, id] = d.split('/'); return k === 'film' ? S.film : S[k + 's'][id]; };
export function put(changed) { for (const [d, v] of Object.entries(changed)) { const [k, id] = d.split('/'); if (k === 'film') S.film = v; else if (v) S[k + 's'][id] = v; else delete S[k + 's'][id]; } }

let chain = Promise.resolve();
const serial = f => { const p = chain.then(f); chain = p.catch(() => {}); return p; };
const labels = () => ({ undo: undo.at(-1)?.label, redo: redo.at(-1)?.label });

export const edit = (ops, label) => serial(async () => {
  let r;
  if (S.demo) { const changed = applyOps(ops), before = Object.fromEntries(Object.keys(changed).map(d => [d, clone(getDoc(d) ?? null)])); undo.push({ label, before, changed }); redo.length = 0; r = { changed, history: labels() }; }
  else r = await call('/api/edit', { ops, label });
  put(r.changed); S.history = r.history; return r.changed;
});
export const step = back => serial(async () => {
  let r;
  if (S.demo) { const h = (back ? undo : redo).pop(); if (!h) throw new Error(back ? tr('되돌릴 것이 없습니다') : tr('다시 실행할 것이 없습니다')); (back ? redo : undo).push(h); r = { label: h.label, changed: clone(back ? h.before : h.changed), history: labels() }; }
  else r = await call(back ? '/api/undo' : '/api/redo', {});
  put(r.changed); S.history = r.history; return r;
});
/** 화면 밖에서 바뀐 문서를 읽는다. 바뀐 것이 없으면 null, 있으면 알릴 말. */
export const pull = () => serial(async () => { const s = await call('/api/state'); if (s.history.rev === S.history.rev) return null; const old = S.history, more = s.history.at > old.at; delete s.notes; delete s.noteRev; Object.assign(S, s); return more ? tr`고침: ${s.history.undo}` : tr('되돌림'); });
export const pullNotes = async () => { const r = await call('/api/notes'); if (r.noteRev === S.noteRev) return false; S.notes = r.notes; S.noteRev = r.noteRev; return true; };
export const pullTakes = async () => { const r = await call('/api/takes'), old = S.takes ?? []; S.takes = r.takes; S.takeRev = r.takeRev; return old; };
let noteId = 0;
const NOAI = tr('체험 페이지에는 AI가 없습니다. Mac에 설치된 버전에서는 Claude나 Codex가 고치고 여기에 답합니다.');
export async function addNote(n) {
  if (S.demo) { const x = { ...n, id: `demo${noteId++}`, status: 'open', still: undefined, audio: undefined, msgs: [{ by: '감독', text: n.text }, ...(n.kind === 'request' ? [{ by: '체험판', text: NOAI }] : [])] }; S.notes.push(x); return x; }
  const x = await call('/api/note', n); if (!S.notes.some(y => y.id === x.id)) S.notes.push(x); return x;
}
export async function noteAction(name, body) {
  if (S.demo) { const n = S.notes.find(x => x.id === body.id); if (name === 'remove') S.notes = S.notes.filter(x => x !== n); if (name === 'done') n.status = 'done'; if (name === 'text') { n.text = body.text; n.msgs = [{ by: '감독', text: n.text }]; } if (name === 'say') n.msgs.push({ by: '감독', text: body.text }, { by: '체험판', text: NOAI }); return n ?? {}; }
  return call(`/api/note/${name}`, body);
}
