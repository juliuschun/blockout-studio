// 오른쪽 탭이 함께 쓰는 부품.
import { tr } from './lang.js';
import { flushCamera, guard, h, save } from './app.js';

export const POWER = { weak: tr('약하게'), medium: tr('보통'), strong: tr('세게') };
export const group = (title, ...k) => h('div', { class: 'group' }, title && h('h3', {}, title), ...k), row = (...k) => h('div', { class: 'row' }, ...k), btn = (t, f, o = {}) => h('button', { onclick: guard(f), ...o }, t);
export const sel = (opts, value, f, label) => h('select', { onchange: guard(e => f(e.target.value)), 'aria-label': label }, ...Object.entries(opts).map(([v, t]) => h('option', { value: v, selected: v === String(value) }, t)));
export const two = (label, x) => h('label', { class: 'f two' }, h('span', {}, label), x);
export function slider(label, value, min, max, stepBy, set, show = v => +v.toFixed(2)) {
  const r = h('input', { type: 'range', min, max, step: stepBy, 'aria-label': label }), n = h('input', { type: 'number', step: stepBy, value: show(value), 'aria-label': tr`${label} 숫자` }); r.value = value;
  r.oninput = () => { n.value = show(+r.value); set(+r.value); }; r.onchange = () => flushCamera(); n.onchange = () => { if (n.value !== '' && Number.isFinite(+n.value)) { r.value = n.value; set(+n.value); flushCamera(); } }; return h('div', { class: 'f' }, h('span', {}, label), r, n);
}
export const num = (v, f, label, st = .1) => h('input', { type: 'number', step: st, value: +(+v).toFixed(2), 'aria-label': label, style: 'width:70px;flex:1', onchange: guard(e => Number.isFinite(+e.target.value) && f(+e.target.value)) });
export const fresh = (base, list) => { base = base.replace(/[^a-z0-9-]/g, '') || 'x'; if (!list.includes(base)) return base; let i = 2; while (list.includes(`${base}-${i}`)) i++; return `${base}-${i}`; };
/** 접어 두는 자세한 값. 열어 둔 것은 다시 그려도 열려 있다. */
const opened = new Set();
export const fold = (key, title, ...k) => h('details', { class: 'fold', open: opened.has(key), ontoggle: e => { opened[e.target.open ? 'add' : 'delete'](key); } }, h('summary', {}, title), h('div', { class: 'inner' }, ...k));
/** 그림을 보고 고르는 단추. */
export const choice = (image, label, f, o = {}) => h('button', { class: 'choice', onclick: guard(f), ...o }, image, h('span', {}, label));
export const choices = (cols, ...k) => h('div', { class: 'choices', style: `--n:${cols}` }, ...k);
