import assert from 'node:assert/strict';
import { clipped, framesFor, invalidLinks, inWindow, selectPictures } from '../web/reference-plan.js';

const frames = [12.73, 7.73, 1.23].map(t => ({ scene: 's02', t, file: String(t) }));
const range = { from: 0, to: 8 };
const images = framesFor(frames, 's02', range);
assert.deepEqual(images.map(x => x.at), [1.23, 7.73]);
assert.deepEqual(framesFor(frames, 's02', { from: 7.73, to: 12.73 }).map(x => x.at), [0]);
assert.equal(framesFor(frames, 's03', range).length, 0);
assert.equal(framesFor(frames, 's02', range, 1)[0].file, '1.23');
assert.equal(frames[0].t, 12.73);
assert.deepEqual(framesFor(undefined, 's02', range), []);

const shot = { start: 0, end: 13.666, action: 'Full shot' };
assert.deepEqual(clipped(shot, range), { start: 0, end: 8, action: 'Full shot' });
assert.equal(clipped(shot, range, (a, b) => a === 0 && b === 8).action, '');
assert.equal(clipped(shot, { from: 0, to: 15 }, () => true).action, shot.action);

const timed = [{ scene: 's02', subject: 'driver', window: [6.9, 9.8] }];
const appears = (start, end, show) => inWindow(timed, 's02', 'driver', { start, end }, show);
assert.equal(appears(0, 6.9), false);
assert.equal(appears(0, 8), true);
assert.equal(appears(9.8, 13), false);
assert.equal(appears(0, 13, [[0, 2], [10, 12]]), false);
assert.equal(appears(0, 13, [[0, 2], [9, 12]]), true);
assert.equal(inWindow(timed, 's01', 'driver', shot), undefined);
assert.equal(inWindow(timed, 's02', 'passenger', shot), undefined);

const list = [['face', 'outfit', 'back'], ['passenger'], ['street']].map(keys => ({
  pics: keys.map(key => ({ key }))
}));
const keys = (refs, room) => selectPictures(list, refs, room).map(p => p.key);
assert.deepEqual(keys(undefined, 3), ['face', 'passenger', 'street']);
assert.deepEqual(keys(undefined, 4), ['face', 'outfit', 'passenger', 'street']);
assert.deepEqual(keys(['street', 'unknown', 'back'], 2), ['street', 'back']);
assert.deepEqual(keys([], 3), []);
assert.deepEqual(keys(undefined, 0), []);
assert.equal(selectPictures(list, ['back'])[0].x, list[0]);

assert.deepEqual(invalidLinks('@Video1 @Image1 @Image2', images, true), []);
assert.deepEqual(invalidLinks('@Image3 @Video1 @Image0 @Image3', [...images, { role: 'end' }], false),
  ['@Image3', '@Video1', '@Image0']);
assert.deepEqual(invalidLinks('@Image01 @Video2 @Image1', [{ role: 'start' }], true),
  ['@Image01', '@Video2', '@Image1']);
console.log('참고 이미지 선택과 구간 검사 통과');
