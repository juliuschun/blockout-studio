// 하늘 장면의 배경과 순간 효과. 배경: 물, 노을 하늘, 구름바다, 바위기둥. 효과(scene.fx): 모두 시각 t만으로 그려 되감아도 같다.
import { THREE, clamp, lerp, rad, smooth } from './math.js';
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const random = seed => { let a = seed * 2654435761 >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const h3 = (x, y, z) => { let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647 - 1640531526); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
export function noise3(x, y, z) { const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), u = smooth(x - i), v = smooth(y - j), w = smooth(z - k), q = (a, b, c) => h3(i + a, j + b, k + c); return lerp(lerp(lerp(q(0, 0, 0), q(1, 0, 0), u), lerp(q(0, 1, 0), q(1, 1, 0), u), v), lerp(lerp(q(0, 0, 1), q(1, 0, 1), u), lerp(q(0, 1, 1), q(1, 1, 1), u), v), w); }
const merge = list => { let n = 0; for (const g of list) n += g.attributes.position.count; const p = new Float32Array(n * 3), m = new Float32Array(n * 3); let a = 0; for (const g of list) { p.set(g.attributes.position.array, a); m.set(g.attributes.normal.array, a); a += g.attributes.position.count * 3; g.dispose(); } const o = new THREE.BufferGeometry(); o.setAttribute('position', new THREE.BufferAttribute(p, 3)); o.setAttribute('normal', new THREE.BufferAttribute(m, 3)); return o; };

