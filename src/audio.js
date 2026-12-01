// Sound effects are synthesized with WebAudio from layered, filtered noise and
// low thumps (no beeps). Music is two recorded tracks in audio/; if they cannot
// be loaded, a generated score plays instead.
let ctx = null;
let master = null, sfxBus = null, musicBus = null, delay = null;
const vol = { sfx: 0.8, music: 0.5 };

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); music.kick(); return; }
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
  // A short room on every effect, so shots and clicks sit in a space.
  const rl = Math.floor(ctx.sampleRate * 0.9), rimp = ctx.createBuffer(2, rl, ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = rimp.getChannelData(c); for (let i = 0; i < rl; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / rl, 4); }
  const room = ctx.createConvolver(), send = ctx.createGain();
  room.buffer = rimp; send.gain.value = 0.2;
  sfxBus.connect(send).connect(room).connect(master);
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
  f.type = o.bp ? 'bandpass' : o.hp ? 'highpass' : 'lowpass'; f.frequency.value = cutoff;
  if (o.bp) f.Q.value = o.q || 0.9;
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

// The building blocks of every effect.
const crack = (g, d = 0.03, f = 3500, at = 0) => noise(d, g, f, at, HP);              // the sharp front of a shot or click
const body = (g, d, f, at = 0, q = 0.9) => noise(d, g, f, at, { bp: true, q });       // its coloured middle
const rumble = (g, d, f, at = 0) => noise(d, g, f, at);                               // the dull tail
const thump = (g, f = 120, d = 0.12, at = 0, to = f * 0.4) => tone(f, d, 'sine', g, to, at); // the punch in the chest
const ring = (f, d, g, at = 0, to = null) => tone(f, d, 'sine', g, to, at);           // a soft pure tone

