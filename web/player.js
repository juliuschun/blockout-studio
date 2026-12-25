// 소리 재생. 소리 파일(16비트 WAV)을 몇 초씩 잘라 받아 Web Audio 시계에 예약한다.
// audio 태그는 재생 중에 위치를 옮기면 Mac(WebKit)에서 멈춘 채 돌아오지 않는 일이 있어 쓰지 않는다.
import { tr } from './lang.js';
const LONG = 4, AHEAD = 6, KEEP = 12; // 한 조각의 길이, 미리 예약할 길이(초), 파일마다 들고 있을 조각 수
let ctx = null, out = null, meter = null;
/** 사용자가 재생을 누른 순간에 부른다. 브라우저는 그때만 소리를 켜 준다. */
export function wake() {
  if (!ctx) { ctx = new AudioContext({ sampleRate: 48000 }); out = ctx.createGain(); meter = ctx.createAnalyser(); meter.fftSize = 2048; out.connect(meter); meter.connect(ctx.destination); }
  return ctx.state === 'running' ? Promise.resolve() : ctx.resume();
}
export const awake = () => ctx?.state === 'running';

const files = new Map();
async function bytes(url, a, b) { const r = await fetch(url, { headers: { Range: `bytes=${a}-${b}` } }); if (!r.ok) throw new Error(r.status === 404 ? tr('파일이 없습니다') : tr`읽기 실패 ${r.status}`); const d = await r.arrayBuffer(); return r.status === 206 ? d : d.slice(a, b + 1); }
async function header(url) {
  const v = new DataView(await bytes(url, 0, 4095)), tag = p => String.fromCharCode(...new Uint8Array(v.buffer, p, 4)); if (tag(0) !== 'RIFF') throw new Error(tr('WAV 파일이 아닙니다'));
  let p = 12, f = null; while (p + 8 <= v.byteLength) { const n = v.getUint32(p + 4, true); if (tag(p) === 'fmt ') f = { ch: v.getUint16(p + 10, true), rate: v.getUint32(p + 12, true), bits: v.getUint16(p + 22, true) }; if (tag(p) === 'data') { if (f?.bits !== 16) break; return { ...f, at: p + 8, frames: Math.floor(n / f.ch / 2) }; } p += 8 + n + (n & 1); }
  throw new Error(tr('읽을 수 없는 소리 형식입니다'));
}
/** 파일의 k번째 조각. 끝을 지났으면 null. */
async function piece(url, k) {
  let f = files.get(url); if (!f) { f = { head: header(url), got: new Map() }; files.set(url, f); f.head.catch(() => files.delete(url)); }
  if (f.got.has(k)) { const p = f.got.get(k); f.got.delete(k); f.got.set(k, p); return p; }
  const p = (async () => {
    const h = await f.head, n = LONG * h.rate, a = k * n, len = Math.min(n, h.frames - a); if (len <= 0) return null;
    const w = h.ch * 2, d = new Int16Array(await bytes(url, h.at + a * w, h.at + (a + len) * w - 1)), b = ctx.createBuffer(h.ch, len, h.rate);
    for (let c = 0; c < h.ch; c++) { const o = b.getChannelData(c); for (let i = 0, j = c; i < len; i++, j += h.ch) o[i] = d[j] / 32768; } return b;
  })();
  f.got.set(k, p); p.catch(() => f.got.delete(k)); while (f.got.size > KEEP) f.got.delete(f.got.keys().next().value); return p;
}

/** 소리 하나. follow를 매 프레임 부르면 그 시각을 따라 소리를 낸다. */
export class Sound {
  constructor(url, fail) { this.url = url; this.fail = fail; this.run = null; }
  /** 곧 쓸 조각을 미리 받아 둔다. */
  ready(want) { if (ctx) piece(this.url, Math.floor(Math.max(0, want) / LONG)).catch(e => this.fail(e)); }
  /** 지금 나고 있어야 할 파일 안의 위치(초). */
  pos() { const r = this.run; return r && r.from + (ctx.currentTime - r.when) * r.rate; }
  follow(want, rate, gain, end) {
    if (!awake()) return; let r = this.run;
    if (r && (r.rate !== rate || r.end !== end || Math.abs(this.pos() - want) > .08)) { this.stop(); r = null; } // 그림이 밀린 만큼 다시 맞춘다
    if (!r) { const g = ctx.createGain(); g.connect(out); r = this.run = { from: want, when: ctx.currentTime, rate, end, g, next: Math.floor(want / LONG), nodes: new Set() }; }
    r.g.gain.value = gain; while (r.next * LONG < Math.min(end, want + AHEAD)) this.plan(r, r.next++);
  }
  async plan(r, k) {
    let b; try { b = await piece(this.url, k); } catch (e) { return this.fail(e); } if (!b || this.run !== r) return;
    const now = ctx.currentTime + .005, a = k * LONG, begin = r.when + (a - r.from) / r.rate, late = Math.max(0, now - begin), skip = late * r.rate, len = Math.min(b.duration, r.end - a) - skip; if (len <= 0) return;
    const n = ctx.createBufferSource(); n.buffer = b; n.playbackRate.value = r.rate; n.connect(r.g); n.start(begin + late, skip, len); r.nodes.add(n); n.onended = () => r.nodes.delete(n);
  }
  stop() { const r = this.run; if (!r) return; this.run = null; r.g.gain.setTargetAtTime(0, ctx.currentTime, .004); for (const n of r.nodes) try { n.stop(ctx.currentTime + .03); } catch {} setTimeout(() => r.g.disconnect(), 80); }
}
/** 지금 스피커로 나가는 소리의 크기(0~1). 시험할 때 쓴다. */
export function level() { if (!meter) return 0; const d = new Float32Array(meter.fftSize); meter.getFloatTimeDomainData(d); return d.reduce((m, v) => Math.max(m, Math.abs(v)), 0); }
export const state = () => ctx?.state ?? 'none';
