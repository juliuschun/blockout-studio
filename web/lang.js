// 화면의 말. 코드에는 한국어로 적고, 영어는 en.js에서 찾는다. 없는 말은 한국어 그대로 나온다.
// 작품 이름, 노트, 대본처럼 사용자가 쓴 글에는 tr을 쓰지 않는다.
import { EN, MESSAGES, NAMES } from './en.js';

const page = globalThis.document?.documentElement, stored = () => { try { return localStorage.getItem('lang'); } catch { return null; } };
/** 'ko' 또는 'en'. 서버가 알려 준 값, 체험 페이지에서 고른 값, 브라우저 언어 순서로 정한다. */
export const LANG = (page ? page.dataset.lang || stored() || (/^ko/i.test(navigator.language) ? 'ko' : 'en') : 'ko');
const fill = (s, v) => s.replace(/(^|[^\w.{])?\{(\d+)\}( (?:main )?(?:shot|scene|note|line|file|thing|item|day|year)s\b)?/g, (_, a = '', i, noun = '') => a + (v[i] ?? '') + (String(v[i]) === '1' ? noun.replace(/s$/, '') : noun));
/** tr('글') 또는 tr`글 ${값}`. */
export function tr(s, ...v) {
  if (Array.isArray(s)) { const key = s.map((x, i) => x + (i < s.length - 1 ? `{${i}}` : '')).join(''); return LANG === 'en' && key in EN ? fill(EN[key], v) : s.map((x, i) => x + (i < v.length ? v[i] : '')).join(''); }
  return LANG === 'en' ? EN[s] ?? s : s;
}
/** 처음부터 보관함에 들어 있는 인물, 소품, 세트, 동작의 이름. */
export const called = s => LANG === 'en' ? NAMES[s] ?? s : s;

let rules;
const one = s => {
  if (s in MESSAGES) return MESSAGES[s]; const path = s.match(/^[\w/#.+-]+: /)?.[0]; if (path) return path + one(s.slice(path.length)); // 어디가 잘못됐는지
  rules ??= Object.entries(MESSAGES).filter(([k]) => k.includes('{0}')).sort((a, b) => b[0].length - a[0].length).map(([k, to]) => [new RegExp(`^${k.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{(?!\d\})|(?<!\{\d)\}/g, '\\$&').replace(/\{\d\}/g, '([^]*?)')}$`), to]);
  for (const [re, to] of rules) { const m = s.match(re); if (m) return fill(to, m.slice(1).map(one)); }
  return s;
};
/** 서버가 한국어로 보낸 알림과 오류. */
export const relay = s => LANG === 'en' && typeof s === 'string' && /[가-힣]/.test(s) ? s in MESSAGES ? MESSAGES[s] : s.split('\n').map(one).join('\n') : s;

/** index.html에 적힌 글을 바꾼다. */
export function dress() {
  if (!page || LANG !== 'en') return; page.lang = 'en'; page.style.setProperty('--locked', `"${tr('확정')}"`); document.title = tr(document.title);
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let n = w.currentNode; n; n = w.nextNode()) if (n.nodeType === 3) { const s = n.data.trim(); if (s in EN) n.data = n.data.replace(s, EN[s]); } else for (const a of ['title', 'aria-label', 'placeholder', 'data-name']) { const v = n.getAttribute(a); if (v in EN) n.setAttribute(a, EN[v]); }
}