export const sfx = {
  // weapons
  pistol() { crack(0.5, 0.03, 3200); body(0.45, 0.09, 1400); thump(0.5, 170, 0.09); rumble(0.18, 0.22, 900); },
  rifle() { crack(0.4, 0.025, 4000); body(0.38, 0.07, 1800); thump(0.4, 150, 0.07); rumble(0.12, 0.16, 1100); },
  shotgun() { crack(0.6, 0.05, 2500); body(0.8, 0.18, 900); thump(0.8, 110, 0.2); rumble(0.4, 0.45, 600); },
  bouncer() { body(0.35, 0.08, 2400, 0, 3); ring(520, 0.12, 0.3, 0, 180); crack(0.25, 0.02, 5000); },
  minigun() { crack(0.3, 0.018, 3500); body(0.3, 0.045, 1500); thump(0.3, 140, 0.05); },
  flame() { rumble(0.3, 0.12, 900 + Math.random() * 500); body(0.12, 0.1, 2600); },
  launch() { thump(0.6, 150, 0.2, 0, 60); body(0.4, 0.1, 500); rumble(0.2, 0.15, 1500); },
  rail() { body(0.3, 0.3, 5000, 0, 4); thump(0.6, 90, 0.5, 0, 35); crack(0.6, 0.06, 4500); rumble(0.35, 0.6, 1800); ring(2400, 0.4, 0.08, 0, 300); },
  bounce() { body(0.2, 0.04, 1800, 0, 5); thump(0.15, 300, 0.05); },
  boom() { thump(1, 95, 0.6, 0, 28); rumble(1, 0.8, 650); body(0.5, 0.3, 1500); crack(0.5, 0.05, 2500); },
  empty() { crack(0.2, 0.012, 4000); body(0.2, 0.02, 2200, 0, 6); },
  // reload stages
  magOut() { crack(0.25, 0.02, 3000); body(0.3, 0.04, 1300, 0, 4); body(0.15, 0.05, 700, 0.05); },
  magIn() { body(0.35, 0.04, 1000, 0, 4); crack(0.25, 0.015, 3500, 0.045); thump(0.2, 200, 0.04, 0.045); },
  rack() { crack(0.3, 0.03, 3000); body(0.3, 0.04, 1800, 0, 3); crack(0.3, 0.03, 2600, 0.1); body(0.35, 0.05, 1400, 0.1, 3); },
  shell() { body(0.3, 0.035, 1500, 0, 4); crack(0.2, 0.015, 3500, 0.03); },
  pump() { body(0.4, 0.07, 900, 0, 2); crack(0.25, 0.03, 2800); body(0.4, 0.07, 1200, 0.13, 2); crack(0.25, 0.03, 3000, 0.13); },
  swap() { rumble(0.15, 0.08, 1800); crack(0.12, 0.02, 3500, 0.05); },
  swing() { body(0.25, 0.12, 1200, 0, 1.2); },
  punch() { thump(0.7, 140, 0.12, 0, 55); body(0.5, 0.06, 700); crack(0.2, 0.02, 2500); },
  // movement
  jet() { rumble(0.13, 0.1, 900); },
  step() { rumble(0.16, 0.045, 520 + Math.random() * 180); },
  jump() { rumble(0.16, 0.08, 900); thump(0.1, 160, 0.08); },
  land() { rumble(0.3, 0.1, 380); thump(0.25, 80, 0.1, 0, 50); },
  botStep() { rumble(0.3, 0.05, 420 + Math.random() * 160); },
  casing() { ring(3200 + Math.random() * 900, 0.05, 0.04); },
  // abilities
  dash() { body(0.45, 0.2, 2000, 0, 0.8); thump(0.2, 200, 0.15); },
  shockwave() { thump(0.8, 150, 0.45, 0, 35); rumble(0.8, 0.45, 500); body(0.3, 0.25, 1200); },
  cloak() { body(0.2, 0.4, 3000, 0, 6); ring(900, 0.4, 0.12, 0, 250); },
  recall() { body(0.3, 0.35, 1500, 0, 5); ring(300, 0.3, 0.2, 0, 900); thump(0.3, 120, 0.2, 0.25); },
  blink() { body(0.3, 0.1, 4000, 0, 2); ring(1200, 0.12, 0.15, 0, 400); },
  barrier() { ring(180, 0.5, 0.35, 0, 260); body(0.25, 0.4, 800, 0, 5); },
  mend() { [523, 659, 784].forEach((f, i) => ring(f, 0.3, 0.2, i * 0.08)); },
  skill() { body(0.3, 0.08, 2500, 0, 3); ring(660, 0.12, 0.2); ring(990, 0.2, 0.18, 0.07); },
  // portals
  portal(i) { ring(i ? 520 : 330, 0.3, 0.4, 0, i ? 1040 : 660); body(0.2, 0.25, i ? 2400 : 1600, 0, 4); },
  portalFail() { thump(0.3, 140, 0.14, 0, 80); body(0.15, 0.06, 500); },
  teleport() { ring(900, 0.18, 0.3, 0, 200); rumble(0.2, 0.12, 800); },
  // combat feedback
  hit() { body(0.3, 0.02, 3200, 0, 3); ring(1700, 0.03, 0.12); },
  botShot() { crack(0.3, 0.03, 3000); body(0.3, 0.08, 1300); thump(0.3, 160, 0.08); },
  kill() { thump(0.6, 180, 0.3, 0, 45); rumble(0.4, 0.25, 900); ring(880, 0.25, 0.12, 0.02); },
  hurt() { thump(0.6, 110, 0.2, 0, 60); body(0.3, 0.06, 500); },
  death() { ring(220, 1.0, 0.5, 0, 35); rumble(0.4, 0.9, 400); },
  heartbeat() { thump(0.6, 58, 0.12, 0, 40); thump(0.45, 52, 0.14, 0.17, 36); },
  // pickups
  power() { [392, 523, 659, 784, 1046].forEach((f, i) => ring(f, 0.3, 0.2, i * 0.06)); body(0.15, 0.4, 5000, 0, 3); },
  pickup() { ring(660, 0.1, 0.3); ring(990, 0.2, 0.3, 0.08); },
  weaponPickup() { body(0.35, 0.05, 1000, 0, 3); crack(0.25, 0.02, 3000, 0.06); body(0.3, 0.05, 1500, 0.06, 3); thump(0.2, 180, 0.06); },
  // match flow
  count() { thump(0.5, 110, 0.14, 0, 70); body(0.2, 0.03, 2000, 0, 3); },
  go() { thump(0.8, 130, 0.4, 0, 45); rumble(0.4, 0.5, 1500); crack(0.3, 0.05, 3000); },
  win() { thump(0.5, 110, 0.4, 0, 50); [440, 554, 660, 880].forEach((f, i) => { ring(f, 1.3, 0.2, i * 0.08); ring(f * 2, 0.9, 0.05, i * 0.08); }); },
  roundWon() { ring(523, 0.35, 0.25); ring(784, 0.5, 0.25, 0.12); },
  warn() { [0, 0.2, 0.4].forEach((d) => { ring(620, 0.13, 0.3, d, 560); ring(1240, 0.1, 0.06, d); }); },
  event() { ring(180, 0.5, 0.35, 0, 520); rumble(0.2, 0.5, 2000); },
  thunder() { rumble(0.9, 0.5, 1200); thump(0.6, 70, 0.6, 0, 28); crack(0.6, 0.06, 5000); },
  shift() { ring(70, 1.4, 0.4, 0, 110); rumble(0.25, 1.2, 420); },
  eventEnd() { ring(660, 0.3, 0.25, 0, 330); },
  // interface
  uiHover() { body(0.06, 0.015, 3000, 0, 4); },
  uiClick() { body(0.2, 0.025, 1800, 0, 3); thump(0.15, 220, 0.04); },
  uiStart() { thump(0.5, 140, 0.25, 0, 60); body(0.3, 0.2, 1500, 0, 1); crack(0.2, 0.03, 3000); },
};

