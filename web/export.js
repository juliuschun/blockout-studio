// 프레임을 그려 서버의 FFmpeg로 보낸다. 화면 미리보기와 같은 film을 쓰므로 결과가 같다.
import { inWindow } from './reference-plan.js';
import { tr } from './lang.js';
import { THREE, len, sub } from './engine/math.js';
import { apply, describe } from './engine/camera.js';
import { S, call } from './store.js';
import { reelReader } from './reel.js';
import { partsFor } from './sound.js';
import { linesIn, scriptText } from './script.js';
import { actionText, detailText, detailsIn } from './details.js';
import { chosen, inShotAssets, resolve, tagOf, worn } from './refs.js';

const depthMat = new THREE.ShaderMaterial({ uniforms: { near: { value: .6 }, far: { value: 80 } }, side: THREE.DoubleSide,
  vertexShader: 'varying float d; void main(){ vec4 q = vec4(position,1.);\n#ifdef USE_INSTANCING\n q = instanceMatrix * q;\n#endif\n vec4 p = modelViewMatrix * q; d = -p.z; gl_Position = projectionMatrix * p; }',
  fragmentShader: 'varying float d; uniform float near, far; void main(){ float v = 1. - clamp(log(max(d,near)/near)/log(far/near),0.,1.); gl_FragColor = vec4(vec3(v),1.); }' });
export const idColor = i => new THREE.Color().setHSL((i * .381966) % 1, .85, i % 2 ? .62 : .42);

/** 한 프레임을 지금 크기로 그린다. pass: beauty | depth | id */
export function draw(gl, film, t, pass = 'beauty', cam = null) {
  const c = cam ?? film.pose(t), s = film.three, bg = s.background, fog = s.fog;
  if (cam) film.poseWorld(t);
  if (pass === 'beauty') { gl.render(s, film.cam); return c; }
  film.veil.visible = false; s.background = new THREE.Color(0); s.fog = null; const shadow = gl.shadowMap.enabled; gl.shadowMap.enabled = false;
  if (pass === 'depth') { s.overrideMaterial = depthMat; gl.render(s, film.cam); s.overrideMaterial = null; }
  else {
    const old = [];
    s.traverse(o => { if (!o.isMesh) return; let p = o; while (p && p.userData.actor === undefined) p = p.parent; const i = film.actors.findIndex(a => a.id === p?.userData.actor); old.push([o, o.material]); o.material = i < 0 ? black : (film.idMats ??= new Map()).get(i) ?? film.idMats.set(i, new THREE.MeshBasicMaterial({ color: idColor(i) })).get(i); });
    gl.render(s, film.cam); for (const [o, m] of old) o.material = m;
  }
  s.background = bg; s.fog = fog; gl.shadowMap.enabled = shadow; return c;
}
const black = new THREE.MeshBasicMaterial({ color: 0 });
export const idLegend = film => film.actors.map((a, i) => `#${idColor(i).getHexString()}  ${a.id}  ${a.def.name ?? ''}`).join('\n');

function read(gl, w, h, px) { const g = gl.getContext(); g.readPixels(0, 0, w, h, g.RGBA, g.UNSIGNED_BYTE, px); return px; }

/** 모션블러(셔터 180°)와 심도는 여러 번 그려 평균낸다. 컷 경계를 넘지 않는다. */
function gather(gl, film, f, w, h, px, sum, { blur, dof }) {
  const N = 16, shot = film.shotOf(f), lo = Math.min(f, shot.start), hi = f < shot.end ? shot.end - 1e-4 : Infinity; sum.fill(0);
  for (let i = 0; i < N; i++) {
    const t = blur ? Math.min(hi, Math.max(lo, f + (i / N) * .5 / film.fps)) : f, c = film.pose(t);
    if (dof) {
      const r = c.lens / (2 * c.fstop) / 1000, a = i * 2.399963, q = Math.sqrt((i + .5) / N) * r, d = c.focus, m = film.cam.matrixWorld.elements, right = [m[0], m[1], m[2]], up = [m[4], m[5], m[6]], fw = [-m[8], -m[9], -m[10]];
      const eye = c.eye.map((v, k) => v + right[k] * q * Math.cos(a) + up[k] * q * Math.sin(a)), look = c.eye.map((v, k) => v + fw[k] * d); apply(film.cam, { ...c, eye, look }, film.width / film.height);
    }
    film.cam.setViewOffset(w, h, (i * .618) % 1 - .5, (i * .4142) % 1 - .5, w, h); gl.render(film.three, film.cam); film.cam.clearViewOffset();
    read(gl, w, h, px); for (let k = 0; k < px.length; k++) sum[k] += px[k];
  }
  for (let k = 0; k < px.length; k++) px[k] = sum[k] / N;
}

