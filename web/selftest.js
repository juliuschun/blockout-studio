// 주소 끝에 #selftest 를 붙이면 이 컴퓨터에서 물리, 그리기, 내보내기를 재서 exports/작품/selftest.json 에 적는다.
import { A, open, order, paint, prepare } from './app.js';
import { S, call } from './store.js';
import { movie } from './export.js';
import { bake } from './engine/physics.js';
export async function run() {
  const out = { gpu: null, scenes: {} }, ms = async f => { const t = performance.now(); const r = await f(); return [Math.round((performance.now() - t) * 10) / 10, r]; };
  try {
    const g = A.gl.getContext(), x = g.getExtension('WEBGL_debug_renderer_info'); out.gpu = x && g.getParameter(x.UNMASKED_RENDERER_WEBGL); const px = new Uint8Array(4), list = [];
    for (const id of order()) { const [load, film] = await ms(() => prepare(id)); const [physics] = film.physical ? await ms(() => bake(film)) : [0]; await open(id); const t = []; for (let i = 0; i < Math.min(40, film.frames); i++) { A.t = i / film.fps; t.push((await ms(() => { paint(); g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, px); }))[0]); } out.scenes[id] = { load, physics, frame: t.sort((a, b) => a - b)[t.length >> 1] }; list.push({ film, from: 0, to: film.frames }); }
    A.busy = true; const [t, r] = await ms(() => movie(A.gl, list, ['selftest.mp4'])); Object.assign(out, { exportMs: t, frames: list.reduce((n, x) => n + x.to, 0), size: [S.film.width, S.film.height], file: r.path });
  } catch (e) { out.error = String(e.stack ?? e); }
  A.busy = false; await call('/api/export/file', { file: ['selftest.json'], text: JSON.stringify(out, null, 1) });
}
