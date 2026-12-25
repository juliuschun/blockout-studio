// node tests/commands.mjs   말 알아듣기 시험
import assert from 'node:assert';
import { parse } from '../web/commands.js';
const cam = () => ({ target: 'red', keys: [{ at: 0, distance: 8, azimuth: 0, elevation: 6.5, lens: 28 }] }), run = t => { const r = parse(t, { aspect: 16 / 9 }); if (r?.do !== 'camera') return r?.do ?? null; const c = cam(); r.camera(c); return c; };
const k = t => run(t).keys?.[0] ?? assert.fail(t);
assert.equal(k('좀 더 위에서 보게 해줘').elevation, 16.5); assert.equal(k('카메라를 20도 위로 올려줘').elevation, 26.5); assert.equal(k('조금 더 낮게').elevation, -3.5); assert.equal(k('훨씬 더 가까이 가줘').distance, 4.5);
assert.equal(k('35mm로 바꿔줘').lens, 35); assert.equal(k('렌즈 50미리').lens, 50); assert.equal(k('왼쪽으로 돌아줘').azimuth, -20); assert.equal(k('반대편에서 보여줘').azimuth, 180); assert.equal(k('로우앵글로 찍어줘').elevation, -14);
assert.equal(run('천천히 밀고 들어가줘').keys.length, 2); assert.equal(run('크레인 업으로 해줘').keys.length, 2); assert.equal(run('한 바퀴 돌아줘').keys[1].azimuth, 360);
for (const [t, d] of [['되돌려줘', 'undo'], ['다음 컷', 'next'], ['3번 컷 보여줘', 'goto'], ['이 컷 확정', 'lock'], ['여긴 긴장감이 약해, 나중에 보자', 'note'], ['멈춰', 'pause']]) assert.equal(run(t), d, t);
// 하나라도 모르는 말이 있으면 AI에게
for (const t of ['빨간 애가 여기서 한 박자 멈췄다 돌아봐', '블루를 더 가까이 붙여줘', '차가 왼쪽에서 들어오게 해줘', '소파가 위로 날아가게', '레드 어깨너머로 찍어줘', '']) assert.equal(run(t), null, t);
// 영어
assert.equal(k('A bit higher, please').elevation, 11.5); assert.equal(k('30 degrees to the left').azimuth, -30); assert.equal(k('much closer, 35mm').lens, 35); assert.equal(k('from the other side').azimuth, 180); assert.equal(run('push in slowly').keys.length, 2);
for (const [t, d] of [['Undo that', 'undo'], ['next shot', 'next'], ['Go to shot 3', 'goto'], ['lock this shot', 'lock'], ['note: fix the car', 'note'], ['stop', 'pause']]) assert.equal(run(t), d, t);
for (const t of ['make red hesitate more', 'move back 2 meters', 'put blue closer', 'the car comes in from the left']) assert.equal(run(t), null, t);
console.log('말 알아듣기 통과');
