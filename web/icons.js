// 선 아이콘. 24×24 칸에 같은 굵기로 그린다. 새 아이콘은 여기에 한 줄 더한다. 채운 모양은 앞에 *를 붙인다.
const C = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
const PATH = {
  undo: 'M9 14 4 9l5-5M4 9h10a5.5 5.5 0 0 1 0 11h-3', redo: 'm15 14 5-5-5-5M20 9H10a5.5 5.5 0 0 0 0 11h3', side: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM9 4v16',
  flow: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z', cut: `${C(6, 6, 2.6)}${C(6, 18, 2.6)}M20 4 8 16M14.5 14.5 20 20M8 8l4 4`, help: `${C(12, 12, 9)}M9.3 9.2a2.8 2.8 0 0 1 5.4.9c0 1.9-2.7 2.3-2.7 4M12 17.2v.1`,
  plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', x: 'M6 6l12 12M18 6 6 18', left: 'M19 12H5M11 6l-6 6 6 6', right: 'M5 12h14M13 6l6 6-6 6', up: 'M12 19V5M6 11l6-6 6 6', down: 'M12 5v14M6 13l6 6 6-6',
  play: '*M7.5 5.2v13.6a.6.6 0 0 0 .9.5l10.7-6.8a.6.6 0 0 0 0-1L8.4 4.7a.6.6 0 0 0-.9.5z', pause: '*M7 5h3.4v14H7zM13.6 5H17v14h-3.4z', prev: '*M18 6v12L9 12zM6 6h2v12H6z', next: '*M6 6v12l9-6zM16 6h2v12h-2z',
  mic: 'M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21', note: 'M5 4h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-8l-5 4v-4H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z', spark: 'M12 4l1.9 6.1L20 12l-6.1 1.9L12 20l-1.9-6.1L4 12l6.1-1.9z',
  export: 'M12 15V4M7.5 8.5 12 4l4.500 4.500M5 14v5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5', map: 'M9 4 3.500 6.500V20L9 17.500l6 2.500 5.500-2.500V4L15 6.500zM9 4v13.500M15 6.500V20', camera: 'M5 7h8a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2zM15 11l6-3v8l-6-3', cube: 'M12 3l8 4.500v9L12 21l-8-4.500v-9zM4 7.500l8 4.500 8-4.500M12 12v9',
  trash: 'M4 7h16M9.500 7V4h5v3M6.500 7l.8 13h9.400l.8-13', copy: 'M10 8h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3', split: 'M12 4v16M8 8.500 4.500 12 8 15.500M16 8.500l3.500 3.500-3.500 3.500', warn: 'M12 4 2.500 20h19zM12 10v4.500M12 17.200v.1',
  clock: `${C(12, 12, 9)}M12 7v5l3.500 2`, globe: `${C(12, 12, 9)}M3 12h18M12 3c-5 5-5 13 0 18M12 3c5 5 5 13 0 18`, check: 'M5 12.5l4.5 4.5L19 7.5', person: `${C(12, 7.5, 3.5)}M5 20c.6-4 3.300-6 7-6s6.400 2 7 6`, folder: 'M4 19h16a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1h-8L9.500 4.500H4a1 1 0 0 0-1 1V18a1 1 0 0 0 1 1z', film: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM8.5 4v16M15.500 4v16M4 9h4.500M4 15h4.500M15.500 9H20M15.500 15H20', sound: 'M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM15.500 9.200a4 4 0 0 1 0 5.600M18 6.500a8 8 0 0 1 0 11', mute: 'M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM16 9.500l5 5M21 9.500l-5 5',
  keys: 'M2 12h3M11 12h2M19 12h3M8 9l3 3-3 3-3-3zM16 9l3 3-3 3-3-3z', aim: `${C(12, 12, 6)}M12 2.500v5M12 16.500v5M2.500 12h5M16.500 12h5`, tilt: 'M3 16.500 18.500 5l2.500 3.500L5.500 20z', pan: 'M3 12c5-5 13-5 18 0M17.500 7.500 21 12l-5.500.8M12 15v5', follow: 'M4 6l6 6-6 6M12 6l6 6-6 6',
  still: `M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4${C(12, 12, 2)}`, in: 'M4 4l6 6M10 5v5H5M20 20l-6-6M14 19v-5h5M20 4l-6 6M14 5v5h5M4 20l6-6M5 14h5v5', out: 'M10 10 4 4M4 9V4h5M14 14l6 6M20 15v5h-5M14 10l6-6M15 4h5v5M10 14l-6 6M9 20H4v-5',
  orbitL: 'M20 16c0-5-3.500-8.500-8-8.500-3.700 0-6.500 2-7.500 5M3.500 7.700l1 4.900 4.700-1.400', orbitR: 'M4 16c0-5 3.500-8.500 8-8.500 3.700 0 6.500 2 7.500 5M20.500 7.700l-1 4.900-4.700-1.400', rise: 'M5 20h14M12 16V4M7 9l5-5 5 5', fall: 'M5 4h14M12 8v12M7 15l5 5 5-5', around: 'M20 12a8 8 0 1 1-2.300-5.700M20 3.500V8h-4.500', zoom: `${C(11, 11, 6.500)}M16 16l4.500 4.500M11 8.500v5M8.500 11h5`, vertigo: 'M3 12h6M6.500 9l3 3-3 3M21 12h-6M17.500 9l-3 3 3 3M12 4v16',
};
const NS = 'http://www.w3.org/2000/svg';
export function icon(name, size = 16) {
  const s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path'), d = PATH[name], solid = d[0] === '*'; for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true', class: `ico ${solid ? 'solid' : ''}` })) s.setAttribute(k, v);
  p.setAttribute('d', solid ? d.slice(1) : d); s.append(p); return s;
}
/** index.html의 <i data-i="이름"> 자리를 채운다. */
export const fillIcons = () => { for (const e of document.querySelectorAll('i[data-i]')) e.replaceWith(icon(e.dataset.i, +e.dataset.s || 16)); };
