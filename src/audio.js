// All sound is synthesized with WebAudio: effects and a generated music loop.
// Nothing is loaded from files.
let ctx = null;
let master = null, sfxBus = null, musicBus = null, delay = null;
const vol = { sfx: 0.8, music: 0.5 };

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14; comp.ratio.value = 5;
  master = ctx.createGain();
  master.gain.value = 0.5;
  master.connect(comp).connect(ctx.destination);
  sfxBus = ctx.createGain();
  musicBus = ctx.createGain();
  sfxBus.connect(master);
  musicBus.connect(master);
  // A feedback echo the music lead is sent to.
  delay = ctx.createDelay(1);
  delay.delayTime.value = 60 / 90 * 0.75; // a dotted eighth of the lobby tempo
  const fb = ctx.createGain();
  fb.gain.value = 0.35;
  delay.connect(fb).connect(delay);
  delay.connect(musicBus);
  setVolume('sfx', vol.sfx);
  setVolume('music', vol.music);
  music.start();
}

export function setVolume(kind, v) {
  vol[kind] = v;
  if (!ctx) return;
  (kind === 'sfx' ? sfxBus : musicBus).gain.value = kind === 'sfx' ? v : v * 0.55;
}

// `at` is a delay in seconds, or an absolute AudioContext time when `abs` is set.
function when(at, abs) { return abs ? at : ctx.currentTime + at; }

function tone(freq, dur, type = 'sine', gain = 0.5, slideTo = null, at = 0, o = {}) {
  if (!ctx) return;
  const t = when(at, o.abs);
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + (o.attack || 0.006));
  g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
  let node = osc;
  if (o.cutoff) {
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = o.cutoff; f.Q.value = 4;
    osc.connect(f); node = f;
  }
  node.connect(g).connect(o.out || route || sfxBus);
  osc.start(t);
  osc.stop(t + dur + 0.03);
}

