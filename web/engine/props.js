// 보관함 자산(JSON)을 3D 물체로 만든다. 새 소품은 코드 없이 library/assets 의 parts 만 적으면 된다.
import { THREE, rad } from './math.js';
import { clouds, rock, rockMaterial, ruin } from './sky.js';

const cache = new Map();
export function material(color, basic = false, opacity = 1) {
  const k = `${color}${basic}${opacity}`, o = opacity < 1 ? { color, opacity, transparent: true, depthWrite: false } : { color };
  if (!cache.has(k)) cache.set(k, basic ? new THREE.MeshBasicMaterial(o) : new THREE.MeshLambertMaterial(o));
  return cache.get(k);
}
export function mesh(geo, mat) { const m = new THREE.Mesh(geo, mat); m.castShadow = m.receiveShadow = true; return m; }

function wedge([w, h, d]) { // +X 쪽이 높은 경사면
  const s = new THREE.Shape([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2]].map(p => new THREE.Vector2(...p)));
  return new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false }).translate(0, 0, -d / 2);
}
function extrude(p) {
  const w = p.size[2], b = Math.min(p.bevel ?? 0, w / 4);
  return new THREE.ExtrudeGeometry(new THREE.Shape(p.points.map(q => new THREE.Vector2(...q))), { depth: w - 2 * b, bevelEnabled: b > 0, bevelSize: b, bevelThickness: b, bevelOffset: -b, bevelSegments: 2 }).translate(0, 0, -w / 2 + b);
}
export function geometry(p) {
  const [w, h, d] = p.size ?? [1, 1, 1];
  switch (p.shape ?? 'box') {
    case 'box': return new THREE.BoxGeometry(w, h, d);
    case 'sphere': return new THREE.SphereGeometry(.5, 24, 16).scale(w, h, d);
    case 'cylinder': return new THREE.CylinderGeometry(.5, .5, 1, 24).scale(w, h, d);
    case 'cone': return new THREE.CylinderGeometry(0, .5, 1, 24).scale(w, h, d);
    case 'wedge': return wedge([w, h, d]);
    case 'extrude': return extrude(p);
    case 'rock': return rock(p);
    case 'ruin': return ruin(p);
    default: throw new Error(`모르는 도형: ${p.shape}`);
  }
}

/** parts 배열 → Group. tint는 color가 없는 부분의 색. */
export function buildParts(parts, tint = '#9a9a9a') {
  const g = new THREE.Group(), spins = [];
  for (const p of parts) {
    let o;
    if (p.shape === 'light') { o = new THREE.PointLight(p.color ?? '#ffe2b0', p.intensity ?? 20, p.distance ?? 12, 1.6); }
    else if (p.shape === 'cloud') o = clouds({ ...p, color: p.color ?? tint });
    else { o = mesh(geometry(p), p.shape === 'rock' ? rockMaterial(p.color ?? tint) : material(p.color ?? tint, p.glow, p.opacity)); if (p.glow || p.opacity < 1) o.castShadow = false; } // 불, 연기, 유리는 진한 그림자를 만들지 않는다
    o.position.set(...(p.pos ?? [0, 0, 0]));
    if (p.rot) o.rotation.set(...p.rot.map(rad));
    if (p.spin) spins.push([o, p.spin.map(rad), o.rotation.clone()]);
    g.add(o);
  }
  return { group: g, spin: t => { for (const [o, s, r] of spins) o.rotation.set(r.x + s[0] * t, r.y + s[1] * t, r.z + s[2] * t); } };
}

/** 바퀴가 있으면 달린 거리만큼 굴리고 앞바퀴를 꺾는다. */
export function buildWheels(group, wheels = []) {
  const list = wheels.map(w => {
    const steer = new THREE.Group(), roll = new THREE.Group(), r = w.r ?? .35, wide = w.w ?? .24, side = Math.sign(w.pos[2]) || 1;
    steer.position.set(...w.pos);
    const tyre = mesh(new THREE.CylinderGeometry(r, r, wide, 32), material('#262626')); tyre.rotation.x = Math.PI / 2; roll.add(tyre);
    const rim = mesh(new THREE.CylinderGeometry(r * .62, r * .62, .02, 24), material('#8d8d8d')); rim.rotation.x = Math.PI / 2; rim.position.z = side * wide / 2; roll.add(rim);
    for (let k = 0; k < 5; k++) { const s = mesh(new THREE.BoxGeometry(r * .16, r * 1.16, .03), material('#efefef')); s.position.z = side * (wide / 2 + .005); s.rotation.z = k * Math.PI / 5; roll.add(s); }
    steer.add(roll); group.add(steer); return { steer, roll, r, turns: w.steer };
  });
  return (distance, angle) => { for (const w of list) { w.roll.rotation.z = -distance / w.r; if (w.turns) w.steer.rotation.y = -angle; } };
}
