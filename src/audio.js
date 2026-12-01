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
  delay.delayTime.value = 60 / 84 * 0.75; // a dotted eighth of the lobby tempo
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
// Two separate compositions played by one step sequencer.
//   LOBBY  - 84 bpm, F major, swung: electric piano chords, a slow melody,
//            sub bass and a soft kick / rim / shaker.
//   BATTLE - 128 bpm, E minor: four-on-the-floor drums, offbeat saw bass,
//            arpeggios and a lead hook, in a 16 bar A/B form with fills.
// The battle track has three intensities: `calm` (between rounds), `fight`
// and `tense` (low health). Tracks change on the next beat.
const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);
const mus = (o) => ({ abs: true, out: musicBus, ...o });
const echo = (o) => ({ abs: true, out: delay, ...o });

const LOBBY = {
  bpm: 84, bars: 16, swing: 0.2,
  chords: [
    { root: 41, tones: [53, 57, 60, 64] }, // Fmaj7
    { root: 45, tones: [52, 55, 57, 60] }, // Am7
    { root: 38, tones: [53, 57, 60, 62] }, // Dm7
    { root: 34, tones: [53, 57, 62, 65] }, // Bbmaj7
    { root: 41, tones: [53, 57, 60, 64] }, // Fmaj7
    { root: 36, tones: [52, 55, 60, 62] }, // Cadd9
    { root: 38, tones: [53, 57, 60, 62] }, // Dm7
    { root: 34, tones: [53, 58, 62, 65] }, // Bb
  ],
  // [step, note, length in steps] per bar.
  melody: [
    [[0, 72, 3], [4, 69, 2], [6, 72, 2], [10, 74, 4]],
    [[0, 76, 3], [4, 72, 2], [8, 69, 6]],
    [[0, 74, 3], [4, 72, 2], [6, 69, 2], [10, 65, 4]],
    [[0, 67, 3], [6, 65, 2], [8, 62, 6]],
    [[0, 72, 3], [4, 69, 2], [6, 72, 2], [10, 77, 4]],
    [[0, 76, 3], [4, 74, 2], [8, 72, 2], [12, 67, 4]],
    [[0, 69, 3], [4, 74, 2], [6, 77, 2], [10, 74, 4]],
    [[0, 74, 6], [8, 72, 3], [12, 67, 4]],
  ],
  play(bar, s, t, step) {
    const c = this.chords[bar % 8];
    const second = bar >= 8; // second pass: the melody rests, chimes answer
    // Electric piano: syncopated stabs, a sine with a soft octave on top.
    if (s === 0 || s === 6 || s === 11) {
      const len = step * (s === 0 ? 5.5 : 4), g = s === 0 ? 0.085 : 0.055;
      for (const n of c.tones) {
        tone(midi(n), len, 'sine', g, null, t, mus({ attack: 0.012 }));
        tone(midi(n + 12), len * 0.5, 'triangle', g * 0.28, null, t, mus({ cutoff: 2600 }));
      }
    }
    // Warm pad under everything.
    if (s === 0) {
      for (const n of [c.tones[0], c.tones[2]]) {
        tone(midi(n) * 1.003, step * 16, 'sawtooth', 0.022, null, t, mus({ cutoff: 650, attack: 0.7 }));
      }
    }
    // Sub bass.
    if (s === 0) tone(midi(c.root), step * 6, 'sine', 0.34, null, t, mus());
    if (s === 10) tone(midi(c.root), step * 3.5, 'sine', 0.28, null, t, mus());
    if (s === 14 && bar % 2 === 1) tone(midi(c.root + 7), step * 1.8, 'sine', 0.22, null, t, mus());
    // Drums: soft kick, rim click, shaker.
    if (s === 0 || s === 10) tone(95, 0.2, 'sine', 0.5, 40, t, mus());
    if (s === 4 || s === 12) { noise(0.03, 0.1, 2600, t, mus({ hp: true })); tone(820, 0.035, 'triangle', 0.09, 600, t, mus()); }
    if (s % 2 === 0) noise(0.04, s % 4 === 2 ? 0.045 : 0.022, 6500, t, mus({ hp: true }));
    // Melody, with echo. On the second pass the first half is chimes instead.
    if (!second || bar >= 12) {
      for (const [at, n, len] of this.melody[bar % 8]) {
        if (at !== s) continue;
        tone(midi(n), step * len * 1.1, 'triangle', 0.1, null, t, echo({ cutoff: 2800, attack: 0.02 }));
        tone(midi(n + 12), step * len * 0.6, 'sine', 0.025, null, t, echo());
      }
    } else if (s % 4 === 2) {
      tone(midi(c.tones[[3, 1, 2, 0][s >> 2]] + 24), step * 2.5, 'sine', 0.045, null, t, echo());
    }
  },
};