let noiseBuf = null;
function noise(dur, gain = 0.5, cutoff = 2000, at = 0, o = {}) {
  if (!ctx) return;
  if (!noiseBuf) {
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const t = when(at, o.abs);
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  src.loop = true;
  const f = ctx.createBiquadFilter();
  f.type = o.hp ? 'highpass' : 'lowpass'; f.frequency.value = cutoff;
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
  src.connect(f).connect(g).connect(o.out || route || sfxBus);
  src.start(t, Math.random() * 0.5);
  src.stop(t + dur + 0.03);
}
const HP = { hp: true };

// ---------- Positional sound ----------
// Sounds played through sfxAt get quieter with distance and pan left or right
// depending on where they are relative to the listener.
let route = null;
const ear = { x: 0, y: 0, z: 0, yaw: 0 };
export function setListener(x, y, z, yaw) { ear.x = x; ear.y = y; ear.z = z; ear.yaw = yaw; }
export function sfxAt(name, pos, ...args) {
  if (!ctx || !sfx[name]) return;
  const dx = pos.x - ear.x, dy = pos.y - ear.y, dz = pos.z - ear.z;
  const d = Math.hypot(dx, dy, dz);
  const g = ctx.createGain();
  g.gain.value = Math.min(1, 1 / (1 + Math.pow(d / 10, 1.5)));
  let last = g;
  if (ctx.createStereoPanner) {
    const p = ctx.createStereoPanner();
    // the listener's right is (cos yaw, -sin yaw) on the ground plane
    p.pan.value = d > 0.6 ? Math.max(-0.92, Math.min(0.92, (dx * Math.cos(ear.yaw) - dz * Math.sin(ear.yaw)) / d)) : 0;
    g.connect(p);
    last = p;
  }
  last.connect(sfxBus);
  route = g;
  try { sfx[name](...args); } finally { route = null; }
  setTimeout(() => last.disconnect(), 3000);
}

export const sfx = {
  // weapons
  pistol() { tone(700, 0.07, 'square', 0.3, 160); noise(0.06, 0.35, 4200); },
  rifle() { tone(520, 0.08, 'square', 0.25, 140); noise(0.05, 0.25, 5000); },
  shotgun() { noise(0.3, 0.9, 1400); tone(140, 0.2, 'sawtooth', 0.4, 50); },
  bouncer() { tone(880, 0.09, 'triangle', 0.3, 300); noise(0.04, 0.2, 4200); },
  minigun() { tone(300, 0.04, 'square', 0.16, 120); noise(0.035, 0.22, 3800); },
  flame() { noise(0.09, 0.3, 1100 + Math.random() * 500); },
  blink() { tone(1500, 0.14, 'sine', 0.3, 400); noise(0.08, 0.2, 5000, 0, HP); },
  barrier() { tone(260, 0.5, 'sine', 0.3, 520); tone(390, 0.5, 'sine', 0.2, 780); },
  mend() { [523, 659, 784].forEach((f, i) => tone(f, 0.16, 'sine', 0.25, null, i * 0.08)); },
  launch() { tone(180, 0.18, 'sine', 0.5, 70); noise(0.08, 0.3, 900); },
  rail() { tone(1800, 0.35, 'sawtooth', 0.35, 120); noise(0.15, 0.4, 6000); },
  bounce() { tone(260, 0.05, 'triangle', 0.18, 180); },
  boom() { noise(0.7, 1.0, 700); tone(90, 0.5, 'sawtooth', 0.6, 30); },
  empty() { tone(1100, 0.025, 'square', 0.15); noise(0.02, 0.15, 3000, 0, HP); },
  // reload stages
  magOut() { noise(0.05, 0.3, 2500, 0, HP); tone(320, 0.05, 'square', 0.14, 220); },
  magIn() { noise(0.04, 0.35, 1800); tone(180, 0.07, 'square', 0.22, 120); tone(520, 0.03, 'square', 0.12, null, 0.05); },
  rack() { noise(0.05, 0.3, 3200, 0, HP); noise(0.06, 0.32, 2200, 0.1, HP); tone(240, 0.04, 'square', 0.14, null, 0.1); },
  shell() { tone(420, 0.04, 'triangle', 0.22, 300); noise(0.03, 0.2, 2600); },
  pump() { noise(0.07, 0.35, 1500); noise(0.07, 0.35, 2100, 0.13); },
  swap() { noise(0.05, 0.2, 2600, 0, HP); tone(260, 0.04, 'triangle', 0.12); },
  swing() { noise(0.09, 0.22, 1800, 0, HP); },
  punch() { noise(0.07, 0.6, 600); tone(150, 0.1, 'sine', 0.5, 60); },
  // movement
  jet() { noise(0.1, 0.13, 900); },
  step() { noise(0.045, 0.16, 520 + Math.random() * 180); },
  jump() { noise(0.08, 0.16, 900); tone(160, 0.09, 'sine', 0.12, 240); },
  land() { noise(0.1, 0.3, 380); tone(80, 0.1, 'sine', 0.25, 50); },
  botStep() { noise(0.05, 0.3, 420 + Math.random() * 160); },
  casing() { tone(2600 + Math.random() * 900, 0.03, 'triangle', 0.05); },
  // abilities
  dash() { noise(0.18, 0.45, 2400, 0, HP); tone(300, 0.16, 'sawtooth', 0.2, 900); },
  shockwave() { noise(0.4, 0.8, 500); tone(160, 0.4, 'sine', 0.6, 40); },
  cloak() { tone(1200, 0.4, 'sine', 0.2, 300); },
  recall() { tone(300, 0.3, 'triangle', 0.3, 1200); tone(1200, 0.2, 'triangle', 0.2, 300, 0.15); },
  skill() { [523, 698, 880].forEach((f, i) => tone(f, 0.1, 'square', 0.2, null, i * 0.07)); },
  // portals
  portal(i) { tone(i ? 520 : 330, 0.3, 'sine', 0.4, i ? 1040 : 660); },
  portalFail() { tone(160, 0.15, 'sawtooth', 0.25, 90); },
  teleport() { tone(900, 0.18, 'sine', 0.3, 200); noise(0.12, 0.2, 800); },
  // combat feedback
  hit() { tone(1300, 0.04, 'square', 0.15); },
  botShot() { tone(380, 0.09, 'square', 0.2, 110); noise(0.05, 0.2, 3500); },
  kill() { tone(220, 0.25, 'sawtooth', 0.35, 55); noise(0.2, 0.4, 900); },
  hurt() { tone(110, 0.2, 'sawtooth', 0.5, 70); },
  death() { tone(300, 1.0, 'sawtooth', 0.5, 40); },
  heartbeat() { tone(58, 0.12, 'sine', 0.6, 40); tone(52, 0.14, 'sine', 0.45, 36, 0.17); },
  // pickups
  power() { [392, 523, 659, 784, 1046].forEach((f, i) => tone(f, 0.12, 'triangle', 0.26, null, i * 0.06)); },
  pickup() { tone(660, 0.08, 'sine', 0.3); tone(990, 0.12, 'sine', 0.3, null, 0.08); },
  weaponPickup() { noise(0.05, 0.25, 2000); [330, 495, 660].forEach((f, i) => tone(f, i === 2 ? 0.14 : 0.07, 'square', 0.18, null, i * 0.07)); },
  // match flow
  count() { tone(520, 0.1, 'square', 0.22); },
  go() { tone(780, 0.35, 'square', 0.28, 1040); },
  win() { [440, 554, 660, 880].forEach((f, i) => tone(f, i === 3 ? 0.5 : 0.15, 'square', 0.3, null, i * 0.16)); },
  roundWon() { tone(523, 0.12, 'triangle', 0.3); tone(784, 0.3, 'triangle', 0.3, null, 0.12); },
  warn() { [0, 0.2, 0.4].forEach((d) => tone(660, 0.12, 'square', 0.25, null, d)); },
  event() { tone(220, 0.5, 'sawtooth', 0.3, 660); },
  thunder() { noise(0.5, 0.9, 1200); tone(70, 0.5, 'sawtooth', 0.5, 28); noise(0.06, 0.6, 7000, 0, HP); },
  shift() { tone(70, 1.4, 'sawtooth', 0.3, 110); noise(1.2, 0.25, 420); },
  eventEnd() { tone(660, 0.3, 'sine', 0.25, 330); },
  // interface
  uiHover() { tone(1400, 0.02, 'sine', 0.05); },
  uiClick() { tone(520, 0.05, 'square', 0.14, 760); },
  uiStart() { tone(330, 0.1, 'square', 0.22); tone(660, 0.25, 'square', 0.24, 990, 0.1); },
};

// ---------- Music ----------
// Two compositions scored like a modern shooter rather than a chiptune:
// filtered, detuned synth voices, a distorted bass and guitar bus, big drums
// and a reverb. One step sequencer plays both.
//   LOBBY  - 90 bpm, D minor: a dark string pad and drone, a muted ticking
//            pulse, low war drums and a sparse piano motif.
//   BATTLE - 136 bpm, E minor: a driving distorted riff, heavy kick and snare,
//            a string ostinato and a brass theme, in a 16 bar A/B form with
//            tom fills. Three intensities: `calm` (between rounds), `fight`
//            and `tense` (low health). Tracks change on the next beat.
const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);
let verb = null, drive = null;

