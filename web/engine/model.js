// 바깥에서 만든 3D 모델(GLB). 자산의 model: { file, scale, yaw, offset }. 자산은 server/model.py가 만든다.
import { tr } from '../lang.js';
import { THREE, rad } from './math.js';

const kept = new Map(), soft = new Map();
/** 이 장면의 빛에 맞는 재질로 바꾼다. 색, 그림, 투명도는 그대로 둔다. */
function matte(m) {
  if (!soft.has(m)) soft.set(m, new THREE.MeshLambertMaterial({ color: m.color ?? '#ccc', map: m.map ?? null, transparent: m.transparent, opacity: m.opacity, alphaTest: m.alphaTest, side: m.side, vertexColors: m.vertexColors, emissive: m.emissive ?? 0, emissiveMap: m.emissiveMap ?? null, emissiveIntensity: m.emissiveIntensity ?? 1 }));
  return soft.get(m);
}
async function fetchModel(file) {
  const { GLTFLoader } = await import('../vendor/GLTFLoader.js'), r = await fetch(`/models/${file}`); if (!r.ok) throw new Error(tr('모델 파일이 없습니다'));
  const g = await new GLTFLoader().parseAsync(await r.arrayBuffer(), ''); g.scene.traverse(o => { if (o.isMesh) { o.material = Array.isArray(o.material) ? o.material.map(matte) : matte(o.material); o.castShadow = o.receiveShadow = true; } }); return g.scene;
}
/** 장면에 나오는 모델을 미리 읽는다. 읽지 못한 것은 같은 크기의 상자로 보인다. */
export const loadModels = defs => Promise.all([...new Set(defs.map(d => d?.model?.file).filter(Boolean))].map(f => { if (!kept.has(f)) { const job = fetchModel(f).then(scene => { kept.set(f, { scene }); }, e => { console.warn(tr`모델 ${f}: ${e.message}`); kept.delete(f); }); kept.set(f, { job }); } return kept.get(f).job; }));
export function buildModel(def) {
  const m = def.model, src = m && kept.get(m.file)?.scene; if (!src) return null;
  const turned = new THREE.Group(), placed = new THREE.Group(), copy = src.clone(true); placed.position.set(...m.offset); placed.scale.setScalar(m.scale); placed.add(copy); turned.add(placed); turned.rotation.y = -rad(m.yaw ?? 0); turned.userData.shared = true;
  const group = new THREE.Group(); group.add(turned); return { group, spin: () => {} };
}