/** list: [{ film, from, to }]는 프레임 구간, [{ load, times }]는 그때그때 불러온 장면의 시각들(편집본). 이어서 한 파일로 만든다. */
export async function movie(gl, list, file, { pass = 'beauty', sound = true, blur = false, dof = false, ai = false, onProgress = () => {}, stop = () => false } = {}) {
  const { width, height, fps } = S.film, many = pass === 'beauty' && (blur || dof), k = pass === 'beauty' && !many ? 2 : 1, w = width * k, h = height * k;
  const { id } = await call('/api/export/start', { file, w, h, width, height, fps, seconds: list.reduce((n, x) => n + (x.times?.length ?? x.to - x.from), 0) / fps, sound: sound && pass === 'beauty' ? partsFor(list, fps) : [] }), px = new Uint8Array(w * h * 4), sum = many ? new Uint16Array(w * h * 4) : null, total = list.reduce((n, x) => n + (x.times?.length ?? x.to - x.from), 0); let done = 0; const reel = ai && pass === 'beauty' ? reelReader(w, h) : null;
  try {
    gl.setPixelRatio(1); gl.setSize(w, h, false);
    for (const x of list) { const film = x.film ?? await x.load(); if (x.film || x.scene) film.forced = x.forced ?? null; // 씬은 차례가 왔을 때 불러온다. 앞의 씬은 app.js의 prepare가 치운다
      gl.setPixelRatio(1); gl.setSize(w, h, false);
    for (const t of x.times ?? Array.from({ length: x.to - x.from }, (_, i) => (x.from + i) / film.fps)) {
      if (stop()) throw new Error(tr('멈췄습니다'));
      if (reel && !x.angle && await reel.read(x.id ?? x.scene ?? film.scene.id, t, px)) { /* AI 영상 그대로 */ } else if (many) gather(gl, film, t, w, h, px, sum, { blur, dof }); else { draw(gl, film, t, pass); read(gl, w, h, px); }
      await call(`/api/export/${id}/frame`, px); onProgress(++done, total);
    } }
    return await call('/api/export/finish', { id });
  } catch (e) { await call('/api/export/cancel', { id }).catch(() => {}); throw e; }
  finally { reel?.close(); }
}
export function still(gl, film, t, w, h, type = 'image/png') { gl.setPixelRatio(1); gl.setSize(w, h, false); draw(gl, film, t); return gl.domElement.toDataURL(type, .85); }