function musicFx() {
  // Reverb: a generated impulse, a couple of seconds of decaying noise.
  const len = Math.floor(ctx.sampleRate * 2.6), imp = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = imp.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
  }
  const conv = ctx.createConvolver();
  conv.buffer = imp;
  verb = ctx.createGain();
  const wet = ctx.createGain();
  wet.gain.value = 0.9;
  verb.connect(conv).connect(wet).connect(musicBus);
  // Distortion bus for the bass and guitars.
  const shaper = ctx.createWaveShaper(), curve = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; curve[i] = Math.tanh(x * 5); }
  shaper.curve = curve; shaper.oversample = '2x';
  const tame = ctx.createBiquadFilter();
  tame.type = 'lowpass'; tame.frequency.value = 3400;
  const out = ctx.createGain();
  out.gain.value = 0.2;
  drive = ctx.createGain();
  drive.connect(shaper).connect(tame).connect(out).connect(musicBus);
}

// One synth voice: detuned oscillators through a low-pass filter that sweeps
// from f0 to f1. `pluck` decays from the start; otherwise it holds, then releases.
function synth(note, dur, t, o) {
  const freq = midi(note), n = o.voices || 1, g = ctx.createGain(), f = ctx.createBiquadFilter();
  const peak = o.gain / Math.sqrt(n), a = o.attack || 0.004, rel = o.rel || 0.06;
  f.type = 'lowpass'; f.Q.value = o.q || 1;
  f.frequency.setValueAtTime(o.f0, t);
  if (o.f1) f.frequency.exponentialRampToValueAtTime(o.f1, t + (o.fdur || dur));
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(peak, t + a);
  if (o.pluck) g.gain.exponentialRampToValueAtTime(0.0006, t + dur);
  else { g.gain.setValueAtTime(peak, t + Math.max(a, dur - rel)); g.gain.linearRampToValueAtTime(0.0001, t + dur); }
  for (let i = 0; i < n; i++) {
    const osc = ctx.createOscillator();
    osc.type = o.type || 'sawtooth';
    osc.frequency.value = freq;
    osc.detune.value = (i - (n - 1) / 2) * (o.det || 0);
    osc.connect(f);
    osc.start(t); osc.stop(t + dur + 0.05);
  }
  f.connect(g).connect(o.out || musicBus);
  if (o.verb) { const s = ctx.createGain(); s.gain.value = o.verb; g.connect(s).connect(verb); }
}
const MB = () => ({ abs: true, out: musicBus });
const VB = () => ({ abs: true, out: verb });
// Drums.
function kick(t, g = 1) {
  tone(160, 0.22, 'sine', 0.95 * g, 42, t, MB());
  noise(0.012, 0.25 * g, 3500, t, MB());
}
function snare(t, g = 1) {
  noise(0.16, 0.42 * g, 1500, t, { ...MB(), hp: true });
  noise(0.22, 0.16 * g, 2200, t, { ...VB(), hp: true });
  tone(210, 0.1, 'triangle', 0.3 * g, 140, t, MB());
}
function hat(t, g, open) { noise(open ? 0.09 : 0.022, g, 7500, t, { ...MB(), hp: true }); }
function tom(t, freq, g = 1) { // a deep, roomy drum
  tone(freq * 1.6, 0.38, 'sine', 0.7 * g, freq * 0.75, t, MB());
  tone(freq * 1.6, 0.3, 'sine', 0.3 * g, freq * 0.75, t, VB());
  noise(0.03, 0.12 * g, 900, t, MB());
}
function impact(t) { // a hit that marks a new section
  tone(90, 1.6, 'sine', 0.8, 30, t, MB());
  noise(1.4, 0.2, 4200, t, { ...VB(), hp: true });
  noise(0.5, 0.12, 5200, t, { ...MB(), hp: true });
}

