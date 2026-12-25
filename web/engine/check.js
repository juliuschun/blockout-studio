// 컷마다 구도와 카메라 움직임을 검사한다. 막지는 않고 알려 주기만 한다.
import { tr } from '../lang.js';
import { THREE, len, sub } from './math.js';
import { apply } from './camera.js';

export function inspect(film, shots = film.shots) {
  const out = [], ray = new THREE.Raycaster(), v = new THREE.Vector3();
  const held = film.forced;
  for (const s of shots) {
    film.forced = s;
    const tell = (level, text, t) => { if (!out.some(o => o.shot === s.id && o.text === text)) out.push({ shot: s.id, level, text, t }); };
    if (s.end - s.start < .4) tell('warn', tr('컷이 0.4초보다 짧습니다'), s.start);
    const ids = [s.camera?.target].flat().filter(x => typeof x === 'string'), n = 9; let hidden = 0, lost = 0, bad = null, near = null;
    for (const id of ids) if (!film.byId.has(id)) tell('error', tr`카메라가 볼 대상 "${id}"이(가) 없습니다`, s.start);
    for (let i = 0; i < n; i++) {
      const t = s.start + (s.end - s.start - .02) * i / (n - 1), c = film.camera(t); film.poseWorld(t); apply(film.cam, c, film.width / film.height); film.three.updateMatrixWorld(true);
      for (const a of film.actors) { if (a.def.kind !== 'person') continue; const q = film.at(a, t).pos; if (Math.hypot(q[0] - c.eye[0], q[2] - c.eye[2]) < .5 && c.eye[1] > q[1] - .3 && c.eye[1] < q[1] + (a.def.height ?? 1.75) + .3) near ??= t; }
      for (const id of ids) {
        const a = film.byId.get(id); if (!a) continue;
        const p = film.target(id, t); v.set(...p).project(film.cam);
        if (Math.abs(v.x) > 1 || Math.abs(v.y) > 1 || v.z > 1) { lost++; bad ??= t; continue; }
        const d = sub(p, c.eye), l = len(d); ray.set(new THREE.Vector3(...c.eye), new THREE.Vector3(...d).normalize()); ray.far = l;
        const hit = ray.intersectObjects(film.three.children, true).find(h => h.distance > .02); let o = hit?.object; while (o && o.userData.actor === undefined) o = o.parent;
        if (hit && hit.distance < l - .7 && !ids.includes(o?.userData.actor)) { hidden++; bad ??= t; }
      }
    }
    if (near) tell('warn', tr('카메라가 물체에 너무 가깝거나 파고듭니다'), near);
    const total = n * Math.max(1, ids.length);
    if (lost > total * .3) tell('warn', tr('보는 대상이 화면 밖으로 나갑니다'), bad);
    if (hidden > total * .3) tell('warn', tr('보는 대상이 다른 물체에 가려집니다'), bad);
    // 흔들림: 이웃한 프레임 사이 회전 속도와 그 급변
    let q0 = null, w0 = null, fast = 0, jerk = 0, at = s.start; const dt = 1 / film.fps, q = new THREE.Quaternion();
    for (let t = s.start; t < s.end - dt; t += dt) { apply(film.cam, film.camera(t), film.width / film.height); q.copy(film.cam.quaternion); if (q0) { const w = q0.angleTo(q) * 180 / Math.PI / dt; if (w > fast) { fast = w; at = t; } if (w0 !== null) jerk = Math.max(jerk, Math.abs(w - w0)); w0 = w; } q0 = q.clone(); }
    if (fast > 160) tell('warn', tr`카메라가 너무 빨리 돕니다(초당 ${Math.round(fast)}°)`, at); else if (jerk > 45) tell('warn', tr('카메라 움직임이 한순간 튑니다'), at);
  }
  film.forced = held; return out;
}
