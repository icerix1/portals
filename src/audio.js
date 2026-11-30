// Sound effects synthesized with WebAudio (no external files).
let ctx = null;
let master = null;

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = 0.35;
  master.connect(ctx.destination);
}

function tone(freq, dur, type = 'sine', vol = 0.5, slideTo = null, delay = 0) {
  if (!ctx) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise(dur, vol = 0.5, cutoff = 2000) {
  if (!ctx) return;
  const t = ctx.currentTime;
  const len = Math.floor(ctx.sampleRate * dur);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = cutoff;
  const g = ctx.createGain();
  g.gain.value = vol;
  src.connect(f).connect(g).connect(master);
  src.start(t);
}

export const sfx = {
  rifle() { tone(520, 0.08, 'square', 0.25, 140); noise(0.05, 0.25, 5000); },
  shotgun() { noise(0.28, 0.9, 1400); tone(140, 0.2, 'sawtooth', 0.4, 50); },
  empty() { tone(900, 0.03, 'square', 0.15); },
  reload() { tone(300, 0.06, 'square', 0.2); tone(450, 0.06, 'square', 0.2, null, 0.12); },
  portal(i) { tone(i ? 520 : 330, 0.3, 'sine', 0.4, i ? 1040 : 660); },
  portalFail() { tone(160, 0.15, 'sawtooth', 0.25, 90); },
  teleport() { tone(900, 0.18, 'sine', 0.3, 200); noise(0.12, 0.2, 800); },
  hit() { tone(1300, 0.04, 'square', 0.15); },
  launch() { tone(180, 0.18, 'sine', 0.5, 70); noise(0.08, 0.3, 900); },
  bounce() { tone(260, 0.05, 'triangle', 0.18, 180); },
  boom() { noise(0.6, 1.0, 700); tone(90, 0.5, 'sawtooth', 0.6, 30); },
  rail() { tone(1800, 0.35, 'sawtooth', 0.35, 120); noise(0.15, 0.4, 6000); },
  warn() { tone(660, 0.12, 'square', 0.25); tone(660, 0.12, 'square', 0.25, null, 0.2); tone(660, 0.12, 'square', 0.25, null, 0.4); },
  event() { tone(220, 0.5, 'sawtooth', 0.3, 660); },
  eventEnd() { tone(660, 0.3, 'sine', 0.25, 330); },
  botShot() { tone(380, 0.09, 'square', 0.2, 110); noise(0.05, 0.2, 3500); },
  count() { tone(520, 0.1, 'square', 0.22); },
  go() { tone(780, 0.35, 'square', 0.28, 1040); },
  win() { tone(440, 0.15, 'square', 0.3); tone(554, 0.15, 'square', 0.3, null, 0.16); tone(660, 0.15, 'square', 0.3, null, 0.32); tone(880, 0.5, 'square', 0.3, null, 0.48); },
  kill() { tone(220, 0.25, 'sawtooth', 0.35, 55); noise(0.2, 0.4, 900); },
  hurt() { tone(110, 0.2, 'sawtooth', 0.5, 70); },
  pickup() { tone(660, 0.08, 'sine', 0.3); tone(990, 0.12, 'sine', 0.3, null, 0.08); },
  death() { tone(300, 1.0, 'sawtooth', 0.5, 40); },
};
