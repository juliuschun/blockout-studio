// 모든 움직임의 바탕. 단위는 미터·초·도. +X 앞, Y 위, +Z 옆.
import * as THREE from '../vendor/three.module.js';
export { THREE };
export const { clamp, degToRad: rad, radToDeg: deg } = THREE.MathUtils;
export const smooth = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
export const lerp = (a, b, u) => a + (b - a) * u;
export const mix = (a, b, u) => a.map((v, i) => lerp(v, b[i], u));
export const add = (a, b) => a.map((v, i) => v + b[i]);
export const sub = (a, b) => a.map((v, i) => v - b[i]);
export const len = a => Math.hypot(...a);

/** 시간순 값들을 부드럽게 잇는다. 양 끝은 멈춘 상태, 가운데 키는 지나치지 않고 통과한다(같은 값이 이어지면 멈춘다). */
export function curve(times, values, ease = 'smooth') {
  const n = times.length;
  if (n === 1) return () => values[0];
  const h = [], d = [], m = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) { h[i] = Math.max(1e-6, times[i + 1] - times[i]); d[i] = (values[i + 1] - values[i]) / h[i]; }
  for (let i = 1; i < n - 1; i++) if (d[i - 1] * d[i] > 0) { const a = 2 * h[i] + h[i - 1], b = h[i] + 2 * h[i - 1]; m[i] = (a + b) / (a / d[i - 1] + b / d[i]); }
  return t => {
    if (t <= times[0]) return values[0];
    if (t >= times[n - 1]) return values[n - 1];
    let i = 0; while (times[i + 1] <= t) i++;
    const u = (t - times[i]) / h[i];
    if (ease === 'linear') return lerp(values[i], values[i + 1], u);
    const u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * values[i] + (u3 - 2 * u2 + u) * h[i] * m[i] + (3 * u2 - 2 * u3) * values[i + 1] + (u3 - u2) * h[i] * m[i + 1];
  };
}
export const curve3 = (times, vs, ease) => { const c = [0, 1, 2].map(k => curve(times, vs.map(v => v[k]), ease)); return t => c.map(f => f(t)); };

/** 문자열의 짧은 지문. 물리 계산을 다시 할지 정할 때 쓴다. */
export function hash(text) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
/** [[초, 값, …], …]에서 시각 t의 값들. 키 사이는 곧게 잇고, 처음 앞과 마지막 뒤는 그대로 둔다. */
export function along(keys, t) { const i = keys.findIndex(k => k[0] > t); if (i <= 0) return (i ? keys.at(-1) : keys[0]).slice(1); const a = keys[i - 1], b = keys[i], u = (t - a[0]) / (b[0] - a[0]); return a.slice(1).map((v, n) => v + (b[n + 1] - v) * u); }
