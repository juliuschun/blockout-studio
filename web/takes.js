// AI 영상. 블로킹의 한 구간을 골라 견적을 보고, 영상으로 만들고, 결과를 나란히 보며 고쳐서 다시 만든다.
// 크레딧은 견적을 본 뒤 "만들기"를 눌렀을 때만 나간다(server/takes.py). 고친 글과 고른 그림은 구간마다 이 브라우저에 적어 두고, 만든 것에는 그때의 값이 함께 남는다.
import { clipped, framesFor, invalidLinks } from './reference-plan.js';
import { called, relay, tr } from './lang.js';
import { A, $, guard, h, open, seek, setMode, setRange, shot, shotName, toast } from './app.js';
import { S, call, pullTakes } from './store.js';
import { reelChanged, setReel } from './reel.js';
import { icon } from './icons.js';
import { btn, fold, group, row, sel, two } from './ui.js';
import { range, renderPanel, run } from './panels.js';
import { basicPrompt, movie, seen, still } from './export.js';
import { CALL, MAX, VIDEO, chosen, inShotAssets, resolve, tagOf } from './refs.js';
import { beats, cast as onScreen, optics } from './engine/camera.js';
import { linesIn, scriptText } from './script.js';
import { actionText, detailText, detailsIn, fill, gaps, korean } from './details.js';
import { connectAI } from './connect.js';

/** 만들 수 있는 모델. server/takes.py의 MODELS와 같아야 한다. 2026-12-25 힉스필드 CLI로 확인. */
const MODELS = { kling4_0: { name: 'Kling 4.0', sizes: ['720p', '1080p'], long: 30, video: true, about: tr('블로킹 영상을 보고 카메라와 움직임을 따라갑니다. 동선이 복잡한 장면에 맞습니다.') }, kling_4_5_preview: { name: 'Kling 4.5', sizes: ['480p', '1080p'], long: 45, video: false, about: tr('블로킹 영상을 받지 못해 그림과 글로만 만듭니다. 연기, 클로즈업, 긴 컷에 맞습니다.') } };
/** 화면의 마감. 하지 말라는 말보다 보여야 할 것을 적는 편이 Kling에 맞다. */
const FINISH = {
  film: [tr('실사 영화처럼'), 'Photographed like a live-action feature film on a large-format cinema camera: one clear key light with natural fall-off and contact shadows, rich fine texture in skin, fur, cloth, metal and dust, true motion blur from a 180-degree shutter, gentle highlight roll-off, subtle organic film grain, and faces, hands and small details that stay solid and consistent from frame to frame.'],
  anime: [tr('극장판 애니메이션처럼'), 'Finished like a big-budget theatrical animated feature: confident designs, painterly backgrounds with atmospheric depth, one clear key light with rim light, weighty and well-timed motion, and faces, hands and small details that stay on model from frame to frame.'],
  cg: [tr('입체 애니메이션처럼'), 'Finished like a premium 3D animated feature: physically based materials with fine fur, cloth and scratched metal, soft global illumination with one clear key light, volumetric dust and haze, true motion blur, a rich cinematic color grade, and forms that stay solid and consistent from frame to frame.'] };
const MIN = 3, WAITING = ['sending', 'making', 'saving'], num = v => +(+v).toFixed(2);
let scope = null, account = null, quote = null, working = null, wish = '', why = '', timer = 0, spare = null;

// ── 어느 구간을
function part() {
  const f = A.film, s = shot(), r = A.range, use = scope === 'scene' || (scope === 'range' && r) ? scope : scope === 'cut' || !r ? 'cut' : 'range';
  const [from, to] = use === 'scene' ? [0, f.duration] : use === 'range' ? r : [s.start, s.end], shots = s.take && use === 'cut' ? [s] : f.shots.filter(x => x.start < to - .02 && x.end > from + .02);
  return { use, from, to, long: to - from, shots, key: `${A.scene}/${use === 'cut' ? s.id : ''}/${num(from)}-${num(to)}` };
}
const where = () => `takes/${S.id}`, book = () => { try { return JSON.parse(localStorage.getItem(where())) ?? {}; } catch { return {}; } };
/** 이 구간에 적어 둔 값. */
function mine(p) {
  const saved = book()[p.key] ?? {};
  const model = Object.hasOwn(MODELS, saved.model) ? saved.model : 'kling4_0';
  const m = MODELS[model];
  return {
    optics: true, details: true, story: true, finish: localStorage.getItem(`finish/${S.id}`) || undefined,
    ...saved, model, m,
    extra: saved.extra ?? framesFor(S.film.referenceFrames, A.scene, p),
    size: m.sizes.includes(saved.size) ? saved.size : m.sizes[0],
    video: (saved.video ?? true) && m.video,
    seconds: Math.min(m.long, Math.max(MIN, saved.seconds ?? Math.round(p.long)))
  };
}
function keep(p, patch) { const b = book(), v = { ...b[p.key], ...patch }; delete b[p.key]; for (const k in v) if (v[k] === undefined) delete v[k]; b[p.key] = v; localStorage.setItem(where(), JSON.stringify(Object.fromEntries(Object.entries(b).slice(-60)))); quote = null; }
const change = (p, patch) => { keep(p, patch); renderPanel(); };

