// 格闘ゲームの音 (WebAudio で作る。音のファイルは無い)。効果音と、短くくり返す BGM。
let ac = null, master = null, bgmTimer = null, bgmOn = false, step = 0, nextT = 0;
const ctx = () => {
  if (!ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); master = ac.createGain(); master.gain.value = 0.5; master.connect(ac.destination); } catch (e) { ac = null; } }
  if (ac && ac.state === 'suspended') ac.resume().catch(() => {});
  return ac;
};
export const wake = () => { ctx(); };
export const audioOn = () => !!ac && ac.state === 'running';
let noiseBuf = null;
const noise = (c) => { if (!noiseBuf) { noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; } const s = c.createBufferSource(); s.buffer = noiseBuf; return s; };
const env = (c, g, t0, a, d, peak, end = 0.0001) => { g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(peak, t0 + a); g.gain.exponentialRampToValueAtTime(end, t0 + a + d); };
function tone(type, f0, f1, dur, vol, at = 0, dest) {
  const c = ctx(); if (!c) return; const t = c.currentTime + at, o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  env(c, g, t, 0.005, dur, vol); o.connect(g); g.connect(dest || master); o.start(t); o.stop(t + dur + 0.05);
}
function burst(freq, q, dur, vol, at = 0, type = 'bandpass', sweepTo = null, dest) {
  const c = ctx(); if (!c) return; const t = c.currentTime + at, n = noise(c), f = c.createBiquadFilter(), g = c.createGain();
  f.type = type; f.frequency.setValueAtTime(freq, t); if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur); f.Q.value = q;
  env(c, g, t, 0.004, dur, vol); n.connect(f); f.connect(g); g.connect(dest || master); n.start(t); n.stop(t + dur + 0.05);
}
export const SND = {
  swing1: () => burst(1800, 1.2, 0.09, 0.22, 0, 'bandpass', 900),
  swing2: () => burst(1200, 1.0, 0.14, 0.3, 0, 'bandpass', 500),
  hit: (big) => { burst(2400, 0.8, 0.07, 0.5); tone('sine', big ? 150 : 200, 50, 0.16, big ? 0.7 : 0.45); if (big) burst(500, 0.6, 0.18, 0.4); },
  block: () => { burst(3000, 3, 0.05, 0.3); tone('square', 700, 500, 0.06, 0.12); },
  hado: () => { tone('sawtooth', 220, 900, 0.35, 0.18); tone('sine', 110, 440, 0.4, 0.25); burst(800, 0.5, 0.4, 0.2, 0, 'bandpass', 3000); },
  sho: () => { tone('sawtooth', 160, 900, 0.5, 0.2); burst(600, 0.6, 0.5, 0.3, 0, 'bandpass', 2500); },
  jump: () => burst(700, 0.8, 0.1, 0.12, 0, 'bandpass', 1500),
  land: () => { tone('sine', 120, 60, 0.1, 0.3); burst(300, 0.5, 0.06, 0.2); },
  down: () => { tone('sine', 90, 40, 0.3, 0.6); burst(250, 0.5, 0.25, 0.4, 0, 'lowpass'); },
  round: () => { tone('triangle', 523, 523, 0.18, 0.3); tone('triangle', 659, 659, 0.18, 0.3, 0.15); },
  fight: () => { tone('sawtooth', 392, 392, 0.12, 0.25); tone('sawtooth', 784, 784, 0.35, 0.3, 0.1); burst(2500, 0.5, 0.3, 0.2, 0.1); },
  ko: () => { tone('sine', 82, 70, 1.4, 0.8); tone('sine', 164, 140, 1.2, 0.4); burst(1200, 0.4, 0.9, 0.35, 0, 'bandpass', 300); },
  win: () => { [523, 659, 784, 1047].forEach((f, i) => tone('square', f, f, 0.22, 0.16, i * 0.14)); },
  lose: () => { [392, 349, 311, 262].forEach((f, i) => tone('triangle', f, f * 0.98, 0.3, 0.25, i * 0.2)); },
  clash: () => { burst(3500, 2, 0.15, 0.3); tone('triangle', 900, 300, 0.2, 0.2); },
  tick: () => tone('square', 1000, 1000, 0.04, 0.08),
  ok: () => tone('triangle', 880, 1175, 0.1, 0.2),
};
export const play = (n, a) => { try { SND[n] && SND[n](a); } catch (e) { /* 音が出せない */ } };

// BGM: 4 小節 (16 拍) の、短調のベースとドラムとリード。tempo 138
const BASS = [55, 55, 82.4, 55, 65.4, 65.4, 98, 65.4, 73.4, 73.4, 110, 73.4, 61.7, 61.7, 92.5, 82.4];
const LEAD = [0, 0, 440, 0, 523, 0, 659, 0, 587, 0, 523, 0, 494, 0, 440, 392, 0, 0, 440, 0, 523, 0, 659, 784, 740, 0, 659, 0, 587, 0, 523, 494];
function sched() {
  const c = ac; if (!c || !bgmOn) return;
  const sp = 60 / 138 / 2;   // 8 分音符
  while (nextT < c.currentTime + 0.4) {
    const i = step % 32, t = nextT - c.currentTime;
    if (i % 2 === 0) tone('sawtooth', BASS[(i / 2) % 16], BASS[(i / 2) % 16], sp * 1.7, 0.07, Math.max(0, t));
    if (i % 4 === 0) { tone('sine', 120, 45, 0.14, 0.4, Math.max(0, t)); }
    if (i % 8 === 4) burst(1800, 0.7, 0.12, 0.18, Math.max(0, t), 'bandpass');
    if (i % 2 === 1) burst(7000, 0.7, 0.03, 0.05, Math.max(0, t), 'highpass');
    if (LEAD[i]) tone('square', LEAD[i], LEAD[i], sp * 1.6, 0.045, Math.max(0, t));
    nextT += sp; step++;
  }
}
export function bgm(on) {
  bgmOn = !!on;
  if (!on) { clearInterval(bgmTimer); bgmTimer = null; return; }
  const c = ctx(); if (!c || bgmTimer) return;
  step = 0; nextT = c.currentTime + 0.1; bgmTimer = setInterval(sched, 120);
}