// ---------- Generated music (fallback) ----------
// Used only when the recorded tracks cannot be loaded.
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

const synthMusic = {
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

// ---------- Music ----------
// Two recorded tracks, streamed from audio/: one for the lobby and one for
// matches. They cross-fade when the mode changes; between rounds (`calm`) the
// battle track is muffled and turned down, and opens up again for the fight.
const TRACKS = { menu: 'audio/menu.mp3', battle: 'audio/battle.mp3' };
export const music = {
  mode: 'menu',
  started: false,
  synth: false,
  els: {}, gains: {}, filter: null, stopT: {},
  set(mode) {
    if (mode === this.mode && this.started) return;
    this.mode = mode;
    this.apply();
  },
  start() {
    if (!ctx || this.started) return;
    this.started = true;
    try {
      this.filter = ctx.createBiquadFilter();
      this.filter.type = 'lowpass'; this.filter.frequency.value = 20000; this.filter.Q.value = 0.5;
      this.filter.connect(musicBus);
      for (const k in TRACKS) {
        const el = new Audio(TRACKS[k]);
        el.loop = true; el.preload = 'auto';
        el.addEventListener('error', () => this.useSynth());
        const g = ctx.createGain();
        g.gain.value = 0;
        ctx.createMediaElementSource(el).connect(g).connect(this.filter);
        this.els[k] = el; this.gains[k] = g;
        // Start both inside the tap that enabled sound, so phones let them play later.
        const p = el.play();
        if (p) p.then(() => { if (this.want() !== k) el.pause(); }).catch(() => {});
      }
    } catch { this.useSynth(); return; }
    this.apply();
  },
  want() { return this.mode === 'menu' ? 'menu' : 'battle'; },
  // Browsers only let audio start from a real tap or click. The first touch can
  // arrive before that counts, so every later tap makes sure the track is going.
  kick() {
    if (!this.started || this.synth) return;
    const el = this.els[this.want()];
    if (el && el.paused) el.play().catch(() => {});
  },
  // The generated score takes over if a file is missing or cannot be decoded.
  useSynth() {
    if (this.synth) return;
    this.synth = true;
    for (const k in this.els) { this.els[k].pause(); this.gains[k].gain.value = 0; }
    synthMusic.set(this.mode);
    synthMusic.start();
  },
  apply() {
    if (!ctx || !this.started) return;
    if (this.synth) { synthMusic.set(this.mode); return; }
    const want = this.want(), now = ctx.currentTime, calm = this.mode === 'calm';
    for (const k in this.els) {
      const el = this.els[k], on = k === want;
      this.gains[k].gain.setTargetAtTime(on ? (calm ? 1.2 : 2.2) : 0, now, on ? 0.25 : 0.4);
      clearTimeout(this.stopT[k]);
      if (on) { if (el.paused) el.play().catch(() => {}); }
      else this.stopT[k] = setTimeout(() => { el.pause(); if (k === 'battle') el.currentTime = 0; }, 1800);
    }
    this.filter.frequency.setTargetAtTime(calm ? 700 : 20000, now, calm ? 0.3 : 0.12);
  },
};