// ── 무엇을 보낼지
/** 장면 값으로 만든 글. 장소와 인물의 외형, 컷마다 일어나는 일, 작품의 분위기. 컷이 여럿이면 시각을 붙여 잇는다. */
function write(p, v) {
  const directed = (start, end) => v.details && p.use === 'range' &&
    detailsIn(A.scene, start, end).some(d => d.text?.trim());
  const shots = p.shots.map(s => clipped(s, p, directed));
  const at = (s, i) => `Shot ${i + 1} (${num(s.start - p.from)}-${num(s.end - p.from)} s): `;
  const action = s => actionText(s).replace(/[.\s]+$/, '');
  const describe = s => {
    if (s.prompt) return s.prompt;
    const text = action(s);
    return [basicPrompt(A.film, s, false), text && `${text}.`].filter(Boolean).join(' ');
  };
  if (shots.length === 1) return describe(shots[0]);
  if (shots.some(s => s.prompt)) {
    const look = S.film.look;
    const lines = shots.map((s, i) => {
      const text = describe(s);
      return at(s, i) + (look ? text.replace(look, '').replace(/[.\s]+$/, '.') : text);
    });
    if (look) lines.push(`${look}.`);
    return lines.join('\n');
  }
  const lines = [basicPrompt(A.film, shots[0], false, shots)];
  shots.forEach((s, i) => {
    const text = action(s);
    if (text) lines.push(`${at(s, i)}${text}.`);
  });
  return lines.join('\n');
}
/** 컷을 어떻게 잇는지, 누가 말하는지, 처음부터 끝까지 지킬 것. 글을 직접 고쳐도 늘 지금 장면에서 만든다. */
function story(p, sec) {
  const V = p.shots.flatMap(s => onScreen(A.gl, A.film, s, p.from, p.to)), names = x => x.who.map(a => a.asset ? `@${tagOf(a.def)}` : a.id).join(' and '), seenBy = new Set(V.map(names)).size > 1 && `Main subject on screen: ${V.map(x => `${(x.from - p.from).toFixed(1)}-${(x.to - p.from).toFixed(1)}s ${names(x)}`).join('; ')}.`;
  const cuts = p.shots.slice(1).map(s => `${num(s.start - p.from)}s`), n = p.shots.length, L = linesIn(A.scene, { start: p.from, end: p.to });
  return [n > 1 ? `${n} shots in ${sec} seconds with hard cuts at ${cuts.join(', ')}.` : `One continuous ${sec} second take with no cuts.`, seenBy, scriptText(A.scene, { start: p.from, end: p.to }), !L.length && 'No one speaks.', 'Every character and vehicle keeps the same identity, design and number from the first frame to the last.'].filter(Boolean).join(' ');
}
/** 글에 아직 나오지 않은 인물과 탈것. 글을 직접 고쳐서 빠졌거나, 컷의 프롬프트에 적지 않은 것이다. */
const absent = (body, list) => list.filter(x => ['person', 'vehicle'].includes(x.d.kind) && (x.w.look || x.pics.length) && !body.includes(`@${x.tag}`) && !(x.w.look && body.includes(x.w.look)));
/** 이 구간에 나오는 인물·배경과 그 그림. */
function cast(p, v) {
  const all = new Map();
  for (const shot of p.shots) {
    for (const x of inShotAssets(A.film, clipped(shot, p), seen)) {
      const key = `${x.path}/${x.w.id}`;
      if (!all.has(key)) all.set(key, x);
    }
  }
  const list = [...all.values()];
  const refs = v.refs ?? (p.shots.length === 1 ? p.shots[0].refs : undefined);
  return { list, picked: chosen(list, { refs }, true, MAX - v.extra.length) };
}

/** 4.5는 첫·끝 화면과 참고 그림을 함께 받지 않는다. */
const framed = v => !v.m.video && v.extra.some(e => e.role !== 'ref');

function cameraText(p, video) {
  const many = p.shots.length > 1;
  const lines = p.shots.map((shot, i) => {
    const lens = optics(A.gl, A.film, shot, p.from, p.to);
    const moves = video ? '' : `. Framing over time: ${beats(A.gl, A.film, shot, p.from, p.to, p.from)}`;
    return (many ? `Shot ${i + 1}: ` : '') + lens + moves;
  });
  return `Camera${many ? ' per shot' : ''}: ${lines.join('; ')}.`;
}

/** 실제로 나갈 글과 그림. 그림은 넣은 차례가 곧 @Image 번호다. */
function pack(p, v) {
  if (framed(v)) v = { ...v, refs: [], extra: v.extra.filter(e => e.role !== 'ref') };
  const { list, picked } = cast(p, v);
  const lens = v.optics ? cameraText(p, v.video) : '';
  const refs = v.extra.filter(e => e.role === 'ref');
  const body = v.body ?? write(p, v);
  const told = v.story && !/\b(Performance|Dialogue)[^:.]{0,40}:/.test(body) ? story(p, v.seconds) : '';
  const more = v.story ? absent(body, list) : [];
  const also = more.length ? `Also in the shot: ${more.map(x => `@${x.tag}`).join(', ')}.` : '';
  const notes = v.details ? detailText(A.scene, p.from, p.to, v.video) : '';
  const says = refs.map((e, i) => { const me = CALL.image(picked.length + i + 1), t = e.at != null && e.at !== '' ? ` at about ${num(e.at)} s` : ''; return `${me} shows ${e.note ? `${e.note}${t}` : t ? `the finished look${t}` : 'the finished look and characters'}.`; });
  if (picked.some(q => q.slot === 'face') && refs.length) says.push('Use face portraits for identity only. Match clothing, equipment and surroundings to the timed scene images.');
  if (refs.length) says.push('Take the characters, colors, textures and light from these images; they are not frames to cut to.');
  const text = resolve([body, also, told, notes].filter(Boolean).join(' '), list, picked, { byImage: true });
  const raw = [v.video && VIDEO(), ...says, text, lens, FINISH[v.finish]?.[1]].filter(Boolean).join(' ').trim();
  // 서버와 같은 접두어를 붙인다. CLI는 맨 앞의 @와 -를 파일이나 옵션으로 읽는다.
  const prompt = /^[@-]/.test(raw) ? 'Reference ' + raw.replace(/^-+/, '') : raw;
  const images = [...picked.map(q => ({ file: q.file, key: q.key, role: 'ref' })), ...v.extra];
  return { list, picked, body, lens, notes, told, more, prompt, images, broken: invalidLinks(prompt, images, v.video) };
}