const BATTLE = {
  bpm: 128, bars: 16, swing: 0,
  chords: (() => {
    const Em = { root: 40, tones: [52, 55, 59, 64] }, C = { root: 36, tones: [52, 55, 60, 64] },
      D = { root: 38, tones: [50, 54, 57, 62] }, G = { root: 43, tones: [50, 55, 59, 62] },
      B = { root: 35, tones: [51, 54, 59, 63] };
    return [Em, Em, C, D, Em, Em, C, D, Em, G, D, C, Em, G, D, B];
  })(),
  bass: [-1, 0, 12, 0, -1, 0, 12, 0, -1, 0, 12, 0, -1, 0, 7, 12],
  arpAt: { 0: 0, 3: 2, 6: 3, 8: 2, 11: 1, 14: 3 }, // 3-3-2 grouping
  lead: {
    8: [[0, 64, 3], [3, 67, 3], [6, 71, 2], [8, 69, 4], [12, 67, 4]],
    9: [[0, 67, 3], [3, 71, 3], [6, 74, 2], [8, 71, 8]],
    10: [[0, 69, 3], [3, 66, 3], [6, 69, 2], [8, 74, 4], [12, 69, 4]],
    11: [[0, 67, 6], [6, 64, 2], [8, 60, 4], [12, 64, 4]],
    12: [[0, 64, 3], [3, 67, 3], [6, 71, 2], [8, 69, 4], [12, 67, 4]],
    13: [[0, 67, 3], [3, 71, 3], [6, 74, 2], [8, 76, 8]],
    14: [[0, 78, 3], [3, 74, 3], [6, 69, 2], [8, 66, 8]],
    15: [[0, 71, 4], [4, 75, 4], [8, 78, 8]],
  },
  play(bar, s, t, step, mode) {
    const c = this.chords[bar];
    const calm = mode === 'calm', tense = mode === 'tense';
    const B = bar >= 8, fill = (bar === 7 || bar === 15) && s >= 8;
    // Pad.
    if (s === 0) {
      for (const n of c.tones.slice(0, 3)) {
        for (const det of [-6, 6]) {
          tone(midi(n) * Math.pow(2, det / 1200), step * 16, 'sawtooth', calm ? 0.04 : 0.026, null, t,
            mus({ cutoff: calm ? 800 : 1100, attack: 0.3 }));
        }
      }
    }
    if (calm) {
      // Between rounds: a heartbeat of bass, sparse arpeggio, ticking hats.
      if (s === 0 || s === 8) tone(midi(c.root), step * 6, 'sawtooth', 0.22, null, t, mus({ cutoff: 300 }));
      if (s % 4 === 2) noise(0.03, 0.04, 7000, t, mus({ hp: true }));
      if (s in this.arpAt) tone(midi(c.tones[this.arpAt[s]] + 12), step * 1.5, 'triangle', 0.06, null, t, echo({ cutoff: 2000 }));
      return;
    }
    // Drums.
    if (s === 0 && (bar === 0 || bar === 8)) noise(1.1, 0.14, 5000, t, mus({ hp: true })); // crash
    if (s % 4 === 0 && !(fill && s >= 12)) tone(130, 0.17, 'sine', 0.85, 38, t, mus());
    if (fill) {
      // Snare roll that rises into the next section.
      if (s < 12 ? s % 2 === 0 : true) {
        const g = 0.12 + (s - 8) * 0.025;
        noise(0.07, g, 1800, t, mus({ hp: true })); tone(200, 0.05, 'triangle', g * 0.6, 130, t, mus());
      }
    } else if (s === 4 || s === 12) {
      noise(0.13, 0.3, 1700, t, mus({ hp: true })); tone(190, 0.09, 'triangle', 0.22, 110, t, mus());
    }
    if (s % 4 === 2) noise(0.07, 0.1, 6500, t, mus({ hp: true }));              // open hat
    else if (tense || B || s % 2 === 1) noise(0.02, 0.05, 8000, t, mus({ hp: true })); // closed hat
    // Bass: rests on the kick, pumps between.
    const b = this.bass[s];
    if (b >= 0) tone(midi(c.root + b), step * 0.85, 'sawtooth', 0.27, null, t, mus({ cutoff: tense ? 1100 : B ? 720 : 520 }));
    // Arpeggio: syncopated in A, running sixteenths in B.
    if (B) {
      tone(midi(c.tones[[0, 1, 2, 3, 2, 1][s % 6]] + 12), step * 0.7, 'square', 0.03, null, t, echo({ cutoff: 2600 }));
    } else if (s in this.arpAt) {
      tone(midi(c.tones[this.arpAt[s]] + 12), step * 1.6, 'square', 0.055, null, t, echo({ cutoff: 2200 }));
    }
    // Chord stab on the "and" of two in A.
    if (!B && s === 6) for (const n of c.tones) tone(midi(n + 12), step * 1.5, 'sawtooth', 0.03, null, t, mus({ cutoff: 1800 }));
    // Lead hook.
    const line = this.lead[bar];
    if (line) {
      for (const [at, n, len] of line) {
        if (at !== s) continue;
        for (const det of [-7, 7]) {
          tone(midi(n) * Math.pow(2, det / 1200), step * len * 0.95, 'sawtooth', 0.05, null, t, mus({ cutoff: 2400, attack: 0.015 }));
        }
        tone(midi(n), step * len * 0.6, 'square', 0.025, null, t, echo({ cutoff: 1800 }));
      }
    }
    // Low health: an urgent pulse on top.
    if (tense && s % 2 === 0) tone(midi(c.root + 36), step * 0.5, 'square', 0.035, null, t, mus({ cutoff: 3000 }));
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
    this.next = ctx.currentTime + 0.1;
    this.timer = setInterval(() => this.pump(), 60);
  },
  pump() {
    if (!ctx || ctx.state !== 'running') return;
    if (this.next < ctx.currentTime) this.next = ctx.currentTime + 0.05; // the tab was asleep
    while (this.next < ctx.currentTime + 0.25) {
      // Change track on a beat, and start the new one from its first bar.
      const want = this.mode === 'menu' ? LOBBY : BATTLE;
      if (want !== this.track && this.step % 4 === 0) {
        this.track = want; this.step = 0;
        if (delay) delay.delayTime.setValueAtTime(60 / want.bpm * 0.75, this.next);
      }
      const tr = this.track, step = 60 / tr.bpm / 4;
      const s = this.step % 16;
      if (vol.music > 0) tr.play(this.step >> 4, s, this.next + (s % 2 ? tr.swing * step : 0), step, this.mode);
      this.step = (this.step + 1) % (tr.bars * 16);
      this.next += step;
    }
  },
};
