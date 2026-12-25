// AI 연결 창. 설치와 로그인은 공식 프로그램이 하고, 여기서는 시작하고 상태만 보여 준다(server/connect.py).
import { relay, tr } from './lang.js';
import { $, guard, h, header, toast } from './app.js';
import { S, call } from './store.js';
import { icon } from './icons.js';
import { renderPanel } from './panels.js';
import { voiceSetup } from './voice.js';

const WHO = {
  claude: ['Claude', tr('Claude 구독(Pro, Max, Team 등)이 필요합니다. 무료 플랜으로는 쓸 수 없습니다.'), 'Claude Code', tr('Claude 계정으로 로그인')],
  codex: ['ChatGPT', tr('ChatGPT 계정의 Codex 사용량을 씁니다.'), 'Codex', tr('ChatGPT로 로그인')] };
let ai = null, timer = 0, sure = null; const dlg = () => $('ai-dlg'), act = (id, what, how) => guard(async () => { ai = await call('/api/connect', { id, do: what, how }); draw(); watch(); });
export async function connectAI() { if (dlg().open) return dlg().close(); ai = null; draw(); dlg().showModal(); await look(true); }
async function look(fresh) { ai = await call('/api/connect', { fresh }); draw(); watch(); }
/** 설치나 로그인이 도는 동안만 1.5초마다 상태를 본다. */
function watch() {
  clearTimeout(timer); if (!ai.some(a => a.doing)) return;
  timer = setTimeout(guard(async () => { const before = ai; ai = await call('/api/connect', {}); for (const a of ai) { const b = before.find(x => x.id === a.id); if (b.doing && !a.doing && !a.error) { if (b.doing === 'login' && a.signed) { toast(tr`${WHO[a.id][0]}에 연결했습니다`); await refresh(a.id); } if (b.doing === 'install' && a.installed) { toast(tr('설치했습니다. 이제 로그인해 주세요')); await refresh(); } } } draw(); watch(); }), 1500);
}
/** 지금 고른 AI가 로그인 전이면 방금 로그인한 쪽으로 바꾼다. */
async function refresh(id) { const s = await call('/api/state'); S.editors = s.editors; S.editor = s.editor; if (id && !ai.find(a => a.id === S.editor)?.signed) await call('/api/editor', { editor: S.editor = id }); header(); renderPanel(); }
function card(a) {
  const [name, about, program, login] = WHO[a.id], now = a.doing === 'install' ? tr`${program} 설치 중입니다. 1~2분 걸릴 수 있습니다.` : a.doing === 'login' ? tr('브라우저에 열린 창에서 로그인을 끝내 주세요. 끝나면 여기가 저절로 바뀝니다.') : a.signed ? tr('연결됨') : a.installed ? tr('로그인이 필요합니다') : tr`아직 설치되지 않았습니다. ${name}가 만든 공식 프로그램 ${program}을 받아 설치합니다.`;
  return h('section', { class: 'link', 'data-ai': a.id }, h('div', { class: 'row' }, h('b', { class: 'grow' }, name), a.signed && !a.doing && h('span', { class: 'on' }, icon('check', 14), tr('연결됨'))), !(a.signed && !a.doing) && h('p', {}, now), !a.signed && !a.doing && h('p', {}, about), a.error && h('p', { class: 'warn' }, relay(a.error)),
    h('div', { class: 'row' }, a.doing ? [a.url && h('a', { class: 'button', href: a.url, target: '_blank', rel: 'noreferrer' }, tr('창이 안 열리면 누르기')), h('button', { onclick: act(a.id, 'stop') }, tr('그만두기'))] : !a.installed ? h('button', { class: 'main', onclick: act(a.id, 'install') }, tr('설치하기'))
      : a.signed ? (sure === a.id ? [h('p', {}, tr`이 Mac의 ${program}도 함께 로그아웃됩니다.`), h('button', { class: 'del', onclick: e => { sure = null; act(a.id, 'logout')(e); } }, tr('로그아웃하기')), h('button', { onclick: () => { sure = null; draw(); } }, tr('취소'))] : h('button', { class: 'ghost', onclick: () => { sure = a.id; draw(); } }, tr('로그아웃'))) : [h('button', { class: 'main', onclick: act(a.id, 'login') }, login), a.id === 'claude' && h('button', { onclick: act(a.id, 'login', 'api'), title: tr('구독 없이 Anthropic Console 계정에 쓴 만큼 냅니다') }, tr('쓴 만큼 내는 계정으로'))]));
}
export function draw() {
  if (!dlg()) return; const typed = dlg().querySelector('input[type=password]')?.value;
  dlg().replaceChildren(h('header', {}, h('h2', {}, tr('AI 연결')), h('span', { class: 'grow' }), h('button', { class: 'ghost sq', onclick: () => dlg().close(), 'aria-label': tr('닫기') }, icon('x'))), h('div', { class: 'body' },
    h('h3', {}, tr('채팅과 장면 수정')), h('p', {}, tr('하나만 연결해도 됩니다. 로그인은 Claude와 ChatGPT의 공식 창에서 하고, 스튜디오는 비밀번호나 로그인 정보를 받지 않습니다.')), ...(ai ? ai.map(card) : [h('p', {}, tr('확인하고 있습니다…'))]),
    h('h3', {}, tr('말하기 받아쓰기')), voiceSetup()));
  if (typed) dlg().querySelector('input[type=password]').value = typed;
}
