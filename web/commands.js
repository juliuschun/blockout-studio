// 자주 쓰는 카메라 지시는 AI 없이 바로 알아듣는다. 문장 전체를 이해했을 때만 처리하고, 하나라도 모르는 말이 남으면 AI에게 넘긴다.
import { tr } from './lang.js';
import { MOVES, framing, fullKey } from './engine/camera.js';

const amount = s => /살짝|약간|아주조금|미세하게/.test(s) ? .5 : /완전히?|최대한/.test(s) ? 3 : /많이|훨씬|확|크게/.test(s) ? 2 : 1;
const each = f => cam => { cam.keys = cam.keys.map(k => ({ ...k, ...f(fullKey(k)) })); };
const cap = v => Math.max(-85, Math.min(88, v));
const move = name => cam => { const [a, b] = MOVES[name](fullKey(cam.keys[0])); cam.keys = b ? [{ ...a, at: 0 }, { ...b, at: 1 }] : [{ ...a, at: 0 }]; };
const size = name => (cam, x) => each(k => { const f = framing(k, name, x.aspect, x.who); return { distance: +f.distance.toFixed(2), aim: f.aim }; })(cam);

// [말, 하는 일, 설명]. 위에서부터 먼저 맞춘다. n은 숫자, g는 세기.
const RULES = [
  [/(\d+)(?:mm|밀리미터|밀리|미리)(?:렌즈)?/, (n) => each(() => ({ lens: Math.max(8, Math.min(300, n)) })), n => tr`렌즈 ${n}mm`],
  [/돌리줌|현기증(?:효과)?/, () => move('돌리 줌'), () => tr('돌리 줌')],
  [/크레인업|위로올라가면서|올라가면서|크레인올려/, () => move('크레인 업'), () => tr('크레인 업')],
  [/크레인다운|내려오면서|크레인내려/, () => move('크레인 다운'), () => tr('크레인 다운')],
  [/(?:한바퀴|360도)(?:돌아|돌려|돌면서|회전)?/, () => move('한 바퀴 돌기'), () => tr('한 바퀴 돌기')],
  [/(?:천천히|서서히)?(?:밀고들어가|다가가|푸시인|푸쉬인|돌리인|들어가면서)/, () => move('밀고 들어가기'), () => tr('밀고 들어가기')],
  [/(?:천천히|서서히)?(?:빠져나와|빠지면서|물러나면서|풀백|돌리아웃)/, () => move('빠지기'), () => tr('빠지기')],
  [/고정(?:샷|숏|카메라)?|움직이지(?:마|말고|않게)/, () => cam => { move('고정')(cam); delete cam.handheld; }, () => tr('고정')],
  [/익스트림클로즈업/, () => size('익스트림 클로즈업'), () => tr('익스트림 클로즈업')], [/클로즈업/, () => size('클로즈업'), () => tr('클로즈업')],
  [/미디엄(?:샷|숏)?|상반신/, () => size('미디엄'), () => tr('미디엄 샷')], [/풀샷|풀숏|전신/, () => size('풀샷'), () => tr('풀샷')], [/와이드(?:샷|숏)?|전경/, () => size('와이드'), () => tr('와이드 샷')],
  [/탑뷰|버즈아이|바로위에서|머리위에서/, () => each(() => ({ elevation: 88 })), () => tr('탑뷰')], [/로우앵글/, () => each(() => ({ elevation: -14 })), () => tr('로우앵글')], [/하이앵글/, () => each(() => ({ elevation: 35 })), () => tr('하이앵글')], [/눈높이/, () => each(() => ({ elevation: 2 })), () => tr('눈높이')],
  [/더치앵글|기울여|삐딱하게/, () => each(() => ({ roll: 14 })), () => tr('더치앵글')], [/수평(?:맞춰|으로)|똑바로/, () => each(() => ({ roll: 0 })), () => tr('수평')],
  [/핸드헬드|흔들리게|흔들어/, (n, g) => cam => { cam.handheld = Math.min(2, .6 * g); }, () => tr('핸드헬드')], [/흔들림(?:없이|없애|빼)|안흔들리게/, () => cam => { delete cam.handheld; }, () => tr('흔들림 없음')],
  [/(?:(\d+)도)?(?:위에서|위로|위쪽으로|높게|높이|올려|높여)+/, (n, g) => each(k => ({ elevation: cap(k.elevation + (n || 10 * g)) })), (n, g) => tr`${n || 10 * g}° 더 위에서`],
  [/(?:(\d+)도)?(?:아래에서|밑에서|아래로|낮게|낮춰|내려)+/, (n, g) => each(k => ({ elevation: cap(k.elevation - (n || 10 * g)) })), (n, g) => tr`${n || 10 * g}° 더 아래에서`],
  [/(?:(\d+)도)?왼쪽(?:으로|에서)?/, (n, g) => each(k => ({ azimuth: k.azimuth - (n || 20 * g) })), (n, g) => tr`왼쪽으로 ${n || 20 * g}°`],
  [/(?:(\d+)도)?오른쪽(?:으로|에서)?/, (n, g) => each(k => ({ azimuth: k.azimuth + (n || 20 * g) })), (n, g) => tr`오른쪽으로 ${n || 20 * g}°`],
  [/반대편(?:에서|으로)?|반대쪽(?:에서|으로)?/, () => each(k => ({ azimuth: k.azimuth + 180 })), () => tr('반대편에서')],
  [/(?:가까이|가깝게|당겨|타이트하게)+/, (n, g) => each(k => ({ distance: +(k.distance * .75 ** g).toFixed(2) })), () => tr('더 가까이')], [/(?:멀리|멀게|뒤로|넓게|물러나|빼)+/, (n, g) => each(k => ({ distance: +(k.distance / .75 ** g).toFixed(2) })), () => tr('더 멀리')],
];
const FILL = /카메라(?:를|가|는)?|화면(?:을|이)?|이컷(?:은|을|에서)?|지금컷(?:은|을)?|앵글(?:로|을)?|각도(?:를|로)?|렌즈(?:로|를)?|찍어|보여|보게|보이게|잡아|바꿔|이동(?:해)?|돌아|돌려|가줘|가자|가서|가|와|살짝|약간|아주조금|미세하게|완전히?|최대한|많이|훨씬|확|크게|조금|좀|더|만|그리고|하고|해서|하게|해주세요|해줘요?|해봐|해|주세요|줘요?|주고|줄래|봐|으로|로|에서|서|게|샷|숏|네|음+|어+|자|요/g;

