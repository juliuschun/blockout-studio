// 카메라 화면에 실제로 누가 얼마나 보이는지 작은 그림으로 그려서 센다. 자세, 잘림, 가림이 모두 화면 그대로 반영된다.
import { THREE, len, sub } from './math.js';

const W = 160, H = 90, target = new THREE.WebGLRenderTarget(W, H), pixels = new Uint8Array(W * H * 4), paints = [], memo = new WeakMap();
const paint = i => paints[i] ??= new THREE.MeshBasicMaterial({ color: new THREE.Color((i & 255) / 255, (i >> 8) / 255, 0), side: THREE.DoubleSide, toneMapped: false, fog: false });

/** 배우마다 { n: 화면에서 차지하는 비율, w: 가운데일수록 크게 친 비율, x, y }. 유리, 연기, 안내선은 빼고 본다. */
function count(gl, film, shot, t) {
  const S = film.three, now = film.now, forced = film.forced, bg = S.background, fog = S.fog, shadow = gl.shadowMap.enabled, old = [], off = [], ids = new Map(film.actors.map((a, i) => [a.id, i + 1])), sum = new Map();
  try {
    film.forced = shot; film.pose(t); film.veil.visible = false; S.background = new THREE.Color(0); S.fog = null; gl.shadowMap.enabled = false;
    S.traverse(o => {
      if (o.isLine || o.isPoints || o.isSprite || (o.isMesh && [o.material].flat().some(m => m.transparent || !m.depthTest))) { if (o.visible) { off.push(o); } return; }
      if (!o.isMesh) return; let p = o; while (p && p.userData.actor === undefined) p = p.parent; old.push([o, o.material]); o.material = paint(ids.get(p?.userData.actor) ?? 0);
    });
    for (const o of off) o.layers.disable(0); // visible을 끄면 딸린 물체까지 사라진다
    gl.setRenderTarget(target); gl.clear(); gl.render(S, film.cam); gl.readRenderTargetPixels(target, 0, 0, W, H, pixels);
  } finally {
    gl.setRenderTarget(null); for (const [o, m] of old) o.material = m; for (const o of off) o.layers.enable(0);
    S.background = bg; S.fog = fog; gl.shadowMap.enabled = shadow; film.forced = forced; if (now !== undefined) film.pose(now);
  }
  for (let i = 0; i < W * H; i++) {
    const id = pixels[i * 4] + pixels[i * 4 + 1] * 256; if (!id) continue; const x = (i % W + .5) / W, y = 1 - (Math.floor(i / W) + .5) / H, s = sum.get(id) ?? sum.set(id, { n: 0, w: 0, x: 0, y: 0 }).get(id);
    s.n++; s.w += Math.exp(-((x - .5) ** 2 + (y - .5) ** 2) * 6); s.x += x; s.y += y;
  }
  return new Map([...sum].map(([id, s]) => [film.actors[id - 1], { n: s.n / W / H, w: s.w / W / H, x: s.x / s.n, y: s.y / s.n }]));
}

/** 그 시각에 화면이 보여 주는 대상 { c 카메라, d 거리, x, y 화면 위치, who 배우들 }. 컷에 정해 둔 대상이 잘 보이면 그것, 아니면 화면을 가장 크게 채운 인물이나 탈것. 없으면 who가 비어 있다. also는 정해 둔 대상보다 더 눈에 띄는 다른 배우. */
export function shown(gl, film, shot, t) {
  const key = `${shot.id} ${t.toFixed(3)} ${JSON.stringify(shot.camera)}`, book = memo.get(film) ?? memo.set(film, new Map()).get(film); if (book.has(key)) return book.get(key);
  const see = count(gl, film, shot, t), held = film.forced; film.forced = shot; const c = film.camera(t); film.forced = held;
  const sight = (who, at, least) => { const s = who.map(a => see.get(a)).filter(Boolean), n = s.reduce((v, p) => v + p.n, 0); return n < least ? null : { c, who, d: len(sub(at, c.eye)), x: s.reduce((v, p) => v + p.x * p.n, 0) / n, y: s.reduce((v, p) => v + p.y * p.n, 0) / n, w: s.reduce((v, p) => v + p.w, 0) * (who.every(a => a.def.kind === 'vehicle') ? 1 : 1.5) }; };
  const own = [shot.camera.target].flat().map(id => film.byId.get(id)).filter(Boolean), aim = own.length ? sight(own, film.target(shot.camera.target, t), .002) : null;
  const best = [...see.keys()].filter(a => a.def && a.def.kind !== 'prop').map(a => sight([a], film.target(a.id, t), .008)).filter(Boolean).sort((p, q) => q.w - p.w)[0];
  const r = aim && (!best || aim.w * 3 >= best.w || own.includes(best.who[0])) ? { ...aim, also: best && best.w > aim.w && !own.includes(best.who[0]) ? best : null } : best ?? { c, who: [], d: len(sub(c.look, c.eye)), x: .5, y: .5 }; book.set(key, r); return r;
}
