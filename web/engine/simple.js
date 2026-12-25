// 단순한 인물. 블로킹에 필요한 것(크기, 자세, 방향, 누구인지)만 남긴 한 가지 색의 매끈한 몸이다.
// 손가락, 얼굴, 머리카락, 옷, 신발은 없다. 영상 모델이 그것을 그림으로 여겨 그대로 따라 그리기 때문이다. 작품의 figures가 "detailed"이면 쓰지 않는다.
import { THREE } from './math.js';
import { material, mesh } from './props.js';

/** 너무 어두운 색은 몸의 굴곡이 보이지 않아 조금 밝힌다. */
export function plain(color) {
  const c = new THREE.Color(color), l = c.getHSL({}).l; if (l < .34) c.lerp(new THREE.Color('#aab0ba'), (.34 - l) * 1.15);
  return material('#' + c.getHexString());
}
/** 관절에서 관절까지 이어지는 마디. y=0이 뿌리(r0), y=l이 끝(r1). 살은 bulge만큼 위쪽이 두껍다. */
export function segment(r0, r1, l, mat, bulge = 0) {
  const p = [], n = 7;
  for (let i = 0; i <= n; i++) { const a = Math.PI / 2 * i / n; p.push([r0 * Math.sin(a), -r0 * Math.cos(a)]); }
  for (let i = 1; i < 8; i++) { const u = i / 8; p.push([r0 + (r1 - r0) * u + bulge * Math.sin(Math.PI * Math.pow(u, .7)), l * u]); }
  for (let i = 0; i <= n; i++) { const a = Math.PI / 2 * i / n; p.push([r1 * Math.cos(a), l + r1 * Math.sin(a)]); }
  return mesh(new THREE.LatheGeometry(p.map(([x, y]) => new THREE.Vector2(Math.max(1e-4, x), y)), 20), mat);
}
const lathe = (pts, mat, wide) => { const s = new THREE.SplineCurve(pts.map(p => new THREE.Vector2(...p))).getPoints(28).map(p => new THREE.Vector2(Math.max(1e-4, p.x), p.y)), m = mesh(new THREE.LatheGeometry(s, 32), mat); m.scale.z = wide; return m; };
/** 몸통. 허리가 살짝 들어가고 어깨가 넓어 앞뒤와 비틀림이 보인다. l은 엉덩이에서 어깨까지, r은 가슴 두께의 반. */
export const trunk = (l, r, mat) => lathe([[0, -.2 * l], [r * .62, -.14 * l], [r * .86, .02 * l], [r * .82, .24 * l], [r * .88, .48 * l], [r, .72 * l], [r * .93, .88 * l], [r * .6, 1 * l], [0, 1.05 * l]], mat, 1.45);
export const hips = (r, h, mat) => lathe([[0, -h * .6], [r * .7, -h * .46], [r * .98, -h * .08], [r * .9, h * .35], [0, h * .6]], mat, 1.32);
/** 머리. 앞이 조금 나온 달걀꼴이라 얼굴이 없어도 보는 방향이 읽힌다. */
export function skull(r, mat) {
  const g = new THREE.SphereGeometry(r, 28, 20), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), front = Math.max(0, x / r), low = Math.max(0, -y / r); p.setXYZ(i, x * (1 + .1 * front), y * 1.2 - .1 * r * front, p.getZ(i) * (.9 - .22 * low)); }
  g.computeVertexNormals(); return mesh(g, mat);
}
/** 발. 앞으로 짧게 뻗은 둥근 쐐기. 원점은 발목, 바닥은 -ank. */
export function foot(l, ank, wide, mat) {
  const g = new THREE.SphereGeometry(.5, 20, 14), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), u = x + .5; p.setXYZ(i, x * l + l * .24, Math.max(-ank, -ank + (y + .32) * ank * (2.1 - 1.15 * u)), p.getZ(i) * wide * (.82 + .3 * u)); }
  g.computeVertexNormals(); return mesh(g, mat);
}