const ch = (root, ...tones) => ({ root, tones });
const LOBBY = {
  bpm: 90, bars: 16,
  chords: [
    ch(38, 50, 53, 57), ch(38, 50, 53, 57), ch(34, 50, 53, 58), ch(36, 48, 52, 55), // Dm Dm Bb C
    ch(38, 50, 53, 57), ch(38, 50, 53, 57), ch(31, 50, 55, 58), ch(33, 49, 52, 57), // Dm Dm Gm A
  ],
  // Piano motif: [step, note, length in steps] per bar.
  motif: [
    [[0, 69, 6], [8, 65, 4], [12, 62, 4]], [[4, 64, 4], [8, 65, 8]],
    [[0, 65, 6], [8, 62, 4], [12, 58, 4]], [[0, 64, 8], [8, 60, 8]],
    [[0, 69, 6], [8, 72, 4], [12, 74, 4]], [[0, 77, 6], [8, 76, 4], [12, 74, 4]],
    [[0, 70, 6], [8, 67, 4], [12, 62, 4]], [[0, 61, 8], [8, 64, 8]],
  ],
  play(bar, s, t, step) {
    const c = this.chords[bar % 8], second = bar >= 8;
    if (s === 0) {
      if (bar % 8 === 0) impact(t);
      // Strings: a slow swell on every chord, and a drone under it.
      for (const n of c.tones) {
        synth(n, step * 16.5, t, { voices: 2, det: 12, gain: second ? 0.06 : 0.045, f0: 350, f1: second ? 1500 : 1000, fdur: step * 9, attack: 0.9, rel: 0.7, verb: 0.5 });
      }
      if (second) synth(c.tones[2] + 12, step * 16, t, { voices: 2, det: 9, gain: 0.03, f0: 600, f1: 1800, fdur: step * 8, attack: 1.2, rel: 0.8, verb: 0.6 });
      synth(c.root, step * 16.2, t, { voices: 2, det: 8, gain: 0.2, f0: 140, f1: 300, fdur: step * 8, attack: 0.25, rel: 0.4 });
      tone(midi(c.root), step * 15, 'sine', 0.3, null, t, { ...MB(), attack: 0.1 });
    }
    // The ticking pulse: muted eighth notes with a snap of filter.
    if (s % 2 === 0) {
      const acc = s % 8 === 0, up = second && (s === 6 || s === 14);
      synth(c.root + (up ? 24 : 12), step * 1.3, t, { pluck: true, gain: acc ? 0.2 : 0.13, f0: acc ? 1500 : 850, f1: 160, fdur: 0.1, q: 3 });
    }
    // War drums.
    if (s === 0) tom(t, 62, 0.9);
    if (second || bar % 2 === 1) {
      if (s === 10) tom(t, 95, 0.55);
      if (s === 12) tom(t, 78, 0.65);
    }
    if (second && s === 14 && bar % 2 === 1) tom(t, 62, 0.6);
    if (s % 4 === 2) hat(t, 0.035, false);
    if (second && s % 2 === 1) hat(t, 0.015, false);
    // Piano with a long tail.
    for (const [at, n, len] of this.motif[bar % 8]) {
      if (at !== s) continue;
      const d = step * len * 1.6;
      tone(midi(n), d, 'triangle', 0.13, null, t, { abs: true, out: musicBus, cutoff: 2200, attack: 0.008 });
      tone(midi(n), d, 'sine', 0.1, null, t, { abs: true, out: verb, attack: 0.008 });
      tone(midi(n) * 2, d * 0.4, 'sine', 0.03, null, t, { abs: true, out: delay });
    }
  },
};