export const rockRows = ({ size }) => Math.round(clamp(size[1] / 5.5, 8, 50));
/** 바위기둥의 굵기. u는 높이 0~1, a는 방위(라디안). 부서질 때도 같은 모양으로 자른다. */
export const rockRadius = ({ size: [, h], seed = 1, taper = .6, rough = .3 }) => (u, a) => {
  const c = Math.cos(a), s = Math.sin(a), step = Math.floor(u * h / 16 + noise3(c + seed, s, 3) * 1.4), shelf = (h3(step, seed, 7) - .5) * .2;
  return lerp(1, taper, u ** 1.3) + shelf + (noise3(c * 2.1 + seed * 9, u * h / 26, s * 2.1) - .5) * rough * 2 + (noise3(c * 5 + seed, u * h / 9, s * 5) - .5) * rough * .55 + .22 * Math.max(0, .1 - u) / .1;
};
/** 바위기둥: 층이 지고 깎인 면. size [폭, 높이, 깊이], 가운데가 중심. cut: [아래, 위] 단만 잘라 낸다(부서진 그루터기와 덩어리). */
export function rock({ size: [w, h, d], seed = 1, taper = .6, rough = .3, cut }) {
  const all = rockRows({ size: [w, h] }), [lo, hi] = cut ?? [0, all], rows = hi - lo, cols = Math.round(clamp(w / 1.7, 20, 44)), g = new THREE.CylinderGeometry(1, 1, 1, cols, rows), p = g.attributes.position, q = V(), R = rockRadius({ size: [w, h], seed, taper, rough });
  for (let i = 0; i < p.count; i++) {
    q.fromBufferAttribute(p, i); const v = q.y + .5; if (cut) q.y = (lo + v * rows) / all - .5; const u = q.y + .5, r0 = Math.hypot(q.x, q.z), a = Math.atan2(q.z, q.x), c = Math.cos(a), s = Math.sin(a), r = r0 * R(u, a);
    const torn = cut && (v < .001 && lo > 0 || v > .999 && hi < all) ? (noise3(c * r0 * 3 + seed, s * r0 * 3, 11 + (v > .5 ? hi : lo)) - .5) * w * .4 : 0; // 부러진 면은 들쭉날쭉하다
    p.setXYZ(i, c * r * w / 2, q.y * h + torn + (r0 < .5 && !torn ? h * .02 : 0) + (u > .98 ? (noise3(c * 2 + seed, s * 2, 5) - .5) * w * .5 : 0), s * r * d / 2);
  }
  const o = g.toNonIndexed(), q3 = o.attributes.position, col = new Float32Array(q3.count * 3); o.computeVertexNormals();
  for (let i = 0; i < q3.count; i += 3) { const y = (q3.getY(i) + q3.getY(i + 1) + q3.getY(i + 2)) / 3, a = Math.atan2(q3.getZ(i), q3.getX(i)), k = clamp(.8 + .34 * noise3(seed, (y + h) / 4.6 + Math.sin(a * 2 + seed), 1) + .1 * h3(i, seed, 3) - .3 * smooth((9 - (y + h / 2)) / 9), .45, 1.2); const top = o.attributes.normal.getY(i) > .45 && y > h * .44; for (let j = 0; j < 3; j++) { col.set(top ? [.95, .95, .95] : [k, k * (.97 + .03 * k), k * (1.05 - .05 * k)], (i + j) * 3); if (top) { const m = o.attributes.normal; q.set(m.getX(i + j) * .25, 1, m.getZ(i + j) * .25).normalize(); m.setXYZ(i + j, q.x, q.y, q.z); } } } // 지층의 띠, 물에 젖은 밑동, 평평한 꼭대기
  o.setAttribute('color', new THREE.BufferAttribute(col, 3)); return o;
}
export const rockMaterial = color => new THREE.MeshLambertMaterial({ color, vertexColors: true });
/** 부서진 고리 유적. size [지름, 지름, 두께], gap은 빠진 조각의 비율. */
export function ruinBlocks({ size: [w, h, d], seed = 1, gap = .16 }) {
  const n = 34, r = random(seed), out = [];
  for (let i = 0; i < n; i++) { if (r() < gap) continue; const a = i / n * Math.PI * 2, g = new THREE.BoxGeometry(w * .085 * (.85 + r() * .3), Math.PI * w / n * 1.02, d * (.85 + r() * .3)); g.translate(w * .46, 0, 0).rotateZ(a); out.push(g.toNonIndexed().scale(1, h / w, 1)); }
  return out;
}
export const ruin = part => merge(ruinBlocks(part));
/** 구름바다: 큰 덩어리마다 작은 덩어리를 둘러 붙여 뭉게구름을 만든다. holes: [[x, z, 반지름], …] (이 도형 기준). fine은 공의 촘촘함. */
export function clouds({ size: [w, h, d], seed = 1, count = 400, puff = 60, holes = [], fine = 3, color = '#fff2e4', shade = '#a98bb0' }) {
  const r = random(seed), list = [], M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), g = new THREE.IcosahedronGeometry(1, fine), p = g.attributes.position, nn = g.attributes.normal, q = V();
  const put = (x, y, z, s) => { Q.setFromEuler(E.set(0, r() * 6.28, 0)); list.push(M.compose(V(x, y, z), Q, V(s, s * .72, s)).clone()); };
  for (let i = 0; i < count; i++) {
    const x = (r() - .5) * w, z = (r() - .5) * d, y = (r() - .5) * h, big = puff * (.5 + r() * r() * 1.1), n = 7 + Math.floor(r() * 4), turn = r() * 6.28; if (holes.some(([a, b, c]) => Math.hypot(x - a, z - b) < c + big * 1.2)) continue;
    put(x, y - big * .12, z, big); for (let k = 0; k < n; k++) { const a = turn + k / n * 6.28 + r() * .5, u = .62 + r() * .5, s = big * (.3 + r() * .34); put(x + Math.cos(a) * big * u, y + big * (.34 * r() - .06), z + Math.sin(a) * big * u, s); }
  }
  for (let i = 0; i < p.count; i++) { q.fromBufferAttribute(p, i).normalize(); const f = .86 + .3 * noise3(q.x * 2.1 + 9, q.y * 2.1, q.z * 2.1); p.setXYZ(i, q.x * f, (q.y < -.2 ? -.2 + (q.y + .2) * .35 : q.y) * f, q.z * f); nn.setXYZ(i, q.x, q.y, q.z); }
  const m = new THREE.InstancedMesh(g, cloudMaterial(color, shade), list.length); list.forEach((x, i) => m.setMatrixAt(i, x)); m.frustumCulled = false; return m;
}
/** 지금 그리는 장면의 해 방향과, 충격으로 벌어지는 구멍 [x, z, 반지름, 솟는 높이]. scene.js와 buildFx가 그릴 때마다 채운다. */
export const SUN = { value: V(0, 1, 0) }, PUSH = { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, 0, 0)) };
/** 구름 누르기(press)와 가르기(split). 이 효과가 있는 장면의 구름에만 끼운다. 없는 장면의 셰이더는 한 글자도 바뀌지 않는다. */
const MOVES = 4, zeros = () => ({ value: Array.from({ length: MOVES }, () => new THREE.Vector4(0, 0, 0, 0)) });
const MOVE_HEAD = `#ifdef CLOUD_MOVE
uniform vec4 uPress[4], uDepth[4], uFrom[4], uTo[4], uCut[4]; varying float vDark, vRim;
float hill(float k, float c) { return smoothstep(c - .4, c, k) * (1. - smoothstep(c, c + .7, k)); }
float bowl(float k, vec4 q) { return q.x * (smoothstep(0., 1., k) - 1.) + q.y * hill(k, q.z); }
float ditch(float k, vec4 q) { return q.x * (1.5 * (smoothstep(.1, 1.15, k) - 1.) + q.y * hill(k, 1.35)); }
#endif`, MOVE_BODY = `#ifdef CLOUD_MOVE
 float fat = length(im[0].xyz); vDark = vRim = 0.;
 for (int i = 0; i < 4; i++) { vec4 q = uCut[i]; if (q.x > 0.) { vec4 A = uFrom[i], B = uTo[i]; vec2 g = B.xz - A.xz; float L = length(g); g /= L; vec2 h = vec2(-g.y, g.x);
  float whole = 1. - smoothstep(.9, 1.8, fat / q.x); vec2 p = mix(wp.xz, mid.xz, whole) - A.xz; float a = dot(p, g), s = dot(p, h), u = clamp(a / L, 0., 1.), age = A.w - u * B.w, k = abs(s) / q.x, m = dot(mid.xz - A.xz, h), side = m < 0. ? -1. : 1.; // 작은 덩어리는 통째로 비키고, 폭보다 큰 덩어리는 골이 팬다
  float o = smoothstep(0., .1, age) * (1. - smoothstep(1.2, 3.6, age)) * (1. - smoothstep(0., q.x, max(-a, a - L))) * (1. - smoothstep(2., 4., abs(mid.y - mix(A.y, B.y, u)) / q.x)), W = q.x + fat * .7;
  wp.xz += h * side * max(0., W - abs(m) / 2.4) * o * whole; wp.y += o * mix(ditch(k, q), q.x * q.y * exp(-k), whole);
  float gap = 1. - smoothstep(.1, 1.15, k); vRim = max(vRim, hill(k, 1.35) * o * (1. - whole)); vDark = max(vDark, o * mix(gap, .85 * smoothstep(-.1, .8, -dot(normalize(n).xz, h) * side) * (1. - smoothstep(1., 2.4, k)), whole)); // 골 안쪽과, 갈라진 틈을 보는 면은 그늘진다
  n.xz -= h * sign(s) * (ditch(k + .03, q) - ditch(k, q)) / (.03 * q.x) * o * (1. - whole) * n.y; } }
 for (int i = 0; i < 4; i++) { vec4 q = uPress[i]; if (q.w > .5) { vec2 d = wp.xz - q.xz; float l = max(length(d), .01), k = l / q.w, o = 1. - smoothstep(1., 2., abs(mid.y - q.y) / q.w);
  wp.y += bowl(k, uDepth[i]) * o; vDark = max(vDark, uDepth[i].w * o * (1. - .45 * smoothstep(0., .6, k)) * (1. - smoothstep(.55, 1.08, k))); vRim = max(vRim, uDepth[i].w * o * hill(k, uDepth[i].z)); n.xz -= d / l * (bowl(k + .03, uDepth[i]) - bowl(k, uDepth[i])) / (.03 * q.w) * o * n.y; } }
 n = normalize(n);
#endif`;
export function cloudMaterial(color, shade) {
  const m = new THREE.ShaderMaterial({ fog: true, uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), a: { value: new THREE.Color(color) }, b: { value: new THREE.Color(shade) } },
    vertexShader: `#include <common>
#include <fog_pars_vertex>
uniform vec4 uPush[4]; varying vec3 n, e; varying float hy;
${MOVE_HEAD}
void main(){ mat4 im = mat4(1.);
#ifdef USE_INSTANCING
 im = instanceMatrix;
#endif
 vec4 wp = modelMatrix * im * vec4(position, 1.); n = normalize(mat3(modelMatrix) * mat3(im) * normal); hy = position.y;
 vec3 mid = (modelMatrix * vec4(im[3].xyz, 1.)).xyz; // 덩어리째 밀어낸다. 점마다 밀면 구멍 위로 늘어난다
 for (int i = 0; i < 4; i++) { vec4 q = uPush[i]; if (q.z > .5) { vec2 d = mid.xz - q.xy; float l = max(length(d), .01), k = l / q.z; if (k < 2.2) { vec2 to = q.xy + d / l * mix(l, max(l, q.z * (.96 + .56 * k)), 1. - smoothstep(1.2, 2.2, k)); wp.xyz = mid + (wp.xyz - mid) * (1. - .45 * (1. - smoothstep(0., .8, k)) * smoothstep(20., 120., q.z)); wp.xz += to - mid.xz; wp.y += (1. - smoothstep(1., 2.2, k)) * q.w * (.4 + .6 * fract(k * 7.3)); } } }
${MOVE_BODY}
 e = normalize(cameraPosition - wp.xyz); vec4 mvPosition = viewMatrix * wp; gl_Position = projectionMatrix * mvPosition;
 #include <fog_vertex>
}`,
    fragmentShader: `#include <common>
#include <fog_pars_fragment>
uniform vec3 a, b, sun; varying vec3 n, e; varying float hy;
#ifdef CLOUD_MOVE
varying float vDark, vRim;
#endif
void main(){ vec3 m = normalize(n); float k = dot(m, normalize(sun + vec3(0., .55, 0.))) * .62 + m.y * .3 + hy * .12; vec3 c = mix(b, mix(b, a, .52), smoothstep(-.16, .02, k)); c = mix(c, a, smoothstep(.3, .52, k)); c = mix(c, vec3(1., .97, .92), .7 * smoothstep(.66, .86, k));
 c = mix(c, vec3(1., .9, .76), .75 * pow(1. - max(dot(m, e), 0.), 2.6) * smoothstep(.1, 1., dot(-e, sun)));
#ifdef CLOUD_MOVE
 c = mix(c, b * mix(.95, .5, vDark), min(1., vDark * 1.15) * .92); c = mix(c, vec3(1., .97, .92), .75 * vRim * (1. - vDark));
#endif
 gl_FragColor = vec4(c, 1.); // 해를 등진 가장자리가 빛난다
 #include <colorspace_fragment>
 #include <fog_fragment>
}` }); m.uniforms.uPush = PUSH; m.uniforms.sun = SUN; return m;
}
export function skyDome(L, sunDir) {
  const m = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, uniforms: { a: { value: new THREE.Color(L.sky) }, b: { value: new THREE.Color(L.zenith) }, s: { value: new THREE.Color(L.sunColor ?? '#fff') }, d: { value: sunDir } },
    vertexShader: 'varying vec3 v; void main(){ v = position; gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.); }',
    fragmentShader: `varying vec3 v; uniform vec3 a, b, s, d; void main(){ vec3 n = normalize(v); float h = max(n.y, 0.), k = max(dot(n, d), 0.); vec3 c = mix(a, b, pow(smoothstep(0., .75, h), .7)); c = mix(c, s, .55 * pow(k, 7.) * (1. - h)); c = mix(c, mix(s, vec3(1.), .5), .75 * pow(k, 90.)); c = mix(c, vec3(1., .985, .93), smoothstep(.99885, .99915, k)); gl_FragColor = vec4(c, 1.);
#include <colorspace_fragment>
}` });
  const o = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 32), m); o.frustumCulled = false; o.renderOrder = -1000; o.raycast = () => {}; o.userData.fx = true; return o;
}
/** calm이면 물결은 그대로 두고 흰 얼룩만 작고 옅게 부순다. */
export function waterMaterial(L, color, sunDir, calm = false) {
  return new THREE.ShaderMaterial({ uniforms: { t: { value: 0 }, c: { value: new THREE.Color(color) }, f: { value: new THREE.Color(L.sky) }, s: { value: new THREE.Color(L.sunColor ?? '#fff') }, d: { value: sunDir }, r: { value: new THREE.Vector2(...(L.fog ?? [45, 320])) } },
    vertexShader: 'varying vec3 w; void main(){ vec4 p = modelMatrix * vec4(position, 1.); w = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }',
    fragmentShader: `varying vec3 w; uniform float t; uniform vec3 c, f, s, d; uniform vec2 r;
float h(vec2 p){ p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
float n(vec2 p){ vec2 i = floor(p), u = fract(p); u = u * u * (3. - 2. * u); return mix(mix(h(i), h(i + vec2(1, 0)), u.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), u.x), u.y); }
void main(){ vec3 e = cameraPosition - w; float l = length(e); e /= l; vec2 p = w.xz; float fade = 1. - smoothstep(150., 900., l);
 float a = n(p * vec2(.055, .1) + t * .5) * .6 + n(p * vec2(.21, .33) - t * .9) * .4, b = n(p * vec2(.5, 1.1) + t * 1.7);
 vec3 k = c * (.74 + .5 * smoothstep(.42, .62, a) * fade); k = mix(k, f * .85, .5 * pow(1. - max(e.y, 0.), 4.));
 ${calm ? 'float g = n(p * vec2(2.3, 5.1) + t * 2.1) * .6 + n(p * vec2(6.1, 12.) - t * 2.7) * .4; k *= 1. + .3 * fade * (g - .5); k = mix(k, vec3(1., .96, .9), .32 * fade * smoothstep(1., 20., l) * smoothstep(.62, .8, a * .62 + b * .42) * smoothstep(.6, .74, g));' : 'k = mix(k, vec3(1., .96, .9), .8 * fade * smoothstep(.735, .76, a * .62 + b * .42));'} vec3 m = normalize(vec3((a - .5) * .5, 1., (b - .5) * .4)); k += s * .8 * pow(max(dot(reflect(-d, m), e), 0.), 46.);
 gl_FragColor = vec4(mix(k, f, smoothstep(r.x, r.y, l)), 1.);
 #include <colorspace_fragment>
}` });
}