// 영어. 낱말 사이의 빈칸을 남겨 두고 맞춘다. 세기를 뜻하는 말은 규칙보다 먼저 읽고 FILL_EN에서 지운다.
const DEG = '(?:(\\d+) ?(?:degrees?|°) )?(?:to the |from the )?', amountEn = s => /\b(slightly|a little|a bit|a touch|a tad)\b/.test(s) ? .5 : /\b(all the way|completely|as far as possible)\b/.test(s) ? 3 : /\b(much|a lot|way|far)\b/.test(s) ? 2 : 1;
const RULES_EN = [
  [/\b(\d+) ?(?:mm|millimet(?:er|re)s?)\b/, 0], [/\b(?:dolly zoom|vertigo(?: effect)?)\b/, 1], [/\bcrane up\b/, 2], [/\bcrane down\b/, 3], [/\b(?:full orbit|orbit(?: all the way)? around|360(?: degrees?)?)\b/, 4], [/\b(?:push|dolly|move) in\b/, 5], [/\b(?:(?:pull|dolly|move) (?:out|back)|pull away)\b/, 6],
  [/\b(?:static|locked off|hold still|don'?t move|no movement)\b/, 7], [/\bextreme close[- ]?up\b/, 8], [/\bclose[- ]?up\b/, 9], [/\b(?:medium(?: shot)?|waist up)\b/, 10], [/\bfull (?:shot|body)\b/, 11], [/\b(?:wide|establishing)(?: shot)?\b/, 12],
  [/\b(?:top view|overhead|bird'?s?[- ]eye(?: view)?|straight down)\b/, 13], [/\blow angle\b/, 14], [/\bhigh angle\b/, 15], [/\beye level\b/, 16], [/\b(?:dutch(?: angle)?|tilt(?:ed)?)\b/, 17], [/\b(?:level|straighten)\b/, 18], [/\b(?:no shake|without shake|steady)\b/, 20], [/\b(?:hand-?held|shaky)\b/, 19],
  [new RegExp(`${DEG}\\b(?:higher|up|from above)\\b`), 21], [new RegExp(`${DEG}\\b(?:lower|down|from below)\\b`), 22], [/\b(?:(?:from )?the (?:other|opposite) side|reverse angle)\b/, 25], [new RegExp(`${DEG}\\bleft\\b`), 23], [new RegExp(`${DEG}\\bright\\b`), 24], [/\b(?:closer|tighter|nearer)\b/, 26], [/\b(?:farther|further|wider)(?: (?:away|out|back))?\b/, 27],
].map(([re, i]) => [re, ...RULES[i].slice(1)]);
const FILL_EN = /\b(?:slightly|a little|a bit|a touch|a tad|all the way|completely|as far as possible|much|a lot|way|far|the|this|that|it|its|a|an|camera|shot|lens|angle|view|frame|framing|make|go|move|set|use|put|get|shoot|look|turn|orbit|change|switch|give|me|us|with|to|from|on|at|in|of|by|and|then|but|more|please|can|could|would|you|just|now|let'?s|i|want|be|is|slowly|quickly|gently|smoothly|then)\b/g;
function parseEn(text, ctx) {
  const s = text.toLowerCase().replace(/[’‘]/g, "'").replace(/[.,!?~"“”]/g, ' ').replace(/\s+/g, ' ').trim(), is = re => new RegExp(`^(?:please )?(?:${re})(?: please)?$`).test(s);
  if (is('undo(?: that| it)?|take that back|revert(?: that)?')) return { do: 'undo', label: tr('되돌리기') };
  if (is('redo(?: that| it)?')) return { do: 'redo', label: tr('다시 실행') };
  if (is('play|start playing')) return { do: 'play', label: tr('재생') };
  if (is('pause|stop')) return { do: 'pause', label: tr('정지') };
  if (is('(?:go to )?(?:the )?next shot')) return { do: 'next', label: tr('다음 컷') };
  if (is('(?:go to )?(?:the )?previous shot')) return { do: 'prev', label: tr('이전 컷') };
  const go = s.match(/^(?:go to )?shot (?:number )?(\d+)$/); if (go) return { do: 'goto', n: +go[1], label: tr`${go[1]}번 컷` };
  if (is('lock(?: this| the)?(?: shot)?')) return { do: 'lock', label: tr('컷 확정') };
  if (/^(?:note|remember|remind me|later)\b|\bmake a note\b/.test(s)) return { do: 'note', label: tr('노트') };
  return shape(s, RULES_EN, amountEn(s), FILL_EN, ctx);
}
/** 카메라 말. 아는 말을 하나씩 지우고, 뜻 모를 말이 남으면 null. */
function shape(s, rules, g, fill, ctx) {
  let rest = s; const acts = [];
  for (const [re, make, say] of rules) { const m = rest.match(re); if (!m) continue; const n = +(m[1] ?? 0) || 0; acts.push([make(n, g), say(n, g)]); rest = rest.replace(re, '|'); }
  if (!acts.length || rest.replace(fill, '').replace(/[|\s]/g, '')) return null;
  return { do: 'camera', label: acts.map(a => a[1]).join(', '), camera: cam => { cam.keys = cam.keys?.length ? cam.keys : [{ at: 0 }]; for (const [f] of acts) f(cam, ctx); } };
}

export function parse(text, ctx) {
  const s = text.replace(/[\s.,!?~"'“”]/g, '');
  if (!s) return null; if (!/[가-힣]/.test(s) && /[a-z]{2}/i.test(s.replace(/\d+mm/i, ''))) return parseEn(text, ctx);
  if (/^(되돌려|되돌리기|취소해?|원래대로|방금거취소|언두)(줘|해줘|주세요|놔|놔줘)?$/.test(s)) return { do: 'undo', label: tr('되돌리기') };
  if (/^(다시실행|다시적용)(해|해줘)?$/.test(s)) return { do: 'redo', label: tr('다시 실행') };
  if (/^(재생|플레이|틀어)(해|해줘|줘)?$/.test(s)) return { do: 'play', label: tr('재생') };
  if (/^(멈춰|정지|스톱|일시정지)(줘|해|해줘)?$/.test(s)) return { do: 'pause', label: tr('정지') };
  if (/^다음컷(으로)?(가|가줘|보여줘)?$/.test(s)) return { do: 'next', label: tr('다음 컷') };
  if (/^(이전|앞)컷(으로)?(가|가줘|보여줘)?$/.test(s)) return { do: 'prev', label: tr('이전 컷') };
  const go = s.match(/^(\d+)번?(?:째)?컷(으로)?(가|가줘|보여줘)?$/); if (go) return { do: 'goto', n: +go[1], label: tr`${go[1]}번 컷` };
  if (/^(이컷)?확정(해|해줘|할게)?$/.test(s)) return { do: 'lock', label: tr('컷 확정') };
  if (/나중에|메모|노트(로|에)?남|기억해/.test(s)) return { do: 'note', label: tr('노트') };
  return shape(s, RULES, amount(s), FILL, ctx);
}