const BATTLE = {
  bpm: 136, bars: 16,
  chords: (() => {
    const Em = ch(40, 52, 55, 59), C = ch(36, 52, 55, 60), D = ch(38, 50, 54, 57), G = ch(43, 50, 55, 59),
      F = ch(41, 53, 57, 60), B = ch(35, 51, 54, 59);
    return [Em, Em, C, D, Em, Em, C, D, Em, G, D, C, Em, G, F, B];
  })(),
  riff: [0, 0, 12, 0, 0, 0, 7, 0, 0, 0, 12, 0, 7, 0, 7, 12],
  chug: { 0: 1, 3: 1, 6: 1, 8: 1, 11: 1, 14: 1 },
  theme: {
    8: [[0, 64, 3], [3, 67, 3], [6, 71, 2], [8, 69, 4], [12, 67, 4]],
    9: [[0, 67, 3], [3, 71, 3], [6, 74, 2], [8, 71, 8]],
    10: [[0, 69, 3], [3, 66, 3], [6, 69, 2], [8, 74, 4], [12, 69, 4]],
    11: [[0, 67, 6], [6, 64, 2], [8, 60, 4], [12, 64, 4]],
    12: [[0, 64, 3], [3, 67, 3], [6, 71, 2], [8, 69, 4], [12, 67, 4]],
    13: [[0, 67, 3], [3, 71, 3], [6, 74, 2], [8, 76, 8]],
    14: [[0, 77, 3], [3, 72, 3], [6, 69, 2], [8, 65, 8]],
    15: [[0, 71, 4], [4, 75, 4], [8, 78, 8]],
  },
  play(bar, s, t, step, mode) {
    const c = this.chords[bar];
    const calm = mode === 'calm', tense = mode === 'tense';
    const B = bar >= 8, fill = (bar === 7 || bar === 15) && s >= 8;
    if (calm) {
      // Between rounds: drone, ticking pulse and distant drums.
      if (s === 0) {
        synth(c.root, step * 16.2, t, { voices: 2, det: 8, gain: 0.2, f0: 150, f1: 380, fdur: step * 8, attack: 0.2, rel: 0.3 });
        for (const n of c.tones) synth(n, step * 16.5, t, { voices: 2, det: 12, gain: 0.04, f0: 400, f1: 1200, fdur: step * 10, attack: 0.6, rel: 0.5, verb: 0.5 });
        tom(t, 62, 0.8);
      }
      if (s % 2 === 0) synth(c.root + 12, step * 1.4, t, { pluck: true, gain: s % 8 === 0 ? 0.2 : 0.13, f0: s % 8 === 0 ? 1500 : 850, f1: 160, fdur: 0.09, q: 3 });
      if (bar % 2 === 1 && (s === 12 || s === 14)) tom(t, s === 12 ? 90 : 70, 0.5);
      if (s % 4 === 2) hat(t, 0.03, false);
      return;
    }
    // Drums.
    if (s === 0 && (bar === 0 || bar === 8)) impact(t);
    if (fill) {
      tom(t, [190, 190, 160, 160, 125, 125, 95, 95][s - 8], 0.55 + (s - 8) * 0.05);
      if (s === 8) tone(300, step * 8, 'sawtooth', 0.05, 2400, t, { ...VB(), cutoff: 3000, attack: step * 6 }); // riser
    } else {
      if (B ? s % 4 === 0 : (s === 0 || s === 6 || s === 10 || (s === 15 && bar % 2 === 1))) kick(t);
      if (s === 4 || s === 12) snare(t);
    }
    if (B) { if (s % 4 === 2) hat(t, 0.11, true); else hat(t, 0.04, false); }
    else if (tense || s % 2 === 0) hat(t, s % 4 === 0 ? 0.07 : 0.045, false);
    // Distorted bass riff, with a clean sub under the downbeats.
    const r = this.riff[s], hard = r !== 0 || s % 4 === 0;
    synth(c.root + r, step * 0.92, t, { pluck: true, gain: 0.55, f0: hard ? (tense ? 2400 : 1700) : 750, f1: 140, fdur: 0.085, q: 2, out: drive });
    if (s === 0 || s === 8) tone(midi(c.root), step * 3.5, 'sine', 0.3, null, t, MB());
    // Guitars: palm-muted chugs in A, held power chords in B.
    if (B ? (s === 0 || s === 8) : this.chug[s]) {
      for (const n of [c.root + 12, c.root + 19]) {
        synth(n, B ? step * 7.6 : step * 1.25, t, B
          ? { voices: 2, det: 16, gain: 0.3, f0: 2800, f1: 1300, out: drive, rel: 0.05 }
          : { voices: 2, det: 16, pluck: true, gain: 0.3, f0: 2300, f1: 450, fdur: 0.12, out: drive });
      }
    }
    // Strings: stabs late in A, a running ostinato in B and at low health.
    if (B || tense) {
      synth(c.tones[[0, 2, 1, 2][s % 4]] + 12, step * 0.7, t, { pluck: true, gain: s % 4 === 0 ? 0.075 : 0.05, f0: 3600, f1: 1100, fdur: 0.08, verb: 0.35 });
    } else if (bar >= 4 && (s === 0 || s === 6)) {
      for (const n of c.tones) synth(n + 12, step * 2, t, { voices: 2, det: 10, pluck: true, gain: 0.07, f0: 3000, f1: 900, fdur: 0.2, verb: 0.4 });
    }
    // Brass theme.
    const line = this.theme[bar];
    if (line) {
      for (const [at, n, len] of line) {
        if (at !== s) continue;
        synth(n, step * len * 0.96, t, { voices: 3, det: 14, gain: 0.13, f0: 700, f1: 2600, fdur: 0.12, attack: 0.025, rel: 0.08, verb: 0.4 });
        synth(n - 12, step * len * 0.96, t, { voices: 2, det: 10, gain: 0.07, f0: 600, f1: 1600, fdur: 0.12, attack: 0.025, rel: 0.08 });
      }
    }
    // Low health: a high string tremolo on top.
    if (tense && s % 2 === 0) synth(c.tones[2] + 24, step * 1.1, t, { voices: 2, det: 18, pluck: true, gain: 0.04, f0: 4200, f1: 1800, verb: 0.5 });
  },
};

export const music = {
  mode: 'menu',
  track: LOBBY,
  timer: null,
  step: 0,
  next: 0,
  set(mode) { this.mode = mode; },
  start() {
    if (!ctx || this.timer) return;
    musicFx();
    this.next = ctx.currentTime + 0.1;
    this.timer = setInterval(() => this.pump(), 60);
  },
  pump() {
    if (!ctx || ctx.state !== 'running') return;
    if (this.next < ctx.currentTime) this.next = ctx.currentTime + 0.05; // the tab was asleep
    while (this.next < ctx.currentTime + 0.4) {
      // Change track on a beat, and start the new one from its first bar.
      const want = this.mode === 'menu' ? LOBBY : BATTLE;
      if (want !== this.track && this.step % 4 === 0) {
        this.track = want; this.step = 0;
        delay.delayTime.setValueAtTime(60 / want.bpm * 0.75, this.next);
      }
      const tr = this.track, step = 60 / tr.bpm / 4;
      if (vol.music > 0) tr.play(this.step >> 4, this.step % 16, this.next, step, this.mode);
      this.step = (this.step + 1) % (tr.bars * 16);
      this.next += step;
    }
  },
};