/** 저장과 견적이 같은 구간, 모델 설정, 이미지 순서를 사용한다. */
function inputs(p, v, k) {
  const { model, optics, details, story, finish, seconds, video } = v;
  return {
    film: S.id, scene: A.scene, from: p.from, to: p.to, shots: p.shots.map(s => s.id),
    model, resolution: v.size, seconds, video, optics, details, story, finish,
    images: k.images, prompt: k.prompt
  };
}

function saveInputs(p) {
  const v = mine(p), data = inputs(p, v, pack(p, v));
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  h('a', { href: url, download: `${S.id}-${A.scene}-${num(p.from)}-${num(p.to)}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 이 탭을 연 채 타임라인에서 구간을 골랐다. */
export function picked() { scope = 'range'; quote = null; why = ''; seek(A.range[0]); }
/** 블로킹의 첫 화면과 끝 화면을 그림 파일로 둔다. 이 구도대로 완성 그림을 그려 첫 화면, 끝 화면에 넣는다. */
async function guides(p) {
  const f = A.film, one = p.shots[0], name = `${A.scene}-${num(p.from)}-${num(p.to)}s`.replace(/\./g, '_'); f.forced = one.take ? one : null;
  const put = (what, t) => call('/api/export/file', { file: [A.scene, `${name}-${what}.png`], data: still(A.gl, f, t, f.width, f.height) }); try { await put('first', p.from); await put('last', p.to - 1 / f.fps); } finally { await open(A.scene, A.t); }
  if (S.mac) await call('/api/reveal', { dir: A.scene }); toast(tr('첫 구도와 끝 구도를 그림으로 저장했습니다'));
}

// ── 견적과 만들기
const step = async (name, job) => { working = name; renderPanel(); try { return await job(); } finally { working = null; renderPanel(); } };
async function ask() {
  await english();
  const p = part(), v = mine(p), k = pack(p, v);
  if (k.broken.length) throw new Error(tr`연결되지 않은 참고 자료: ${k.broken.join(', ')}`);
  const data = inputs(p, v, k);
  const { optics, details, story, finish, ...request } = data;
  const rev = S.history.rev;
  const again = v.video && spare?.film === S.id && spare.key === p.key && spare.rev === rev ? spare.id : null;
  let video = null;
  if (v.video && !again) {
    const clip = p.use === 'cut' ? range(A.film, p.shots[0]) : {
      film: A.film, from: Math.round(p.from * A.film.fps), to: Math.round(p.to * A.film.fps)
    };
    // 원본 소리가 붙지 않게 무음으로 내보낸다.
    await run(async o => {
      const name = `${crypto.randomUUID().slice(0, 8)}.mp4`;
      await movie(A.gl, [clip], ['ai', name], { sound: false, stop: o.stop, onProgress: o.onProgress });
      video = name;
    }, null);
    if (!video) return;
  }
  const r = await step(tr('자료를 올리고 견적을 받는 중입니다…'), () => call('/api/take/quote', {
    ...request, body: k.body, video, reuse: again, parent: v.parent, wish: v.wish,
    set: { model: v.model, optics, details, story, finish }
  }));
  if (v.video) spare = { film: data.film, key: p.key, rev, id: r.id };
  account = r.account;
  if (S.id === data.film && part().key === p.key && rev === S.history.rev) {
    quote = { ...r, key: p.key, rev, inputs: JSON.stringify(data) };
    renderPanel();
    $('take-go')?.scrollIntoView({ block: 'nearest' });
  }
}
async function make() {
  const q = quote, p = part();
  quote = null;
  const t = await step(tr('힉스필드에 보내는 중입니다. 창을 닫지 마세요…'),
    () => call('/api/take/make', { film: S.id, id: q.id, credits: q.credits }));
  keep(p, { parent: t.id, wish: undefined });
  if (t.status === 'failed') throw new Error(relay(t.error)); toast(tr('만들기 시작했습니다. 보통 2~5분 걸리고, 다른 일을 해도 됩니다')); look(true);
}
const look = async fresh => { account = await call('/api/take/account', { fresh }); if (A.tab === '영상') renderPanel(); };
const login = async () => { account = await call('/api/take/account', { login: true }); renderPanel(); clearInterval(timer); let n = 0; timer = setInterval(async () => { await look(true).catch(() => {}); if (account?.signed || !account?.busy || ++n > 200) clearInterval(timer); }, 3000); };

/** 프롬프트에 들어갈 글이 한글이면 AI가 영문으로 옮겨 장면에 적는다. AI가 없으면 그대로 둔다. */
async function english(force) {
  const p = part(), v = mine(p), n = v.story || v.details ? gaps(v.body === undefined ? p.shots : [], p.from, p.to).length : 0; if (!n || (!S.editors.length && !force)) return;
  if (!S.editors.length) return connectAI(); const key = p.key; await step(tr`한글로 적힌 글 ${n}개를 AI가 영문으로 옮기는 중입니다…`, () => fill(v.body === undefined ? p.shots : [], p.from, p.to)); if (part().key !== key) throw new Error(tr('그사이 다른 구간을 골랐습니다. 다시 눌러 주세요'));
}

// ── 고쳐 달라고 하기
/** AI가 글을 고쳐 칸에 넣는다. 만들지는 않는다. t를 주면 그 영상을 보고 고친다. */
async function revise(text, t) {
  if (t) await load(t); const p = part(), v = mine(p), body = v.body ?? write(p, v), id = t?.id ?? v.parent;
  const r = await step(tr('AI가 프롬프트를 고치는 중입니다…'), () => call('/api/take/revise', { body, wish: text, id: S.takes?.some(x => x.id === id && x.status === 'done') ? id : null }));
  keep(p, { body: r.body, base: v.base ?? write(p, v), wish: text, was: body }); wish = ''; why = `${r.by}: ${r.reply}`; renderPanel();
}
/** 만들 때 쓴 값을 그대로 칸에 불러온다. */
async function load(t) {
  if (!S.scenes[t.scene]) throw new Error(tr('이 영상을 만든 씬이 지워졌습니다')); if (A.cut || A.board) await setMode('scene'); await open(t.scene, t.from);
  const s = A.film.shots.find(x => Math.abs(x.start - t.from) < .02 && Math.abs(x.end - t.to) < .02); if (t.from < .02 && Math.abs(t.to - A.film.duration) < .02 && !s) scope = 'scene'; else if (s) { scope = 'cut'; seek(s.start); } else { scope = 'range'; setRange([t.from, Math.min(t.to, A.film.duration)], true); }
  A.tab = '영상'; keep(part(), { body: t.body, model: t.model, optics: t.set?.optics ?? false, details: t.set?.details ?? false, story: t.set?.story ?? false, finish: t.set?.finish, size: t.resolution, seconds: t.seconds, video: t.video, refs: t.images.filter(i => i.key).map(i => i.key), extra: t.images.filter(i => !i.key), parent: t.id, wish: undefined }); why = ''; renderPanel();
}

// ── 화면
const upload = (p, v) => { const i = h('input', { type: 'file', multiple: true, accept: 'image/png,image/jpeg,image/webp', onchange: guard(async () => {
  const add = []; for (const f of [...i.files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))) { const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); }); add.push({ file: (await call('/api/ref', { of: 'takes', data })).file, role: 'ref' }); }
  if (v.extra.length + add.length > MAX) toast(tr`이미지는 ${MAX}장까지입니다. 하나를 먼저 빼 주세요`, true); change(p, { extra: [...v.extra, ...add].slice(0, MAX) }); }) }); i.click(); };
const ROLES = { ref: tr('참고 그림'), start: tr('첫 화면'), end: tr('끝 화면') };
function images(p, v, k) {
  const on = new Set(k.picked.map(q => q.key)), pics = k.list.flatMap(x => x.pics.map(q => ({ ...q, x }))), set = (i, patch) => change(p, { extra: v.extra.map((e, j) => j === i ? { ...e, ...patch } : patch.role && patch.role !== 'ref' && e.role === patch.role ? { ...e, role: 'ref' } : e) });
  const missing = k.list.filter(x => x.d.kind === 'person' && !k.picked.some(q => q.x === x));
  const { broken } = k;
  return group(tr`그림 ${k.images.length}/${MAX}`,
    broken.length > 0 && h('p', { class: 'warn' }, tr`연결되지 않은 참고 자료: ${broken.join(', ')}`),
    missing.length > 0 && h('p', { class: 'warn' }, tr`개별 이미지 미선택: ${missing.map(x => x.tag).join(', ')}`),
    k.images.length > 0 && h('p', { class: 'final' }, k.images.filter(i => i.role === 'ref').map((i, n) => `${CALL.image(n + 1)} · ${i.key ?? i.note ?? i.file}${i.at != null ? ' · ' + i.at + 's' : ''}`).join('\n')),
    (v.refs || book()[p.key]?.extra) && row(btn(tr('자동 선택으로 복원'), () => change(p, { refs: undefined, extra: undefined }))),
    h('p', {}, tr('완성된 모습의 그림을 넣으면 인물과 색을 거기서 가져옵니다. 시작, 중간, 끝처럼 순간마다 한 장이면 잘 맞습니다.')),
    framed(v) && h('p', { class: 'warn' }, tr('Kling 4.5는 첫·끝 화면과 참고 그림을 함께 받지 못합니다. 첫·끝 화면만 보내고 참고 그림은 빼 둡니다.')),
    v.extra.length > 0 && h('div', { class: 'shots-in' }, ...v.extra.map((e, i) => h('div', {}, row(h('img', { src: `/refs/${e.file}`, alt: tr`넣은 그림 ${i + 1}` }), sel(ROLES, e.role, r => set(i, { role: r }), tr`그림 ${i + 1}의 쓰임`), e.role === 'ref' && h('input', { type: 'number', min: 0, step: .1, value: e.at ?? '', placeholder: tr('초'), title: tr('몇 초쯤의 모습인지. 비워도 됩니다'), 'aria-label': tr`그림 ${i + 1}의 시각(초)`, onchange: x => set(i, { at: x.target.value === '' ? undefined : +x.target.value }) }), h('span', { class: 'grow' }), h('button', { class: 'del sq', 'aria-label': tr`그림 ${i + 1} 빼기`, onclick: () => change(p, { extra: v.extra.filter((_, j) => j !== i) }) }, icon('x'))),
      e.role === 'ref' && h('input', { style: 'width:100%;margin-top:6px', value: e.note ?? '', placeholder: tr('무엇인지 영문으로. 예: the driver, a terrier in goggles'), 'aria-label': tr`그림 ${i + 1} 설명`, onchange: x => set(i, { note: x.target.value.trim() || undefined }) })))),
    row(btn([icon('plus'), tr('그림 넣기')], () => upload(p, v))),
    pics.length > 0 && h('p', {}, tr('인물·소품 탭에 넣어 둔 그림입니다. 눌러서 빼거나 넣습니다.')),
    pics.length > 0 && h('div', { class: 'slots' }, ...pics.map(q => h('div', { class: 'slot-img' }, h('button', { class: 'full', 'aria-pressed': on.has(q.key), style: `background-image:url(/refs/${q.file})`, 'aria-label': `${called(q.x.d.name) ?? q.x.d.id} ${q.label}`, onclick: () => { if (!on.has(q.key) && k.images.length >= MAX) return toast(tr`이미지는 ${MAX}장까지입니다. 하나를 먼저 빼 주세요`, true); change(p, { refs: on.has(q.key) ? [...on].filter(x => x !== q.key) : [...on, q.key] }); } }, on.has(q.key) && h('b', {}, k.picked.findIndex(x => x.key === q.key) + 1)), h('span', {}, called(q.x.d.name) ?? q.x.d.id)))));
}
/** 프롬프트에 저절로 들어가는 것과 비어 있는 것. 누르면 고치는 곳으로 간다. */
function contents(p, v, k) {
  const go = (tab, act) => () => { act?.(); A.tab = tab; renderPanel(); }, L = linesIn(A.scene, { start: p.from, end: p.to }), D = detailsIn(A.scene, p.from, p.to), people = k.list.filter(x => ['person', 'vehicle'].includes(x.d.kind)), plain = people.filter(x => !x.w.look && !x.pics.length), G = gaps(v.body === undefined ? p.shots : [], p.from, p.to), blank = v.body === undefined ? p.shots.filter(s => !s.prompt && !s.action?.trim()) : [];
  const row1 = (ok, name, note, f) => h('button', { class: 'item have', onclick: guard(f) }, h('i', { class: ok ? 'on' : '', 'aria-label': ok ? tr('들어감') : tr('비어 있음') }, ok ? '✓' : '–'), name, h('small', {}, note));
  return group(tr('저절로 들어가는 것'), h('div', { class: 'list' },
      row1(!blank.length, tr('일어나는 일'), blank.length ? tr`컷 ${blank.length}개가 비어 있음` : v.body !== undefined ? tr('위에 직접 고친 글') : tr`컷 ${p.shots.length}개`, go('장면', () => blank[0] && seek(blank[0].start))),
      row1(people.length && !plain.length, tr('인물과 차의 외형'), plain.length ? tr`외형 없음: ${plain.map(x => called(x.d.name) ?? x.d.id).join(', ')}` : people.length ? tr`${people.length}개` : tr('나오는 인물 없음'), go('물체', () => { if (plain[0]) A.pick = A.film.actors.find(a => a.asset === plain[0].d.id)?.id ?? A.pick; })),
      row1(v.story && L.length, tr('대사와 연기'), L.length ? tr`${L.length}줄` : tr('없음. 말하지 않는 장면으로 적습니다'), go('장면')),
      row1(v.details && D.length, tr('손, 자세, 소품의 디테일'), D.length ? tr`${D.length}개` : tr('없음'), go('장면')),
      row1(v.optics, tr('카메라와 렌즈'), v.optics ? tr('블로킹에서 읽음') : tr('꺼 둠'), go('카메라')),
      row1(v.finish, tr('마감'), v.finish ? FINISH[v.finish][0] : tr('아래에서 고르기'), () => document.querySelector('#take-finish')?.scrollIntoView({ block: 'center' }))),
    G.length > 0 && h('p', { class: 'warn' }, S.editors.length ? tr`한글로 적힌 글이 ${G.length}개 있습니다. 견적을 볼 때 AI가 영문으로 옮겨 넣습니다.` : tr`한글로 적힌 글이 ${G.length}개 있습니다. 영문이어야 모델이 잘 알아듣습니다.`), G.length > 0 && row(btn([icon('spark'), tr('지금 영문으로 옮기기')], () => english(true), { disabled: !!working })),
    fold('auto', tr('넣을 것 고르기'), ...[['story', tr('대사, 연기, 컷 나눔')], ['details', tr('손, 자세, 소품의 디테일')], ['optics', tr('카메라와 렌즈')]].map(([key, name]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: v[key], onchange: e => change(p, { [key]: e.target.checked }) }), name)), h('p', {}, tr('카메라는 렌즈, 화각, 거리, 높이, 움직임, 초점 깊이를 숫자로 적습니다. 장면을 고치면 모두 저절로 바뀝니다.')), k.lens && h('p', { class: 'final' }, k.lens), k.notes && h('p', { class: 'final' }, k.notes)));
}
function gate() {
  if (!account) return [h('p', {}, tr('힉스필드 연결을 확인하고 있습니다…'))];
  if (!account.installed) return [h('p', { class: 'warn' }, tr('힉스필드 CLI가 아직 없습니다. 터미널에서 아래 명령으로 설치한 뒤 다시 확인해 주세요.')), h('code', {}, 'npm install -g @higgsfield/cli'), row(btn(tr('다시 확인'), () => look(true)))];
  if (account.busy) return [h('p', {}, tr('브라우저에 열린 창에서 로그인을 끝내 주세요. 끝나면 여기가 저절로 바뀝니다.'))];
  if (!account.signed) return [h('p', { class: 'warn' }, relay(account.error)), row(btn(tr('힉스필드 로그인'), login, { class: 'main' }), btn(tr('다시 확인'), () => look(true)))];
  return null;
}
export function takesTab() {
  if (!account) look().catch(e => { account = { installed: true, signed: false, error: e.message }; renderPanel(); });
  const done = list(); if (A.board) return [h('p', {}, tr('씬을 열면 그 구간을 AI 영상으로 만들 수 있습니다.')), ...done];
  const p = part(), v = mine(p), k = pack(p, v), shut = gate(), s = shot(), sec = v.seconds;
  const short = v.video && p.long < MIN - .05, over = v.video && p.long > v.m.long + .05;
  const q = quote?.key === p.key && quote.rev === S.history.rev && quote.inputs === JSON.stringify(inputs(p, v, k)) ? quote : null;
  const left = q && account?.credits != null ? account.credits - q.credits : null, poor = left != null && left < 0;
  const pick = (id, name, note, off) => h('button', { class: 'item', 'aria-pressed': p.use === id, disabled: off, onclick: () => { scope = id; quote = null; why = ''; renderPanel(); } }, name, h('small', {}, note));
  return [
    group(tr('어느 구간을 만들까요?'), h('div', { class: 'list' }, pick('cut', shotName(s), tr`${(s.end - s.start).toFixed(1)}초`), pick('range', tr('고른 구간'), A.range ? tr`${A.range[0].toFixed(1)}~${A.range[1].toFixed(1)}초` : tr('타임라인의 컷 띠를 끌어서'), !A.range), pick('scene', tr('이 씬'), tr`${A.film.duration.toFixed(1)}초 · 컷 ${A.film.shots.length}개`)),
      (short || over) && h('p', { class: 'warn' }, short ? tr`블로킹 영상은 ${MIN}초부터 넣을 수 있습니다. 타임라인의 컷 띠를 끌어 ${MIN}초 넘게 고르거나, 아래에서 블로킹 따라가기를 꺼 주세요.` : tr`한 번에 ${v.m.long}초까지입니다. 구간을 나눠 주세요.`)),
    group(tr('프롬프트 (영문)'), v.parent && S.takes?.some(t => t.id === v.parent) && h('p', {}, tr`${label(S.takes.find(t => t.id === v.parent))}에서 이어서 고치는 중`), why && h('p', { class: 'warn' }, why),
      h('textarea', { value: k.body, 'aria-label': tr('AI 영상 프롬프트'), style: 'min-height:170px', oninput: e => { keep(p, { body: e.target.value, base: v.base ?? write(p, v) }); const g = $('take-go'); if (g) g.hidden = true; }, onchange: e => change(p, e.target.value.trim() ? { body: e.target.value.trim(), base: v.base ?? write(p, v) } : { body: undefined, base: undefined }) }),
      v.body !== undefined && v.base !== undefined && v.base !== write(p, v) && h('p', { class: 'warn' }, tr('글을 고친 뒤에 장면이 바뀌었습니다. 새 장면에 맞추려면 "장면 값으로 다시 쓰기"를 눌러 주세요.')),
      korean(k.body) && h('p', { class: 'warn' }, tr('대사가 아닌 곳에 한글이 있습니다. 영문이면 모델이 더 잘 알아듣습니다.')), korean(k.body) && S.editors.length > 0 && row(btn([icon('spark'), tr('AI로 영문으로 바꾸기')], () => revise('따옴표 안의 대사는 그대로 두고, 나머지 한글을 모두 뜻이 같은 영문으로 바꿔 줘. 다른 문장은 바꾸지 마.'), { disabled: !!working })),
      row(v.was && btn([icon('undo'), tr('고치기 전으로')], () => { why = ''; change(p, { body: v.was, was: undefined, wish: undefined }); }), v.body !== undefined && btn(tr('장면 값으로 다시 쓰기'), () => { why = ''; change(p, { body: undefined, base: undefined, was: undefined, wish: undefined }); }, { class: 'ghost' })),
      h('input', { value: wish, placeholder: tr('고칠 점을 말로. 예: 귀를 더 크게, 먼지를 더 많이'), 'aria-label': tr('고칠 점'), oninput: e => { wish = e.target.value; }, onkeydown: e => { if (e.key === 'Enter' && !e.isComposing) guard(revise)(wish); } }), row(btn([icon('spark'), tr('AI가 고치기')], () => S.editors.length ? revise(wish) : connectAI(), { disabled: !!working })),
      fold('sent', tr('실제로 나갈 글 전체'), h('p', { class: 'final' }, k.prompt))),
    contents(p, v, k),
    row(btn(tr('생성 입력 JSON 저장'), () => saveInputs(p))),
    images(p, v, k),
    h('div', { id: 'take-finish' }, group(null,
      two(tr('마감'), sel({ '': tr('정하지 않음'), ...Object.fromEntries(Object.entries(FINISH).map(([i, x]) => [i, x[0]])) }, v.finish ?? '', x => { localStorage.setItem(`finish/${S.id}`, x); change(p, { finish: x }); }, tr('마감'))))),
    group(tr('모델과 화질'), h('div', { class: 'list' }, ...Object.entries(MODELS).map(([id, m]) => h('button', { class: 'big', 'aria-pressed': v.model === id, onclick: () => change(p, { model: id, size: undefined, seconds: undefined }) }, h('b', {}, m.name), h('small', {}, m.about)))), v.m.video && h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: v.video, onchange: e => change(p, { video: e.target.checked }) }), tr('블로킹의 카메라와 움직임 따라가기')), !v.m.video && h('p', {}, tr('대신 블로킹에 적힌 카메라를 시각마다 글로 옮겨 보냅니다. 구도를 더 단단히 잡으려면 아래 두 구도대로 그린 완성 그림을 첫 화면과 끝 화면에 넣어 주세요.')), !v.m.video && row(btn([icon('camera'), tr('첫·끝 구도 그림으로 저장')], () => guides(p))), v.m.video && !v.video && h('p', {}, tr('글과 그림만으로 만듭니다. 손이나 표정이 주인공인 짧은 컷에 어울립니다.')),
      two(tr('화질'), sel(Object.fromEntries(v.m.sizes.map((x, i) => [x, i ? x : tr`${x} (시험용)`])), v.size, x => change(p, { size: x }), tr('화질'))), two(tr('길이'), sel(Object.fromEntries(Array.from({ length: v.m.long - MIN + 1 }, (_, i) => [i + MIN, tr`${i + MIN}초`])), sec, x => change(p, { seconds: +x }), tr('길이')))),
    group(null, ...(shut ?? [working ? h('p', { role: 'status' }, working) : q ? h('div', { id: 'take-go', class: 'group' }, h('div', { class: 'price' }, h('b', {}, tr`${q.credits}크레딧`), left != null && h('small', {}, tr`잔액 ${account.credits} → ${num(left)}`)), poor && h('p', { class: 'warn' }, tr('크레딧이 모자랍니다.')), btn([icon('spark'), tr`${q.credits}크레딧 쓰고 만들기`], make, { class: 'main wide-btn', disabled: poor }), h('p', {}, tr`${v.m.name} · ${v.size} · ${sec}초. 누르면 크레딧이 나가고 되돌릴 수 없습니다.`), q.others?.length > 0 && h('div', { class: 'list' }, h('p', {}, tr('같은 길이를 다르게 만들면')), ...q.others.map(o => h('button', { class: 'item', onclick: guard(async () => { change(p, { model: o.model, size: o.size }); await ask(); }) }, `${MODELS[o.model].name} · ${o.size}`, h('small', {}, tr`${o.credits}크레딧`)))))
      : btn(tr('견적 보기'), ask, { class: 'main wide-btn', disabled: short || over || k.broken.length > 0 || !S.ffmpeg }), !working && !q && h('p', {}, tr('블로킹 영상과 그림을 힉스필드에 올려 값을 물어봅니다. 소리는 올리지 않고, 크레딧은 들지 않습니다.')), account.credits != null && !q && h('p', {}, tr`남은 크레딧 ${account.credits}`)])),
    ...done];
}

// ── 만든 영상
const spot = t => `${t.scene}/${t.from}/${t.to}`, version = t => (S.takes ?? []).filter(x => spot(x) === spot(t)).findIndex(x => x.id === t.id) + 1;
const outside = t => t.made === 'outside', label = t => t.name || tr`${version(t)}번째`, about = t => `${tr`${num(t.from)}~${num(t.to)}초`} · ${outside(t) ? `${tr('밖에서 만듦')} · ${t.resolution}` : `${MODELS[t.model]?.name ?? t.model} ${t.resolution} · ${tr`${t.credits}크레딧`}`}`, file = (t, ref = '') => `/ai/${S.id}/${t.id}${ref}.mp4`;
const act = (t, what) => guard(async () => { S.takes = (await call(`/api/take/${what}`, { id: t.id })).takes; takesChanged(); });
const STAGE = { sending: tr('보내는 중'), making: tr('만드는 중'), saving: tr('영상을 받는 중') };
let hidden = false;
function list() {
  const all = (S.takes ?? []).filter(t => A.board || t.scene === A.scene), show = all.filter(t => hidden || !t.hidden).reverse(), gone = all.filter(t => t.hidden).length; const bringing = !S.demo && !A.board && group(all.length ? null : tr('만든 영상'), row(btn([icon('plus'), tr('밖에서 만든 영상 불러오기')], bring, { disabled: !!working })), h('p', {}, tr`힉스필드 등에서 만들어 둔 영상을 이 씬의 ${num(A.range?.[0] ?? 0)}초부터 놓습니다. 타임라인의 컷 띠를 끌면 그 구간의 처음에 놓입니다. 크레딧은 들지 않습니다.`)); if (!all.length) return [bringing];
  return [group(tr`만든 영상 ${show.length}`, ...show.map(card), gone > 0 && btn(hidden ? tr('숨긴 것 접기') : tr`숨긴 것 ${gone}개 보기`, () => { hidden = !hidden; renderPanel(); }, { class: 'ghost' })), bringing];
}
/** 이미 만든 영상 파일을 이 씬에 놓는다. */
function bring() {
  const scene = A.scene, at = A.range?.[0] ?? 0, i = h('input', { type: 'file', accept: 'video/*,.mp4,.mov', onchange: guard(async () => {
    const f = i.files[0]; if (!f) return; const t = await step(tr('영상을 불러오는 중입니다…'), async () => (await call(`/api/media?${new URLSearchParams({ name: f.name, take: scene, at })}`, f)).take);
    await pullTakes(); takesChanged(); setReel(true); toast(tr`${num(t.from)}초에 놓았습니다. 재생 단추 옆에서 블로킹과 바꿔 볼 수 있습니다`); }) }); i.click();
}
function card(t) {
  const wait = WAITING.includes(t.status), min = Math.max(0, Math.floor((Date.now() / 1000 - t.time) / 60));
  return h('div', { class: `take ${t.picked ? 'picked' : ''}`, 'data-take': t.id }, h('header', {}, h('b', {}, label(t)), h('small', {}, about(t)), h('span', { class: 'grow' }), t.picked && h('small', { style: 'color:var(--good)' }, tr('고른 것'))),
    t.status === 'done' ? h('button', { class: 'film', 'aria-label': tr`${label(t)} 크게 보기`, onclick: () => compare(t) }, h('video', { src: `${file(t)}#t=0.5`, preload: 'metadata', muted: true, playsInline: true }))
      : h('div', { class: 'wait' }, wait ? [h('span', {}, STAGE[t.status]), h('small', {}, min ? tr`${min}분째 · 보통 2~5분` : tr('방금 시작했습니다')), t.hint && h('small', {}, relay(t.hint))] : h('span', { class: 'err' }, t.status === 'late' ? tr('두 시간이 지나도 끝나지 않았습니다') : relay(t.error))),
    t.wish && h('small', {}, tr`고칠 점: ${t.wish}`),
    outside(t) && two(tr('시작(초)'), h('input', { type: 'number', min: 0, step: .1, value: t.from, 'aria-label': tr('이 영상이 시작하는 씬의 시각'), onchange: guard(async e => { S.takes = (await call('/api/take/place', { id: t.id, from: +e.target.value })).takes; takesChanged(); }) })),
    row(t.status === 'done' && (t.picked || S.takes.some(x => x !== t && x.status === 'done' && !x.hidden && x.scene === t.scene && x.from < t.to && t.from < x.to)) && btn(t.picked ? tr('고른 것 풀기') : tr('타임라인에 쓰기'), act(t, 'pick'), { title: tr('겹치는 영상이 여럿이면 고른 것이 타임라인에 보입니다') }), t.status === 'done' && btn(tr('비교하기'), () => compare(t)), !wait && !outside(t) && btn(tr('고쳐서 다시'), () => load(t).then(() => { $('panel').scrollTop = 0; })), ['late', 'failed'].includes(t.status) && t.job && btn(tr('다시 확인'), act(t, 'again')), h('span', { class: 'grow' }), !wait && btn(t.hidden ? tr('다시 꺼내기') : tr('숨기기'), act(t, t.hidden ? 'show' : 'hide'), { class: 'ghost' })));
}
/** 서버에서 만든 영상의 상태가 바뀌었다. */
export function takesChanged(old = []) {
  for (const t of S.takes ?? []) if (WAITING.includes(old.find(x => x.id === t.id)?.status) && !WAITING.includes(t.status)) { account = null; if (t.status === 'done') toast(tr('AI 영상이 다 됐습니다'), false, [tr('보기'), () => compare(t)]); else toast(relay(t.error) ?? tr('AI 영상이 끝나지 않았습니다'), true); }
  reelChanged(); if (A.tab === '영상') renderPanel();
}


/** 왼쪽에 블로킹이나 다른 번째, 오른쪽에 고른 것. 함께 재생한다. */
let other = 'ref';
function compare(t) {
  const d = $('take-dlg'), rest = (S.takes ?? []).filter(x => spot(x) === spot(t) && x.id !== t.id && x.status === 'done'), choices = { ...(t.video ? { ref: tr('블로킹') } : {}), ...Object.fromEntries(rest.map(x => [x.id, label(x)])), none: tr('비교 안 함') }; if (!(other in choices)) other = Object.keys(choices)[0];
  const left = other === 'none' ? null : h('video', { src: other === 'ref' ? file(t, '.ref') : file(rest.find(x => x.id === other)), playsInline: true, muted: true, preload: 'auto' }), main = h('video', { src: file(t), playsInline: true, loop: true, preload: 'auto' }), clock = h('output', {}, ''), bar = h('input', { type: 'range', min: 0, max: 1, step: .001, 'aria-label': tr('재생 위치') }), play = h('button', { class: 'round', 'aria-label': tr('재생') }, icon('play', 20)); bar.value = 0;
  const same = () => { if (left && Math.abs(left.currentTime - main.currentTime) > .12) left.currentTime = Math.min(main.currentTime, (left.duration || 1e9) - .02); }, tick = () => { if (!d.open || !main.isConnected) return main.pause(); same(); if (main.duration) { bar.value = main.currentTime / main.duration; clock.textContent = tr`${main.currentTime.toFixed(1)} / ${main.duration.toFixed(1)}초`; } requestAnimationFrame(tick); };
  const set = on => { play.replaceChildren(icon(on ? 'pause' : 'play', 20)); play.setAttribute('aria-label', on ? tr('정지') : tr('재생')); if (left) on ? left.play().catch(() => {}) : left.pause(); }; main.onplay = () => set(true); main.onpause = () => set(false); play.onclick = guard(() => main.paused ? main.play() : main.pause()); bar.oninput = () => { main.pause(); if (main.duration) { main.currentTime = bar.value * main.duration; same(); } };
  const words = h('textarea', { placeholder: tr('고칠 점을 말로. 예: 귀를 더 크게, 먼지를 더 많이'), 'aria-label': tr('이 영상에서 고칠 점'), style: 'min-height:56px' }), status = h('p', { role: 'status' });
  const fix = async e => { const b = e.currentTarget; if (!S.editors.length) return connectAI(); if (!words.value.trim()) return toast(tr('무엇을 고칠지 적어 주세요'), true); main.pause(); b.disabled = true; status.textContent = tr('AI가 영상을 보고 프롬프트를 고치는 중입니다…'); try { await revise(words.value, t); d.close(); $('panel').scrollTop = 0; } finally { b.disabled = false; status.textContent = ''; } };
  d.replaceChildren(h('header', {}, h('h2', {}, `${S.scenes[t.scene]?.title ?? t.scene} · ${label(t)}`), h('span', { class: 'grow' }), h('button', { class: 'ghost sq', onclick: () => d.close(), 'aria-label': tr('닫기') }, icon('x'))),
    h('div', { class: 'body' }, h('div', { class: 'pair', style: `--n:${left ? 2 : 1}` }, left && h('figure', {}, h('figcaption', {}, sel(choices, other, x => { other = x; compare(t); }, tr('비교할 영상'))), left), h('figure', {}, h('figcaption', {}, h('span', {}, `${label(t)} · ${about(t)}`), !left && sel(choices, other, x => { other = x; compare(t); }, tr('비교할 영상'))), main)),
      h('div', { class: 'ctl' }, play, bar, clock), !outside(t) && words, status,
      row(!outside(t) && btn([icon('spark'), tr('AI가 프롬프트 고치기')], fix, { class: 'main' }), !outside(t) && btn(tr('직접 고치기'), async () => { d.close(); await load(t); $('panel').scrollTop = 0; }), h('span', { class: 'grow' }), btn(t.picked ? tr('고른 것 풀기') : [icon('check'), tr('이걸로 고르기')], async () => { await act(t, 'pick')(); compare(S.takes.find(x => x.id === t.id)); }), h('a', { class: 'button', href: file(t), download: `${t.scene}-${version(t)}.mp4` }, tr('내려받기'))),
      !outside(t) && h('p', {}, tr('고치기는 글만 바꿉니다. 새 견적을 보고 만들기를 눌러야 크레딧이 나갑니다.')), t.prompt && fold('used', tr('이 영상에 쓴 글'), h('p', { class: 'final' }, t.prompt))));
  if (!d.open) { d.showModal(); d.onclose = () => { main.pause(); d.replaceChildren(); }; } tick(); main.play().catch(() => {});
}