// ── 순간 효과. { id, type, t, at: [x,y,z] 또는 배우 id, dir, size, life, color, shake }
/** 끄면 사라지는 것: 불빛, 고리, 연기, 빛 탄. 물기둥, 돌조각, 구름 구멍, 흔들림은 움직임이라 남는다. */
const GLOW = ['step', 'shock', 'flash', 'puff', 'bolt', 'white'];
export const plainFx = list => list.flatMap(x => !GLOW.includes(x.type) ? [x] : x.shake ? [{ ...x, type: 'quake' }] : []);
export const FX = ['step', 'shock', 'flash', 'splash', 'debris', 'puff', 'bolt', 'white', 'part', 'press', 'split'];
/** 타격 흔들림(hits의 quake)의 길이. 24fps로 네 프레임. 프레임마다 반대로 튀고, 어느 순간에 찍어도 세기가 같다. */
const JOLT = 4 / 24;
const LIFE = { step: .55, shock: .7, flash: .16, splash: 1.5, debris: 2, puff: 1, bolt: .4, white: .4, part: 3, press: 1.2, split: .4 };
const glass = (c, o = {}) => new THREE.MeshBasicMaterial({ color: c, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false, ...o });
const ringGeo = (a, b, n = 72) => new THREE.RingGeometry(a, b, n);
/** 가장자리가 옅어지는 덩어리. 먼지와 빛 탄에 쓴다. */
const puffMaterial = c => new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { c: { value: new THREE.Color(c) }, o: { value: 1 } }, vertexShader: 'varying vec3 n, e; void main(){ vec4 p = modelViewMatrix * vec4(position, 1.); n = normalize(normalMatrix * normal); e = normalize(-p.xyz); gl_Position = projectionMatrix * p; }', fragmentShader: 'varying vec3 n, e; uniform vec3 c; uniform float o; void main(){ float k = abs(dot(normalize(n), normalize(e))); gl_FragColor = vec4(mix(c * .82, c, k), o * k * k); \n#include <colorspace_fragment>\n}' });
/** 물보라. 물방울의 처음 속도를 거꾸로 셈해 그 자리의 짙기를 정하므로 무늬가 함께 솟고 흩어지고 떨어진다. k는 [시간, 짙기]. */
const sprayMaterial = (flat, seed) => new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true, uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), k: { value: new THREE.Vector2() }, z: { value: seed } }, defines: flat ? { FLAT: 1 } : {},
  vertexShader: `varying vec2 q;
#include <fog_pars_vertex>
void main(){ q = vec2(position.x, ${flat ? 'position.z' : 'position.y'}); vec4 mvPosition = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * mvPosition;
#include <fog_vertex>
}`,
  fragmentShader: `varying vec2 q; uniform vec2 k; uniform float z;
#include <common>
#include <fog_pars_fragment>
float h(vec2 p){ p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
float n(vec2 p){ vec2 i = floor(p), u = fract(p); u = u * u * (3. - 2. * u); return mix(mix(h(i), h(i + vec2(1, 0)), u.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), u.x), u.y); }
float f(vec2 p){ return n(p) * .5 + n(p * 2.1 + 7.) * .28 + n(p * 4.3 + 3.) * .22; }
void main(){ float T = k.x, a;
#ifdef FLAT
 float l = length(q), R = .14 + .62 * sqrt(T); a = smoothstep(R, R * .55, l) * smoothstep(.38, .7, f(q * 9. + z)) * .5;
#else
 float w = .09 + .62 * T, v = (q.y + 1.35 * T * T) / (1.9 * T + .04), u = q.x / w; vec2 p = vec2(u, v);
 float c = f(p * vec2(3.2, 2.6) + z), top = 1.12 - .62 * smoothstep(0., 1., abs(u)) + (c - .5) * .9, side = mix(1.15, .3, smoothstep(.1, 1.1, v)) + (n(vec2(v * 5., z)) - .5) * .3;
 float body = smoothstep(top, top - .55, v) * smoothstep(side, side * .25, abs(u)), torn = smoothstep(.3, .72, f(p * vec2(8., 5.) + z * 2.));
 a = body * mix(.3, 1., torn) * mix(.62, .3, smoothstep(.1, .8, T));
 float bead = smoothstep(.8, .9, n(p * vec2(58., 44.) + z)) * smoothstep(top + .22, top - .3, v) * smoothstep(side + .25, side * .5, abs(u)); a = max(a, bead * .5);
 float mist = exp(-pow(q.x / (.16 + .5 * T), 2.) * 2.) * exp(-q.y / (.05 + .12 * T)) * (.45 + .7 * c); a = max(a, mist * .5);
 a *= smoothstep(-.03, .05, q.y) * smoothstep(1.08, .85, abs(q.x)) * smoothstep(1.24, 1.05, q.y);
#endif
 gl_FragColor = vec4(mix(vec3(.72, .79, .82), vec3(.97, .98, .98), clamp(a * 1.7, 0., 1.)), a * k.y);
#include <colorspace_fragment>
#include <fog_fragment>
}` });
export function buildFx(f, list) {
  const all = [], S = f.three;
  for (const x of list ?? []) {
    const g = new THREE.Group(), life = x.life ?? LIFE[x.type], size = x.size ?? 4, r = random((x.seed ?? 0) + x.id.length * 7 + x.id.charCodeAt(x.id.length - 1)), c = x.color ?? '#ffffff', add = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; m.raycast = () => {}; g.add(m); return m; };
    const spot = t => { const p = V(...(typeof x.at === 'string' ? f.target(x.at, x.follow ? t : x.t) : x.at)); return x.ride ? p.add(V(...f.target(x.ride, t))).sub(V(...f.target(x.ride, x.t))) : p; }; let draw = () => {}, dir = V(...(x.dir ?? [0, 1, 0])).normalize(); g.userData.actor = null; g.userData.fx = true; g.visible = false; S.add(g);
    const turn = () => g.quaternion.setFromUnitVectors(V(0, 0, 1), dir);
    if (x.type === 'quake') { all.push({ x, g, life, draw, spot }); continue; } // 그림 없이 흔들기만
    if (x.type === 'step') { // 허공을 딛는 자리: 육각 결정판
      const rs = [[.0, .34, 6], [.5, .56, 6], [.72, 1, 48]].map(([a, b, n], i) => add(ringGeo(Math.max(a, .001), b, n), glass(i ? c : '#ffffff', { opacity: 1 }))); turn();
      draw = u => { rs.forEach((m, i) => { m.scale.setScalar(size * (.35 + .65 * (1 - (1 - u) ** 4)) * (1 + i * u * .9)); m.rotation.z = (i % 2 ? 1 : -1) * u * 1.4; m.material.opacity = (1 - u) ** 1.6 * [.55, .95, .6][i]; }); };
    } else if (x.type === 'shock') { // 퍼지는 충격 고리와 구
      const m1 = add(ringGeo(.94, 1, 96), glass(c)), m2 = add(ringGeo(.7, .985, 96), glass('#ffffff')), shell = add(new THREE.SphereGeometry(1, 40, 24), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { c: { value: new THREE.Color(c) }, o: { value: 1 } }, vertexShader: 'varying vec3 n, e; void main(){ vec4 p = modelViewMatrix * vec4(position, 1.); n = normalize(normalMatrix * normal); e = normalize(-p.xyz); gl_Position = projectionMatrix * p; }', fragmentShader: 'varying vec3 n, e; uniform vec3 c; uniform float o; void main(){ gl_FragColor = vec4(mix(c, vec3(1.), .4), o * pow(1. - abs(dot(n, e)), 2.5)); \n#include <colorspace_fragment>\n}' })); turn();
      draw = u => { const s = size * (1 - (1 - u) ** 3); m1.scale.setScalar(s * 1.25 + .01); m2.scale.setScalar(s * 1.2 + .01); shell.scale.setScalar(s * .72 + .01); m1.material.opacity = (1 - u) ** 1.5 * .95; m2.material.opacity = (1 - u) ** 3 * .22; shell.material.uniforms.o.value = (1 - u) ** 1.4 * .8; };
    } else if (x.type === 'flash') { // 부딪힌 순간의 뾰족한 빛
      const sh = new THREE.Shape(), n = 14; for (let i = 0; i < n * 2; i++) { const a = i / n * Math.PI, d = i % 2 ? .16 : .55 + r() * .75; sh[i ? 'lineTo' : 'moveTo'](Math.cos(a) * d, Math.sin(a) * d); } const m = add(new THREE.ShapeGeometry(sh), glass('#ffffff', { depthTest: false })), o = add(m.geometry, glass(c, { depthTest: false })); m.renderOrder = 21; o.renderOrder = 20;
      draw = u => { g.quaternion.copy(f.cam.quaternion); const s = size * (.5 + .8 * Math.sin(Math.min(1, u * 1.6) * Math.PI / 2)); m.scale.setScalar(s * .74); o.scale.setScalar(s * 1.06); m.material.opacity = 1 - u ** 3; o.material.opacity = (1 - u ** 2) * .85; g.rotateZ(u * .5); };
    } else if (x.type === 'splash' && x.fine) { // 효과를 끈 판의 물기둥: 가장자리가 투명한 물보라 막 세 겹과 수면의 거품. 공도 바늘도 그리지 않는다
      const seed = r() * 90, sheets = [-1, 0, 1].map(i => { const m = add(new THREE.PlaneGeometry(2.2, 1.3).translate(0, .6, i * .07), sprayMaterial(false, seed + i * 13)); m.renderOrder = 2; return m; }), foam = add(new THREE.PlaneGeometry(2.2, 2.2).rotateX(-Math.PI / 2), sprayMaterial(true, seed)); foam.position.y = .06; foam.renderOrder = 1; const n = V();
      draw = (u, s) => {
        const T = s / Math.sqrt(size / 9), out = smooth(T / .07) * (1 - smooth((u - .3) / .7)); n.copy(f.cam.position).sub(g.position); const flat = Math.hypot(n.x, n.z) || 1; g.rotation.set(0, Math.atan2(n.x, n.z), 0);
        for (const m of sheets) { m.rotation.x = -Math.min(.9, Math.max(0, Math.atan2(n.y, flat))); m.scale.setScalar(size); m.material.uniforms.k.value.set(T, out); } foam.scale.setScalar(size); foam.material.uniforms.k.value.set(T, out); };
    } else if (x.type === 'splash') { // 물기둥
      const col = add(new THREE.CylinderGeometry(.05, 1, 1, 14, 6, true).translate(0, .5, 0), new THREE.MeshLambertMaterial({ color: '#e9eef2', emissive: '#6f6470', transparent: true, depthWrite: false, side: THREE.DoubleSide })), drops = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshLambertMaterial({ color: '#f3f1ee', emissive: '#7d6f74' }), 170), M = new THREE.Matrix4(), q = Array.from({ length: 170 }, () => { const a = r() * 6.283, o = r(); return { v: V(Math.cos(a) * (.1 + o * .55), .35 + r() * 1.5 * (1 - o * .45), Math.sin(a) * (.1 + o * .55)), s: .012 + r() ** 3 * .062 }; }); drops.frustumCulled = false; g.add(drops); const foam = add(ringGeo(.55, 1, 40).rotateX(-Math.PI / 2), glass('#fff6ec')); foam.position.y = .1;
      draw = (u, s) => { const T = s / Math.sqrt(size / 9), hh = Math.max(.01, size * (1.9 * T - 1.35 * T * T)); col.scale.set(size * (.13 + .1 * T), hh, size * (.13 + .1 * T)); col.material.opacity = .6 * (1 - smooth((u - .25) / .5)); q.forEach((d, i) => { const y = size * (d.v.y * 1.9 * T - 1.35 * T * T); M.makeScale(...Array(3).fill(y < 0 ? 0 : size * d.s * (1 - u * .5))).setPosition(d.v.x * size * T * .8, y, d.v.z * size * T * .8); drops.setMatrixAt(i, M); }); drops.instanceMatrix.needsUpdate = true; foam.scale.setScalar(size * (.15 + .75 * Math.sqrt(u))); foam.material.opacity = (1 - u) ** 2 * .3; };
    } else if (x.type === 'debris') { // 튀는 바위 조각
      const n = x.count ?? 60, mesh = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshLambertMaterial({ color: x.color ?? '#8a5f66', flatShading: true }), n), M = new THREE.Matrix4(), Qt = new THREE.Quaternion(), q = Array.from({ length: n }, () => ({ o: V(r() - .5, r() - .5, r() - .5).multiplyScalar(size * .8), v: dir.clone().multiplyScalar(.35 + r()).add(V(r() - .5, r() - .35, r() - .5).multiplyScalar(1.3)).multiplyScalar(x.speed ?? 40), s: size * (.03 + r() ** 3 * .22), ax: V(r() - .5, r() - .5, r() - .5).normalize(), w: r() * 9, k: V(.7 + r() * .6, .7 + r() * .6, .7 + r() * .6) })); mesh.frustumCulled = false; mesh.castShadow = true; g.add(mesh);
      draw = (u, s) => { q.forEach((d, i) => { const p = d.o.clone().addScaledVector(d.v, (1 - Math.exp(-1.1 * s)) / 1.1); p.y -= 9 * s * s; Qt.setFromAxisAngle(d.ax, d.w * s); M.compose(p, Qt, d.k.clone().multiplyScalar(d.s * (1 - smooth((u - .8) / .2)))); mesh.setMatrixAt(i, M); }); mesh.instanceMatrix.needsUpdate = true; };
    } else if (x.type === 'puff') { // 먼지, 구름 조각
      const q = Array.from({ length: x.count ?? 20 }, () => ({ m: add(new THREE.IcosahedronGeometry(1, 2), puffMaterial(c)), v: V(r() - .5, r() - .5, r() - .5).normalize().multiplyScalar(.4 + r()).addScaledVector(dir, .7 * r()), s: .22 + r() * .3 }));
      draw = u => { const e = 1 - (1 - u) ** 3; for (const d of q) { d.m.position.copy(d.v).multiplyScalar(size * e); d.m.scale.setScalar(size * d.s * (.35 + e)); d.m.material.uniforms.o.value = (x.opacity ?? .9) * (1 - u) ** 1.2; } };
    } else if (x.type === 'bolt') { // 쏘아 보낸 빛: at(배우)에서 to까지
      const m = add(new THREE.SphereGeometry(1, 20, 14).scale(1, 1, 14).translate(0, 0, -11), puffMaterial(c)), i = add(new THREE.SphereGeometry(.42, 14, 10).scale(1, 1, 18).translate(0, 0, -5), glass('#ffd0b4')); m.material.uniforms.o.value = 1; void i; g.scale.setScalar(size); const a = V(...f.target(x.at, x.t)), b = V(...(typeof x.to === 'string' ? f.target(x.to, x.t + life) : x.to)); g.quaternion.setFromUnitVectors(V(0, 0, 1), b.clone().sub(a).normalize());
      draw = u => { g.position.copy(a).lerp(b, u); }; all.push({ x, g, life, draw, moves: true }); continue;
    } else if (x.type === 'white') { const m = add(new THREE.PlaneGeometry(30, 30), glass(c, { depthTest: false })); m.renderOrder = 9e5; draw = u => { g.position.copy(f.cam.position); g.quaternion.copy(f.cam.quaternion); g.translateZ(-1.5); m.material.opacity = Math.sin(Math.PI * Math.min(1, u)) ** .7 * (x.opacity ?? 1); }; all.push({ x, g, life, draw, moves: true }); continue; }
    all.push({ x, g, life, draw, spot });
  }
  const parts = (list ?? []).filter(x => x.type === 'part');
  const pushMine = t => { PUSH.value.forEach((p, i) => { const x = parts[i]; if (!x || t < x.t) return p.set(0, 0, 0, 0); const at = typeof x.at === 'string' ? f.target(x.at, x.t) : x.at, u = clamp((t - x.t) / (x.life ?? LIFE.part), 0, 1), e = 1 - (1 - u) ** 3; p.set(at[0], at[2], (x.size ?? 100) * e, (x.lift ?? .3) * (x.size ?? 100) * Math.sin(Math.PI * Math.min(1, u * 1.4)) * .5); }); };
  // 누르기와 가르기: 지금 살아 있는 것만 고른다. part의 네 칸은 쓰지 않는다
  const LINGER = 3.6, moves = (list ?? []).filter(x => x.type === 'press' || x.type === 'split'), at3 = (p, t) => typeof p === 'string' ? f.target(p, t) : p, U = Object.fromEntries(['uPress', 'uDepth', 'uFrom', 'uTo', 'uCut'].map(k => [k, zeros()]));
  if (moves.length) S.traverse(o => { const m = o.material; if (m?.uniforms?.uPush === PUSH) { Object.assign(m.uniforms, U); m.defines = { ...m.defines, CLOUD_MOVE: 1 }; m.needsUpdate = true; } });
  const moveMine = t => {
    if (!moves.length) return; const live = (type, more) => moves.filter(x => x.type === type && t >= x.t && t < x.t + (x.life ?? LIFE[type]) + more).sort((a, b) => a.t - b.t).slice(-MOVES), P = live('press', 0), C = live('split', LINGER);
    for (let i = 0; i < MOVES; i++) {
      const p = P[i], c = C[i]; U.uPress.value[i].set(0, 0, 0, 0); U.uCut.value[i].set(0, 0, 0, 0);
      if (p) { const u = (t - p.t) / (p.life ?? LIFE.press), size = p.size ?? 60, depth = p.depth ?? size * .4, e = (1 - (1 - clamp(u / .25, 0, 1)) ** 3) * (1 - smooth((u - .4) / .6)); U.uPress.value[i].set(...at3(p.at, p.t), size); U.uDepth.value[i].set(depth * e, depth * .28 * smooth(u / .3) * (1 - smooth((u - .45) / .55)), 1 + .5 * u, e); }
      if (c) { U.uFrom.value[i].set(...at3(c.at, c.t), t - c.t); U.uTo.value[i].set(...at3(c.to, c.t), c.life ?? LIFE.split); U.uCut.value[i].set(c.size ?? 20, c.lift ?? .3, 0, 0); }
    }
  };
  return {
    draw(t) { pushMine(t); moveMine(t); for (const e of all) { const s = t - e.x.t, on = s >= -1e-6 && s < e.life; e.g.visible = on; if (!on) continue; if (!e.moves) e.g.position.copy(e.spot(t)); e.draw(clamp(s / e.life, 0, 1), s); } },
    /** 가까운 충격이 카메라를 흔든다. */
    shake(t, eye) { const o = [0, 0, 0]; for (const { x } of all) { if (!x.shake) continue; const s = t - x.t; if (s < 0 || s > (x.snap ? JOLT : .7)) continue; const p = typeof x.at === 'string' ? f.target(x.at, x.t) : x.at, d = Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]), k = x.shake * (x.snap ? (1 - s / JOLT) ** 1.6 : Math.exp(-s * 6.5)) / (1 + d / 60); if (x.snap) { const a = s * 24 * Math.PI + .6; o[0] += k * Math.cos(a) * 1.8; o[1] += k * Math.sin(a) * 1.8; o[2] += k * Math.cos(a); continue; } o[0] += k * Math.sin(s * 83); o[1] += k * Math.sin(s * 97 + 1); o[2] += k * Math.sin(s * 71 + 2) * 1.6; } return o; },
  };
}
/** 스쳐 가는 바람 줄. 세상에 붙어 있어 카메라가 빨라질수록 길어진다. */
export function buildRush(f) {
  const N = 90, g = new THREE.BufferGeometry(), p = new Float32Array(N * 12), col = new Float32Array(N * 16), idx = [], r = random(5), q = Array.from({ length: N }, () => [r(), r(), r()]); for (let i = 0; i < N; i++) idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 1, i * 4 + 3, i * 4 + 2);
  g.setIndex(idx); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 4)); const m = new THREE.Mesh(g, glass('#ffffff', { vertexColors: true })); m.frustumCulled = false; m.raycast = () => {}; m.userData.fx = true; m.renderOrder = 4; f.three.add(m); const B = 44;
  return (amount, eye, vel) => { const v = V(...vel), n = v.length(); m.visible = amount > .01 && n > 15; if (!m.visible) return; const d = v.clone().divideScalar(n), l = Math.min(9, n * .035); q.forEach((a, i) => { const c = V(...a.map((x, k) => { let y = x - eye[k] / B; y -= Math.floor(y); return (y - .5) * B; })), o = V().crossVectors(d, c).normalize().multiplyScalar(.012 + c.length() * .0009), near = smooth((V().crossVectors(d, c).length() - 2.2) / 3), al = amount * .55 * near * (1 - smooth((c.length() - B * .32) / (B * .18))); [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([s, e], j) => { const w = c.clone().addScaledVector(o, s).addScaledVector(d, e * l / 2); p.set([w.x + eye[0], w.y + eye[1], w.z + eye[2]], (i * 4 + j) * 3); col.set([1, .97, .92, e > 0 ? al : 0], (i * 4 + j) * 4); }); }); g.attributes.position.needsUpdate = g.attributes.color.needsUpdate = true; };
}
void rad;
