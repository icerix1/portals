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
  delay.delayTime.value = 0.32;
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
// A step sequencer in A minor. `menu` is pads and a slow lead; `fight` adds
// drums, bass and a faster arpeggio; `tense` (low health) pushes it harder.
const BPM = 112;
const STEP = 60 / BPM / 4; // sixteenth note
const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);
// One chord per bar: Am, F, C, G (root + chord tones, as MIDI notes).
const BARS = [
  { root: 33, tones: [57, 60, 64, 69] },
  { root: 29, tones: [53, 57, 60, 65] },
  { root: 36, tones: [55, 60, 64, 67] },
  { root: 31, tones: [55, 59, 62, 67] },
];
const BASS = [0, -1, 0, -1, 12, -1, 0, 0, -1, 0, 12, -1, 0, -1, 7, 12];
const ARP = [0, 1, 2, 3, 2, 1, 2, 3, 0, 1, 2, 3, 3, 2, 1, 2];

export const music = {
  mode: 'menu',
  timer: null,
  step: 0,
  next: 0,
  set(mode) { this.mode = mode; },
  start() {
    if (!ctx || this.timer) return;
    this.next = ctx.currentTime + 0.1;
    this.timer = setInterval(() => this.pump(), 60);
  },
  pump() {
    if (!ctx || ctx.state !== 'running') return;
    if (this.next < ctx.currentTime) this.next = ctx.currentTime + 0.05; // the tab was asleep
    while (this.next < ctx.currentTime + 0.25) {
      this.play(this.step, this.next);
      this.step = (this.step + 1) % 64;
      this.next += STEP;
    }
  },
  play(step, t) {
    const mode = this.mode;
    if (mode === 'off' || vol.music <= 0) return;
    const bar = BARS[(step >> 4) % 4], s = step % 16;
    const fight = mode !== 'menu', tense = mode === 'tense';
    const M = { abs: true, out: musicBus };
    // Pad: one soft chord per bar, two detuned voices per note.
    if (s === 0) {
      for (const n of bar.tones.slice(0, 3)) {
        for (const det of [-5, 5]) {
          tone(midi(n) * Math.pow(2, det / 1200), STEP * 16, 'sawtooth', fight ? 0.03 : 0.055, null, t,
            { ...M, cutoff: fight ? 700 : 900, attack: 0.5 });
        }
      }
    }
    if (fight) {
      if (s % 4 === 0) tone(120, 0.16, 'sine', 0.8, 38, t, M);
      if (s === 4 || s === 12) { noise(0.12, 0.3, 1900, t, { ...M, hp: true }); tone(190, 0.08, 'triangle', 0.2, 120, t, M); }
      if (s % 2 === 1 || tense) noise(0.025, s % 4 === 3 ? 0.11 : 0.06, 7000, t, { ...M, hp: true });
      const b = BASS[s];
      if (b >= 0) tone(midi(bar.root + b), STEP * 0.9, 'sawtooth', 0.26, null, t, { ...M, cutoff: tense ? 900 : 520 });
      tone(midi(bar.tones[ARP[s]] + (tense ? 12 : 0)), STEP * 0.8, 'square', 0.05, null, t, { abs: true, out: delay, cutoff: 2400 });
    } else if (s % 4 === 0) {
      // Menu lead: slow, echoing notes from the chord.
      tone(midi(bar.tones[[0, 2, 3, 1][s / 4]] + 12), STEP * 3, 'triangle', 0.09, null, t, { abs: true, out: delay, cutoff: 3000 });
      if (s === 0) tone(midi(bar.root), STEP * 14, 'sine', 0.28, null, t, M);
    }
  },
};