/** 어느 모델이 맞을지 규칙으로 고른다. 2026-12-24 조사 기준: 4.0은 참고 영상 최대 30초, 4.5는 이미지만 3~45초. */
export function suggest(film, shot) {
  const d = shot.end - shot.start, mid = [.1, .5, .9].map(u => shot.start + d * u), why = [];
  const movers = film.actors.filter(a => a.keys?.length > 1 && mid.some(t => a.track.speed(t) > .6));
  if (movers.length > 1) why.push(tr`${movers.length}개가 함께 움직임`);
  if (film.actors.some(a => a.body && mid.some(t => len(sub(a.body(t).pos, a.body(Math.min(film.duration, t + .1)).pos)) > .05))) why.push(tr('물리 움직임'));
  const K = shot.camera.keys ?? []; if (K.length > 1 && Math.abs(K.at(-1).azimuth - K[0].azimuth) > 45) why.push(tr('큰 카메라 회전'));
  if (d > 30) return { model: 'kling-4.5', why: tr('30초가 넘어 4.0에 들어가지 않습니다') };
  if (why.length) return { model: 'kling-4.0', why: why.join(', ') };
  if (d < 3) return { model: 'kling-4.0', why: tr('4.5의 최소 길이 3초보다 짧습니다') };
  return { model: 'kling-4.5', why: tr('움직임이 단순합니다') };
}
/** 컷 안에서 한 번이라도 화면에 들어오는지. */
export function seen(film, shot, a) {
  const directed = inWindow(S.film.referenceFrames, film.scene.id, a.asset, shot, a.show);
  if (directed !== undefined) return directed;
  const v = new THREE.Vector3();
  const n = Math.min(24, Math.max(4, Math.ceil((shot.end - shot.start) / .6))); return Array.from({ length: n }, (_, i) => .05 + .9 * i / (n - 1)).some(u => { const t = shot.start + (shot.end - shot.start) * u; if (a.show && !a.show.some(([x, y]) => t >= x && t < y)) return false; apply(film.cam, film.camera(t), film.width / film.height); v.set(...film.target(a.id, t)).project(film.cam); return Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1 && v.z < 1; });
}
/** 장소, 나오는 인물의 외형, 작품의 분위기. shots를 주면 그 컷들에 나오는 인물을 모두 적는다. */
export function basicPrompt(film, shot, camera = true, shots = [shot]) {
  const who = film.actors.filter(a => a.asset && a.def.kind !== 'prop' && a.origin === 'scene' && shots.some(s => seen(film, s, a))).map(a => { const w = worn(a.def, a.wear), pics = Object.keys(w.images).length || a.def.refs?.length || w.element; return pics ? `@${tagOf(a.def)}${w.look ? ` (${w.look})` : ''}` : w.look && w.id === 'base' ? `@${tagOf(a.def)}` : w.look; }).filter(Boolean), st = worn(film.set, film.scene.setWear), place = Object.keys(st.images).length || film.set.refs?.length || st.element ? `Location: @${tagOf(film.set)}${st.look ? ` (${st.look})` : ''}` : st.look;
  return [place, [...new Set(who)].join('; '), camera && `Camera: ${describe(film, shot)}`, S.film.look].filter(Boolean).join('. ') + '.';
}
/** 프롬프트를 쓴 뒤에 장면이 바뀐 컷인지. 서버(docs.py)가 값의 지문으로 알려 준다. */
export const isOld = (scene, shot) => !!S.history.old?.includes(`${scene}/${shot.id}`);
/** 컷에 들어갈 이미지와, 그것과 짝을 맞춘 프롬프트. */
export function material(film, shot) { const list = inShotAssets(film, shot, seen), picked = chosen(list, shot), m = shot.model ? { model: shot.model, why: tr('직접 고름') } : suggest(film, shot); return { list, picked, m, prompt: resolve([shot.prompt || [basicPrompt(film, shot), actionText(shot)].filter(Boolean).join(' '), scriptText(film.scene.id, shot), detailText(film.scene.id, shot.start, shot.end, m.model === 'kling-4.0')].filter(Boolean).join(' '), list, picked, { video: m.model === 'kling-4.0' }) }; }

/** 컷 하나의 자료 묶음: 클립, 깊이, ID, 첫·끝 프레임, 프롬프트, 참고 이미지, 설명. */
export async function packageShot(gl, film, shot, options) {
  const fps = film.fps, from = Math.round(shot.start * fps), to = Math.round(shot.end * fps), dir = [film.scene.id, `${String(shot.index + 1).padStart(2, '0')}-${shot.id}`], put = (name, body) => call('/api/export/file', { file: [...dir, name], ...body });
  await movie(gl, [{ film, from, to }], [...dir, 'clip.mp4'], options);
  if (options.depth) await movie(gl, [{ film, from, to }], [...dir, 'depth.mp4'], { ...options, pass: 'depth' });
  if (options.id) { await movie(gl, [{ film, from, to }], [...dir, 'id.mp4'], { ...options, pass: 'id' }); await put('id-colors.txt', { text: idLegend(film) }); }
  await put('first.png', { data: still(gl, film, from / fps, film.width, film.height) }); await put('last.png', { data: still(gl, film, (to - 1) / fps, film.width, film.height) });
  const { picked, m, prompt } = material(film, shot); await put('prompt.txt', { text: prompt }); const refs = [];
  for (const [i, p] of picked.entries()) { const name = `ref-${String(i + 1).padStart(2, '0')}-${tagOf(p.x.d)}-${p.slot}.${p.file.split('.').pop()}`; await put(name, { ref: p.file }); refs.push({ image: i + 1, file: name, tag: tagOf(p.x.d), look: p.x.w.id, slot: p.slot }); }
  await put('info.json', { text: JSON.stringify({ scene: film.scene.id, shot: shot.id, action: shot.action, seconds: +(shot.end - shot.start).toFixed(3), fps, size: [film.width, film.height], model: m.model, reason: m.why, camera: shot.camera, promptBy: shot.prompt ? tr('작성됨') : tr('기본 문장'), promptSource: shot.prompt || basicPrompt(film, shot), promptOld: isOld(film.scene.id, shot), lines: linesIn(film.scene.id, shot).map(x => ({ from: x.from, to: x.to, ...x.l })), details: detailsIn(film.scene.id, shot.start, shot.end), video: 'clip.mp4', refs }, null, 1) });
}
