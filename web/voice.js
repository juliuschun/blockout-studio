// 녹음과 받아쓰기. OpenAI API, 이 Mac의 whisper.cpp, 브라우저 기능 가운데 고른 것을 쓴다(노트 탭의 받아쓰기).
import { LANG, tr } from './lang.js';
import { S, call } from './store.js';
import { h, toast } from './app.js';
import { draw } from './connect.js';
import { btn, row } from './ui.js';
const SR = window.SpeechRecognition ?? window.webkitSpeechRecognition;
export const canRecord = () => !!navigator.mediaDevices?.getUserMedia && !!window.MediaRecorder;
export const engine = () => { const u = S.voice?.use; return u && u !== 'browser' ? u : SR && (u === 'browser' || localStorage.getItem('browser-voice') === 'yes') ? 'browser' : null; };
export const browserVoice = () => !!SR;
export const allowBrowser = () => localStorage.setItem('browser-voice', 'yes');
const dataURL = b => new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); });

/** 녹음을 시작한다. stop()은 { segments:[{from,to,text}], text, audio }를 돌려준다. */
export async function record(onText = () => {}, split = false) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true }), type = ['audio/webm;codecs=opus', 'audio/mp4'].find(t => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(stream, type ? { mimeType: type } : {}), chunks = [], began = performance.now(), heard = []; let sr = null, on = true, from = 0;
  rec.ondataavailable = e => e.data.size && chunks.push(e.data); rec.start(500);
  if (engine() === 'browser') {
    sr = new SR(); sr.lang = LANG === 'en' ? 'en-US' : 'ko-KR'; sr.continuous = true; sr.interimResults = true;
    sr.onspeechstart = () => { from = (performance.now() - began) / 1000; };
    sr.onresult = e => { for (let i = e.resultIndex; i < e.results.length; i++) { const r = e.results[i], now = (performance.now() - began) / 1000; if (r.isFinal) { heard.push({ from: from || Math.max(0, now - 2), to: now, text: r[0].transcript.trim() }); from = 0; } else { from ||= Math.max(0, now - .8); onText(r[0].transcript); } } };
    sr.onend = () => { if (on) try { sr.start(); } catch { /* 이미 시작됨 */ } }; sr.start();
  }
  return { async stop() {
    on = false; const done = new Promise(ok => rec.onstop = ok); rec.stop(); if (sr) { sr.stop(); await new Promise(ok => { sr.onend = ok; setTimeout(ok, 1500); }); } await done; stream.getTracks().forEach(t => t.stop());
    const blob = new Blob(chunks, { type: rec.mimeType }); let segments = heard.filter(x => x.text), error = null;
    if (['openai', 'whisper'].includes(engine())) try { segments = (await call(split ? '/api/transcribe/split' : '/api/transcribe', blob)).segments; } catch (e) { error = e.message; }
    return { segments, text: segments.map(s => s.text).join(' ').trim(), audio: blob.size < 12e6 ? await dataURL(blob) : null, error };
  } };
}

const set = async (body, say) => { S.voice = await call('/api/voice', body); if (say) toast(say); draw(); };
/** AI 연결 창: 받아쓰기 방식 고르기와 OpenAI 키. 키는 서버가 Mac의 키체인에 넣고 다시 돌려주지 않는다. */
export function voiceSetup() {
  const v = S.voice ?? {}, now = engine(), key = h('input', { type: 'password', autocomplete: 'off', spellcheck: false, 'aria-label': tr('OpenAI API 키'), placeholder: v.openai ? tr('새 OpenAI API 키로 바꾸기') : tr('OpenAI API 키 (sk-…)') }), one = (id, name, about, ok) => h('button', { class: 'item', 'aria-pressed': now === id, disabled: !ok, onclick: () => set({ use: id }).catch(e => toast(e.message, true)) }, h('span', { class: 'grow' }, name), h('small', {}, about));
  return h('div', { class: 'link' }, h('div', { class: 'list' }, one('openai', 'OpenAI API', v.openai ? tr('1분에 약 0.0045달러') : tr('키가 필요함'), v.openai), one('whisper', tr('이 Mac 안에서'), v.whisper ? tr('밖으로 안 나감') : tr('./setup --voice 필요'), v.whisper), one('browser', tr('브라우저 기능'), SR ? tr('외부로 보낼 수 있음') : tr('이 화면에는 없음'), !!SR)),
    h('form', { class: 'row', onsubmit: e => e.preventDefault() }, key, btn(tr('키 저장'), async () => { const k = key.value.trim(); if (!k) return key.focus(); key.value = ''; await set({ key: k }, tr('OpenAI 받아쓰기를 연결했습니다')); }), v.openai && btn(tr('키 지우기'), () => set({ forget: true }, tr('키를 지웠습니다')), { class: 'del' })), h('p', {}, tr('키는 이 Mac의 키체인에만 저장됩니다. OpenAI를 고르면 녹음이 OpenAI로 전송되고 그 계정에 요금이 붙습니다. 채팅과 장면 수정은 지금처럼 로그인된 Claude와 Codex가 합니다.')));
}
