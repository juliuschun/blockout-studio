// node tests/lang.mjs   영어가 빠진 말 찾기
import assert from 'node:assert';
import fs from 'node:fs';
globalThis.document = { documentElement: { dataset: { lang: 'en' } } };
const { relay, tr, called } = await import('../web/lang.js'), { EN } = await import('../web/en.js');
const root = new URL('../web/', import.meta.url), files = [...fs.readdirSync(root).filter(f => f.endsWith('.js') && !/^(en|lang)\.js$/.test(f)), 'engine/check.js', 'engine/motion.js', 'engine/model.js'], lost = [];
/** tr` 다음부터 끝 `까지 읽어 {0} 모양의 글로. */
function template(s, i) {
  let key = '', n = 0;
  for (; s[i] !== '`'; i++) {
    if (s[i] === '\\') { key += s[i + 1] === 'n' ? '\n' : s[i + 1]; i++; continue; } if (s[i] !== '$' || s[i + 1] !== '{') { key += s[i]; continue; }
    key += `{${n++}}`; i += 2; for (let deep = 1; ; i++) { if (s[i] === '`') { i = template(s, i + 1)[1]; continue; } if (s[i] === '{') deep++; else if (s[i] === '}' && !--deep) break; }
  }
  return [key, i];
}
for (const f of files) {
  const s = fs.readFileSync(new URL(f, root), 'utf8');
  for (const m of s.matchAll(/\btr\('((?:[^'\\]|\\.)*)'\)/g)) { const k = m[1].replace(/\\n/g, '\n').replace(/\\(.)/g, '$1'); if (!(k in EN)) lost.push(`${f}: ${k}`); }
  for (const m of s.matchAll(/\btr`/g)) { const [k] = template(s, m.index + 3); if (!(k in EN)) lost.push(`${f}: ${k}`); }
}
const html = fs.readFileSync(new URL('index.html', root), 'utf8').replace(/<meta name="claude[^>]*>/, '');
for (const m of html.matchAll(/>([^<>]*[가-힣][^<>]*)<|(?:title|aria-label|placeholder|data-name)="([^"]*[가-힣][^"]*)"/g)) { const k = (m[1] ?? m[2]).trim(); if (!(k in EN) && k !== '한국어') lost.push(`index.html: ${k}`); }
assert.deepEqual(lost, []);
for (const [k, v] of Object.entries(EN)) assert.deepEqual((v.match(/\{\d\}/g) ?? []).sort(), (k.match(/\{\d\}/g) ?? []).sort(), k);
assert.equal(tr`씬 ${1}개`, '1 scene'); assert.equal(tr`씬 ${12}개`, '12 scenes'); assert.equal(called('레드'), 'Red'); assert.equal(called('내 인물'), '내 인물');
assert.equal(relay('씬 "s9"이(가) 없습니다'), 'there is no scene "s9"'); assert.equal(relay('scene/a/shots/b: 색은 #rrggbb 형식입니다\nscene/a: 숫자가 필요합니다'), 'scene/a/shots/b: colors use the form #rrggbb\nscene/a: a number is needed');
assert.equal(relay('서버 오류: 없는 작품입니다'), 'Server error: There is no such film'); assert.equal(relay('x: 1~3 사이여야 합니다 (지금 9)'), 'x: must be between 1 and 3 (now 9)'); assert.equal(relay('객체여야 합니다. 기본값은 {}'), 'must be an object. The default is {}');
console.log('영어 통과');
