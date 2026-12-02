import * as THREE from 'three';
import { TOY, STATION } from './look.js';

// Half the arena side (playable area: -ARENA..ARENA on X and Z).
export const ARENA = 52;
// The layouts below are drawn on a 56 m square and stretched to the real arena.
const K = ARENA / 28;

// All level collision is axis-aligned boxes: { min, max, mesh, floor, mover }.
// The array is refilled in place whenever an arena is loaded.
export const boxes = [];

// The arena being played. `movers` are the boxes that slide or rise when the
// arena shifts; `pads` are the pick-up spots (see ARENAS below).
export const arena = {
  index: -1, name: '', pads: [], movers: [], spawn: { player: [0, 22], bot: [0, -22] }, shift: 0,
  fogColor: new THREE.Color(0x0a1026),
};

// Lights, so events can dim them.
export const lights = [];

let scene = null, group = null, decor = null, low = false;
let hemi = null, sun = null, sky = null, lava = null, motes = null;
const lamps = [];

// ---------------------------------------------------------------------------
// Look of each arena: sky, fog, light and the colours of every kind of block.
// ---------------------------------------------------------------------------
const HAZARD = { base: '#3b3214', hi: '#55481c', line: '#f2c230' };
const THEMES = [
  { // Grid: a cool night
    skyTop: 0x040716, skyHorizon: 0x1d2f6b, planet: 0xb9a2ff, glow: 0x3fd6c8, fog: 0x0a1026,
    hemiSky: 0x9db4ff, hemiGround: 0x241c3a, sun: 0xcfd8ff, lamps: [0x3fd6c8, 0xb48cff],
    kinds: {
      floor: { base: '#131926', hi: '#1c2536', line: '#3559a8' },
      wall: { base: '#1a2236', hi: '#263250', line: '#3fd6c8' },
      block: { base: '#2a2446', hi: '#3b3263', line: '#b48cff' },
      cover: { base: '#4a3424', hi: '#664832', line: '#ffb347' },
      deck: { base: '#1c3339', hi: '#284a52', line: '#6dffb0' },
      tower: { base: '#3d1a3a', hi: '#5a2756', line: '#ff5ad1' },
      shift: HAZARD,
    },
  },
  { // Stacks: dusk, warmer
    skyTop: 0x150926, skyHorizon: 0x8a3560, planet: 0xffd39a, glow: 0xff8a5c, fog: 0x1c0f26,
    hemiSky: 0xffc2b0, hemiGround: 0x2a1830, sun: 0xffe0c8, lamps: [0xff7a59, 0xff5ad1],
    kinds: {
      floor: { base: '#1f1829', hi: '#2c223a', line: '#9150a6' },
      wall: { base: '#291d35', hi: '#3a2a4b', line: '#ff7a59' },
      block: { base: '#3a2340', hi: '#502f58', line: '#ff5ad1' },
      cover: { base: '#4a3424', hi: '#664832', line: '#ffc66b' },
      deck: { base: '#2c2944', hi: '#3d3962', line: '#8ad0ff' },
      tower: { base: '#123c3a', hi: '#1c5a56', line: '#3fffd0' },
      shift: HAZARD,
    },
  },
];
// The toy shop at night: painted wood, cardboard and plastic under warm lamps.
// Nothing glows here except portals and pickups.
const TOY_THEME = {
  toy: true, plain: true,
  skyTop: 0x080b24, skyHorizon: 0x2b2452, planet: 0xfff0c8, glow: 0xffd9a0, fog: 0x171a3c,
  hemiSky: 0xaab4f0, hemiGround: 0x5a3f2c, sun: 0xdfe6ff, lamps: [0xffb86b, 0xffd08a],
  kinds: {
    floor: { line: '#f3ead8' }, wall: { line: '#f3ead8' }, block: { line: '#f3ead8' }, cover: { line: '#f3ead8' },
    deck: { line: '#f3ead8' }, tower: { line: '#f3ead8' }, shift: { line: '#f3ead8' },
  },
};
// The orbital station. Each deck is neutral greys plus ONE accent colour,
// which is kept for the things that matter: the dive towers, the moving
// parts and the signage. The surfaces themselves carry no lettering (a tiled
// texture would repeat it everywhere); the few signs are placed by hand in
// buildDecor. Only portals and pickups glow.
const STATION_THEMES = [
  { // Hangar: day side
    station: true, plain: true,
    skyTop: 0x030614, skyHorizon: 0x16356e, planet: 0x8fc6ff, glow: 0x9fe0ff, fog: 0x0d1630,
    hemiSky: 0xe6eeff, hemiGround: 0x6d778c, sun: 0xfff6e6, lamps: [0xcfeaff, 0xfff0d6],
    pal: { floor: '#727c8c', wall: '#c8ced8', block: '#2a3446', cover: '#b4ada2', deck: '#e6e9ee', tower: '#ff6a36', shift: '#2a3446', trim: '#ff6a36', ink: '#1c2330' },
    kinds: { floor: { line: '#ffffff' }, wall: { line: '#ffffff' }, block: { line: '#ffffff' }, cover: { line: '#ffffff' }, deck: { line: '#ffffff' }, tower: { line: '#ffffff' }, shift: { line: '#ffffff' } },
  },
  { // Atrium: night side, warmer
    station: true, plain: true,
    skyTop: 0x0a0514, skyHorizon: 0x4a2350, planet: 0xffc59a, glow: 0xffd0a8, fog: 0x1a1226,
    hemiSky: 0xffe9dc, hemiGround: 0x7a6a78, sun: 0xffe6cf, lamps: [0xffd9b8, 0xd6e6ff],
    pal: { floor: '#74697c', wall: '#d2c8c6', block: '#33293f', cover: '#b9aba4', deck: '#efe8e2', tower: '#ff4f78', shift: '#33293f', trim: '#ff4f78', ink: '#241c2e' },
    kinds: { floor: { line: '#ffffff' }, wall: { line: '#ffffff' }, block: { line: '#ffffff' }, cover: { line: '#ffffff' }, deck: { line: '#ffffff' }, tower: { line: '#ffffff' }, shift: { line: '#ffffff' } },
  },
];
let theme = THEMES[0];

function canvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return [c, c.getContext('2d')];
}
function toTexture(c, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// One 2 m tile of a surface: a bevelled panel with a little grime, plus a
// second texture holding only the lines that glow.
function panelTextures(kind, def) {
  const S = 256;
  const [c, g] = canvas(S);
  const [ce, e] = canvas(S);
  g.fillStyle = def.base;
  g.fillRect(0, 0, S, S);
  const inset = kind === 'floor' ? 6 : 14;
  const grad = g.createLinearGradient(0, inset, 0, S - inset);
  grad.addColorStop(0, def.hi);
  grad.addColorStop(1, def.base);
  g.fillStyle = grad;
  g.fillRect(inset, inset, S - inset * 2, S - inset * 2);
  // bevel: light from the top left
  g.fillStyle = 'rgba(255,255,255,0.13)';
  g.fillRect(inset, inset, S - inset * 2, 3);
  g.fillRect(inset, inset, 3, S - inset * 2);
  g.fillStyle = 'rgba(0,0,0,0.38)';
  g.fillRect(inset, S - inset - 3, S - inset * 2, 3);
  g.fillRect(S - inset - 3, inset, 3, S - inset * 2);
  // grime
  for (let i = 0; i < 700; i++) {
    g.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.07)';
    g.fillRect(Math.random() * S, Math.random() * S, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
  e.fillStyle = '#000';
  e.fillRect(0, 0, S, S);
  e.strokeStyle = def.line;
  if (kind === 'shift') {
    // hazard stripes: this piece moves
    g.save();
    g.beginPath(); g.rect(inset, S * 0.42, S - inset * 2, S * 0.16); g.clip();
    for (let x = -S; x < S * 2; x += 44) {
      g.fillStyle = 'rgba(214,168,34,0.85)';
      g.beginPath(); g.moveTo(x, S * 0.58); g.lineTo(x + 22, S * 0.58); g.lineTo(x + 40, S * 0.42); g.lineTo(x + 18, S * 0.42); g.closePath(); g.fill();
    }
    g.restore();
    e.lineWidth = 5; e.strokeRect(3, 3, S - 6, S - 6);
  } else if (kind === 'cover') {
    g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 12;
    g.beginPath(); g.moveTo(inset, inset); g.lineTo(S - inset, S - inset); g.moveTo(S - inset, inset); g.lineTo(inset, S - inset); g.stroke();
    e.lineWidth = 5; e.strokeRect(3, 3, S - 6, S - 6);
  } else if (kind === 'floor') {
    e.globalAlpha = 0.55; e.lineWidth = 3; e.strokeRect(1.5, 1.5, S - 3, S - 3);
    e.globalAlpha = 0.35; e.fillStyle = def.line;
    e.fillRect(S / 2 - 10, S / 2 - 1.5, 20, 3); e.fillRect(S / 2 - 1.5, S / 2 - 10, 3, 20);
  } else {
    e.lineWidth = 4; e.strokeRect(2, 2, S - 4, S - 4);
    // a short glowing bar on each panel
    e.fillStyle = def.line; e.globalAlpha = 0.8;
    e.fillRect(S * 0.3, S - inset - 16, S * 0.4, 5);
    // rivets
    g.fillStyle = 'rgba(0,0,0,0.5)';
    for (const [x, y] of [[26, 26], [S - 26, 26], [26, S - 26], [S - 26, S - 26]]) { g.beginPath(); g.arc(x, y, 4, 0, 6.283); g.fill(); }
  }
  return [toTexture(c), toTexture(ce)];
}


// ---------- Toy shop surfaces ----------
// Each kind of block is a recognisable thing: alphabet blocks, cardboard
// boxes, painted planks, a stack of plastic rings, wallpaper, floorboards.
// `span` is how many metres one copy of the texture covers.
function grain(g, S, color, n) {
  g.strokeStyle = color; g.lineWidth = 1;
  for (let i = 0; i < n; i++) {
    const y = Math.random() * S, x = Math.random() * S, w = 30 + Math.random() * 120;
    g.globalAlpha = 0.05 + Math.random() * 0.1;
    g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x + w * 0.3, y + 2, x + w * 0.6, y - 2, x + w, y + 1); g.stroke();
  }
  g.globalAlpha = 1;
}
function rr(g, x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, r); }
function toyTexture(kind) {
  const S = 512;
  const [c, g] = canvas(S);
  let span = 2;
  if (kind === 'block') {
    // Sixteen alphabet blocks to a tile, so a wall of them reads as a pile of
    // different blocks. One was put back upside down.
    span = 8;
    const cols = ['#e2574c', '#3f7fe0', '#f2b632', '#4fb884', '#e98a3a', '#8a6fd6'];
    const faces = ['A', '3', '★', 'B', 'M', '7', '♥', 'R', 'Z', '1', '●', 'P', 'K', '5', '▲', 'G'];
    faces.forEach((ch, k) => {
      const x = (k % 4) * 128, y = (k >> 2) * 128, col = cols[(k * 5 + (k >> 2)) % cols.length];
      g.save(); g.translate(x, y);
      g.fillStyle = k % 3 ? '#e6c38c' : '#dcb67c'; g.fillRect(0, 0, 128, 128);
      g.save(); g.beginPath(); g.rect(0, 0, 128, 128); g.clip(); grain(g, 128, '#7a5326', 12); g.restore();
      g.fillStyle = col; rr(g, 15, 15, 98, 98, 13); g.fill();
      g.strokeStyle = '#fff3d6'; g.lineWidth = 3.5; rr(g, 22, 22, 84, 84, 8); g.stroke();
      g.fillStyle = '#fff3d6'; g.font = '700 64px Fredoka, "Arial Rounded MT Bold", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.save(); g.translate(64, 67); if (k === 7) g.rotate(Math.PI); g.fillText(ch, 0, 0); g.restore();
      // rounded corners of the wooden cube, and the gap to the next one
      g.strokeStyle = 'rgba(92,60,24,0.55)'; g.lineWidth = 3; rr(g, 1.5, 1.5, 125, 125, 7); g.stroke();
      g.strokeStyle = 'rgba(255,255,255,0.25)'; g.lineWidth = 1; rr(g, 4.5, 4.5, 119, 119, 5); g.stroke();
      g.restore();
    });
  } else if (kind === 'cover') {
    // A cardboard box, taped shut.
    g.fillStyle = '#c69b6b'; g.fillRect(0, 0, S, S);
    for (let x = 0; x < S; x += 9) { g.fillStyle = `rgba(90,58,28,${0.04 + Math.random() * 0.05})`; g.fillRect(x, 0, 3, S); } // corrugation
    g.fillStyle = '#e9d9b4'; g.fillRect(S / 2 - 46, 0, 92, S); // tape
    g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(S / 2 - 46, 0, 8, S);
    g.strokeStyle = '#6b4a2a'; g.lineWidth = 10; g.lineCap = 'round'; g.lineJoin = 'round';
    for (const x of [86, 150]) { // "this way up"
      g.beginPath(); g.moveTo(x, 190); g.lineTo(x, 90); g.moveTo(x - 24, 118); g.lineTo(x, 88); g.lineTo(x + 24, 118); g.stroke();
    }
    g.fillStyle = '#6b4a2a'; g.fillRect(60, 208, 118, 10);
    g.font = '700 40px Fredoka, Arial, sans-serif'; g.textAlign = 'center'; g.fillText('TOYS', 398, 440);
    // a price sticker, stuck on crooked
    g.save(); g.translate(120, 400); g.rotate(-0.22);
    g.fillStyle = '#ffd24a'; g.beginPath(); g.arc(0, 0, 54, 0, 6.283); g.fill();
    g.fillStyle = '#b3261e'; g.font = '700 46px Fredoka, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('$3', 0, 4);
    g.restore();
    g.strokeStyle = 'rgba(70,44,20,0.6)'; g.lineWidth = 8; g.strokeRect(4, 4, S - 8, S - 8);
  } else if (kind === 'deck') {
    // Painted planks, like a toy shelf.
    g.fillStyle = '#74c7ae'; g.fillRect(0, 0, S, S);
    grain(g, S, '#2f6f5e', 60);
    g.strokeStyle = 'rgba(30,80,66,0.5)'; g.lineWidth = 5;
    for (const y of [0, 170, 341, 512]) { g.beginPath(); g.moveTo(0, y); g.lineTo(S, y); g.stroke(); }
    g.fillStyle = '#fff3d6';
    for (const y of [85, 256, 426]) for (const x of [40, S - 40]) { g.beginPath(); g.arc(x, y, 9, 0, 6.283); g.fill(); } // pegs
    g.fillStyle = 'rgba(255,255,255,0.14)'; for (const y of [6, 176, 347]) g.fillRect(0, y, S, 6);
  } else if (kind === 'tower') {
    // A stack of plastic rings.
    const bands = ['#e2574c', '#f08a3c', '#f2c14e', '#4fb884', '#3f7fe0'];
    bands.forEach((col, k) => {
      const y = k * S / 5, h = S / 5;
      g.fillStyle = col; g.fillRect(0, y, S, h);
      g.fillStyle = 'rgba(255,255,255,0.3)'; g.fillRect(0, y + 10, S, 12); // the shine of plastic
      g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(0, y + h - 9, S, 9);
    });
  } else if (kind === 'shift') {
    // The pieces that move: a wooden train carriage.
    g.fillStyle = '#d8443c'; g.fillRect(0, 0, S, S);
    grain(g, S, '#5a1410', 40);
    g.fillStyle = '#ffd24a'; g.fillRect(0, 196, S, 120);
    g.fillStyle = '#d8443c';
    for (let x = 20; x < S; x += 128) { g.beginPath(); g.moveTo(x, 216); g.lineTo(x + 50, 256); g.lineTo(x, 296); g.lineTo(x + 30, 296); g.lineTo(x + 80, 256); g.lineTo(x + 30, 216); g.closePath(); g.fill(); }
    g.strokeStyle = 'rgba(70,14,10,0.6)'; g.lineWidth = 8; g.strokeRect(4, 4, S - 8, S - 8);
    g.fillStyle = '#fff3d6'; for (const [x, y] of [[40, 40], [S - 40, 40], [40, S - 40], [S - 40, S - 40]]) { g.beginPath(); g.arc(x, y, 12, 0, 6.283); g.fill(); }
  } else if (kind === 'wall') {
    // Night-time wallpaper: little stars and moons.
    span = 4;
    g.fillStyle = '#2a3266'; g.fillRect(0, 0, S, S);
    for (let x = 0; x < S; x += 64) { g.fillStyle = 'rgba(255,255,255,0.025)'; g.fillRect(x, 0, 32, S); }
    g.fillStyle = '#f4e3a8';
    const star = (x, y, r) => { g.beginPath(); for (let i = 0; i < 10; i++) { const a = i / 10 * 6.283 - 1.57, q = i % 2 ? r * 0.45 : r; g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); } g.closePath(); g.fill(); };
    for (const [x, y, r] of [[70, 80, 15], [330, 60, 10], [200, 210, 12], [440, 250, 16], [90, 360, 10], [300, 420, 14], [470, 460, 9]]) star(x, y, r);
    for (const [x, y] of [[200, 90], [400, 370], [60, 230]]) { g.beginPath(); g.arc(x, y, 17, 0, 6.283); g.fill(); g.fillStyle = '#2a3266'; g.beginPath(); g.arc(x + 8, y - 5, 15, 0, 6.283); g.fill(); g.fillStyle = '#f4e3a8'; }
    g.globalAlpha = 0.5; for (let i = 0; i < 40; i++) { g.beginPath(); g.arc(Math.random() * S, Math.random() * S, 1.6, 0, 6.283); g.fill(); } g.globalAlpha = 1;
  } else {
    // Floorboards.
    span = 4;
    const tones = ['#b98850', '#c2925a', '#ad7d47', '#c89a62', '#b68549', '#bd8d55', '#a97a44', '#c4955d'];
    for (let r = 0; r < 8; r++) {
      const y = r * 64;
      g.fillStyle = tones[r]; g.fillRect(0, y, S, 64);
      g.save(); g.beginPath(); g.rect(0, y, S, 64); g.clip(); g.translate(0, y); grain(g, S, '#5a3814', 9); g.restore();
      g.fillStyle = 'rgba(60,36,12,0.55)'; g.fillRect(0, y, S, 3);
      const joint = (r * 197 + 90) % S; g.fillRect(joint, y, 3, 64);
    }
  }
  const tex = toTexture(c);
  tex.repeat.set(2 / span, 2 / span);
  return tex;
}

// ---------- Orbital station surfaces ----------
// Flat painted panels with seams, bolts and stencils. Every kind of structure
// has its own colour, so the arena can be read at a glance.
function shade(hex, k) { // lighter (k > 0) or darker (k < 0)
  const c = new THREE.Color(hex);
  if (k > 0) c.lerp(new THREE.Color(0xffffff), k); else c.multiplyScalar(1 + k);
  return `#${c.getHexString()}`;
}
function stationTexture(kind, pal) {
  const S = 512;
  const [c, g] = canvas(S);
  const base = pal[kind], trim = pal.trim;
  let span = 4;
  const seam = (x, y, w, h) => { g.fillStyle = 'rgba(0,0,0,0.26)'; g.fillRect(x, y, w, h); g.fillStyle = 'rgba(255,255,255,0.2)'; g.fillRect(x + (w > h ? 0 : w), y + (w > h ? h : 0), w > h ? w : 2, w > h ? 2 : h); };
  const bolts = (pts) => { for (const [x, y] of pts) { g.fillStyle = 'rgba(0,0,0,0.28)'; g.beginPath(); g.arc(x, y, 4, 0, 6.283); g.fill(); g.fillStyle = 'rgba(255,255,255,0.3)'; g.beginPath(); g.arc(x - 1, y - 1, 1.8, 0, 6.283); g.fill(); } };
  g.fillStyle = base; g.fillRect(0, 0, S, S);
  // Wear: faint scuffs, so the paint is not perfectly flat.
  for (let i = 0; i < 420; i++) { g.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.028)' : 'rgba(0,0,0,0.03)'; g.fillRect(Math.random() * S, Math.random() * S, 3 + Math.random() * 14, 1 + Math.random() * 2); }
  if (kind === 'floor') {
    // Deck plates two metres across; every other one is a shade darker.
    for (const v of [0, 256]) { seam(v, 0, 3, S); seam(0, v, S, 3); }
    g.fillStyle = shade(base, -0.05); g.fillRect(259, 3, 253, 253); g.fillRect(3, 259, 253, 253);
    bolts([[16, 16], [240, 16], [16, 240], [240, 240], [272, 272], [496, 272], [272, 496], [496, 496]]);
  } else if (kind === 'wall') {
    // Hull panels, four metres wide, with one seam across and a vent.
    seam(0, 0, 4, S); seam(0, 0, S, 4); seam(0, 300, S, 3);
    for (let k = 0; k < 5; k++) { g.fillStyle = 'rgba(0,0,0,0.2)'; g.fillRect(360, 60 + k * 20, 110, 8); }
    bolts([[22, 24], [490, 24], [22, 280], [490, 280], [22, 324], [490, 324], [22, 490], [490, 490]]);
  } else if (kind === 'block') {
    // Structural pillars: dark, with an inset plate.
    for (const v of [0, 256]) { seam(v, 0, 4, S); seam(0, v, S, 4); }
    g.fillStyle = shade(base, 0.07); g.fillRect(26, 26, 204, 204); g.fillRect(282, 282, 204, 204);
    bolts([[18, 18], [238, 18], [18, 238], [238, 238], [274, 274], [494, 274], [274, 494], [494, 494]]);
  } else if (kind === 'cover') {
    // Cargo crates: ribbed sides and two straps.
    span = 2;
    for (let x = 40; x < S; x += 60) { g.fillStyle = 'rgba(0,0,0,0.1)'; g.fillRect(x, 0, 10, S); g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(x + 10, 0, 4, S); }
    g.fillStyle = shade(base, -0.22); g.fillRect(0, 140, S, 30); g.fillRect(0, 342, S, 30);
    g.strokeStyle = shade(base, -0.3); g.lineWidth = 10; g.strokeRect(5, 5, S - 10, S - 10);
  } else if (kind === 'deck') {
    // Catwalks: pale perforated plate.
    span = 2;
    for (let y = 34; y < S; y += 34) for (let x = 17 + ((y / 34) % 2) * 17; x < S; x += 34) { g.fillStyle = 'rgba(0,0,0,0.13)'; g.beginPath(); g.arc(x, y, 6, 0, 6.283); g.fill(); }
  } else if (kind === 'tower') {
    // The dive towers carry the accent colour; a seam every metre.
    span = 2;
    seam(0, 0, S, 5); seam(0, 250, S, 5);
    g.fillStyle = 'rgba(255,255,255,0.1)'; g.fillRect(0, 5, S, 40); g.fillRect(0, 255, S, 40);
  } else {
    // The parts that move: dark, with one band of chevrons in the accent.
    span = 2;
    g.fillStyle = trim; g.fillRect(0, 220, S, 72);
    g.fillStyle = base; for (let x = -40; x < S + 40; x += 92) { g.beginPath(); g.moveTo(x, 220); g.lineTo(x + 36, 256); g.lineTo(x, 292); g.lineTo(x + 30, 292); g.lineTo(x + 66, 256); g.lineTo(x + 30, 220); g.closePath(); g.fill(); }
    g.strokeStyle = 'rgba(255,255,255,0.12)'; g.lineWidth = 6; g.strokeRect(4, 4, S - 8, S - 8);
  }
  const tex = toTexture(c);
  tex.repeat.set(2 / span, 2 / span);
  return tex;
}

const matCache = {};
function material(kind) {
  const key = `${theme.station ? `s${STATION_THEMES.indexOf(theme)}` : THEMES.indexOf(theme)}/${kind}`;
  if (matCache[key]) return matCache[key];
  if (theme.station) {
    // vertexColors: every box is shaded darker towards its foot (see addBox).
    const map = stationTexture(kind, theme.pal);
    matCache[key] = low ? new THREE.MeshLambertMaterial({ map, vertexColors: true })
      : new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: kind === 'floor' ? 0.55 : 0.72, metalness: 0.05 });
    return matCache[key];
  }
  if (theme.toy) {
    const map = toyTexture(kind), plastic = kind === 'tower';
    matCache[key] = low ? new THREE.MeshLambertMaterial({ map })
      : new THREE.MeshStandardMaterial({ map, roughness: plastic ? 0.32 : kind === 'floor' ? 0.55 : 0.85, metalness: 0 });
    return matCache[key];
  }
  const [map, emissiveMap] = panelTextures(kind, theme.kinds[kind]);
  const common = { map, emissiveMap, emissive: 0xffffff, emissiveIntensity: kind === 'floor' ? 0.9 : 1.25 };
  matCache[key] = low
    ? new THREE.MeshLambertMaterial(common)
    : new THREE.MeshStandardMaterial({ ...common, roughness: kind === 'floor' ? 0.62 : 0.8, metalness: kind === 'floor' ? 0.25 : 0.12 });
  return matCache[key];
}
const edgeCache = {};
function edgeMaterial(color) {
  if (!edgeCache[color]) edgeCache[color] = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.6 });
  return edgeCache[color];
}

function addBox(x0, y0, z0, x1, y1, z1, kind, extra = {}) {
  const w = x1 - x0, h = y1 - y0, d = z1 - z0;
  const geo = new THREE.BoxGeometry(w, h, d);
  // Scale UVs so a tile is 2 m on every face.
  const uv = geo.attributes.uv;
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) {
    for (let i = 0; i < 4; i++) {
      const k = f * 4 + i;
      uv.setXY(k, uv.getX(k) * dims[f][0] / 2, uv.getY(k) * dims[f][1] / 2);
    }
  }
  // Baked shade: the sides of a box get darker towards the ground and its
  // underside is darkest, so things look planted instead of floating.
  {
    const pos = geo.attributes.position, nor = geo.attributes.normal, col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const ny = nor.getY(i), t = Math.min(1, Math.max(0, (pos.getY(i) + h / 2) / h)); // 0 at the foot, 1 at the top
      const v = ny > 0.5 ? 1 : ny < -0.5 ? 0.5 : 1 - 0.34 * Math.pow(1 - t, 1.6) * Math.min(1, 3 / h + 0.45);
      col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = v;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  const mesh = new THREE.Mesh(geo, material(kind));
  mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  mesh.receiveShadow = true;
  mesh.castShadow = !extra.floor;
  if (!extra.floor && !theme.plain) {
    // A thin glowing outline along every edge.
    mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMaterial(theme.kinds[kind].line)));
  }
  group.add(mesh);
  const b = { min: new THREE.Vector3(x0, y0, z0), max: new THREE.Vector3(x1, y1, z1), mesh, kind, ...extra };
  boxes.push(b);
  return b;
}
// Joins several geometries, each shifted by its own offset, into one.
function mergeGeometries(items, attrs) {
  const out = new THREE.BufferGeometry();
  for (const name of attrs) {
    const size = name === 'uv' ? 2 : 3;
    const total = items.reduce((n, it) => n + it.geo.attributes[name].count, 0);
    const arr = new Float32Array(total * size);
    let o = 0;
    for (const it of items) {
      const src = it.geo.attributes[name].array;
      if (name === 'position') {
        for (let i = 0; i < src.length; i += 3) { arr[o++] = src[i] + it.x; arr[o++] = src[i + 1] + it.y; arr[o++] = src[i + 2] + it.z; }
      } else { arr.set(src, o); o += src.length; }
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, size));
  }
  return out;
}
// Everything that never moves is drawn as one mesh per kind of surface (and
// one set of outlines), instead of one draw per box. With every portal view
// drawing the arena again, that adds up.
let merged = [];
function mergeStatics() {
  const byKind = {};
  for (const b of boxes) {
    if (b.mover) continue;
    const m = b.mesh, p = m.position;
    const k = byKind[b.kind] || (byKind[b.kind] = { faces: [], edges: [] });
    const flat = m.geometry.toNonIndexed();
    k.faces.push({ geo: flat, x: p.x, y: p.y, z: p.z });
    if (m.children[0]) k.edges.push({ geo: m.children[0].geometry, x: p.x, y: p.y, z: p.z });
    m.geometry.dispose();
    group.remove(m);
    b.mesh = null;
  }
  for (const kind of Object.keys(byKind)) {
    const k = byKind[kind];
    const mesh = new THREE.Mesh(mergeGeometries(k.faces, ['position', 'normal', 'uv', 'color']), material(kind));
    mesh.receiveShadow = true;
    mesh.castShadow = kind !== 'floor';
    group.add(mesh);
    merged.push(mesh);
    if (k.edges.length) {
      const lines = new THREE.LineSegments(mergeGeometries(k.edges, ['position']), edgeMaterial(theme.kinds[kind].line));
      group.add(lines);
      merged.push(lines);
    }
    for (const it of [...k.faces, ...k.edges]) it.geo.dispose();
  }
}

// A box that travels by (dx, dy, dz) when the arena shifts. Rising pieces
// are built sunk into the floor so nothing is left hanging. Returns its index.
function addMover(x0, y0, z0, x1, y1, z1, dx, dy, dz) {
  const box = addBox(x0, y0, z0, x1, y1, z1, 'shift', { mover: true });
  arena.movers.push({ box, from: box.min.clone(), size: box.max.clone().sub(box.min), d: new THREE.Vector3(dx, dy, dz) });
  return arena.movers.length - 1;
}

function shell() {
  const A = ARENA, T = 2, H = 16; // tall outer walls: room for portals high up
  addBox(-A - T, -1, -A - T, A + T, 0, A + T, 'floor', { floor: true });
  addBox(-A - T, 0, -A - T, A + T, H, -A, 'wall');
  addBox(-A - T, 0, A, A + T, H, A + T, 'wall');
  addBox(-A - T, 0, -A, -A, H, A, 'wall');
  addBox(A, 0, -A, A + T, H, A, 'wall');
}

// Pads: { kind, p: [x, y, z], on } where y is the surface height and `on` is
// the mover the pad rides, if any. Kinds: a weapon id, 'power' or 'ability'.
// Every pad refills a while after it is taken.
const B = (x0, y0, z0, x1, y1, z1, kind, extra) => addBox(x0 * K, y0, z0 * K, x1 * K, y1, z1 * K, kind, extra);
const M = (x0, y0, z0, x1, y1, z1, dx, dy, dz) => addMover(x0 * K, y0, z0 * K, x1 * K, y1, z1 * K, dx * K, dy, dz * K);
// Dive towers. They have their own bright colour so they stand out from the
// rest of the arena. Each step is one jetpack jump high (3.4 m).
// tower(sx): a stepped tower against the middle of the east (sx = 1) or west
// (sx = -1) wall, 10 m tall, with a long diving board at 6.8 m reaching out
// towards the centre. `board` is how far the board reaches (the x it ends at).
function tower(sx, board = 14) {
  const box = (x0, x1, hz, y0, y1) => B(Math.min(sx * x0, sx * x1), y0, -hz, Math.max(sx * x0, sx * x1), y1, hz, 'tower');
  box(20, 28, 4.5, 0, 3.4);
  box(23, 28, 3, 0, 6.8);
  box(25.6, 28, 1.8, 0, 10.2);
  box(board, 23, 1.2, 6.2, 6.8); // the diving board; its underside takes portals too
}
// cornerTower(s): a smaller stepped tower in the (-x, +z) corner for s = -1,
// or the (+x, -z) corner for s = 1.
function cornerTower(s) {
  const box = (x0, z0, h) => B(Math.min(s * x0, s * 28), 0, Math.min(-s * z0, -s * 28), Math.max(s * x0, s * 28), h, Math.max(-s * z0, -s * 28), 'tower');
  box(20.8, 20, 3.4);
  box(23.6, 22.9, 6.8);
  box(25.6, 25.3, 10.2);
}
// The two decks. Neither is symmetric: each is a handful of places with a
// character of their own, so a fight feels different depending on where it
// happens. Coordinates are in layout units (the arena is -28..28).
const cover = (x0, z0, x1, z1, h = 1.2) => B(x0, 0, z0, x1, h, z1, 'cover');
const ARENAS = [
  {
    // Hangar. West: a cargo bay, crates of every size and narrow lanes.
    // Middle: an L-shaped catwalk overhead and a lift under its corner.
    // East: an open launch deck under the big dive tower, long lines of sight.
    // North-east: a chicane of two walls. South-east: a balcony.
    name: 'Hangar',
    build() {
      shell();
      // --- cargo bay ---
      cover(-26, -7, -22, -3, 2.4); cover(-22, -6, -19, -3);
      cover(-25, 2, -21, 6); cover(-18, -1, -15, 3, 2.4);
      cover(-21, 9, -17, 12); cover(-27, 13, -23.5, 17, 3.6);
      cover(-16.5, -12, -13.5, -8.5); cover(-24, -15, -20, -12, 2.4);
      cover(-19, 15, -16, 18, 2.4);
      // the bay is walled off from the middle, with a gap to slip through
      B(-12, 0, -11, -11, 4.5, -1, 'block');
      B(-12, 0, 3, -11, 4.5, 12, 'block');
      // --- the catwalk: an L, five metres up, on three legs ---
      B(-11, 5, -2, 6, 5.6, 1, 'deck');
      B(3, 5, 1, 6, 5.6, 14, 'deck');
      B(-10.5, 0, -1.5, -8.5, 5, 0.5, 'block');
      B(3.5, 0, -1.5, 5.5, 5, 0.5, 'block');
      B(3.5, 0, 11.5, 5.5, 5, 13.5, 'block');
      // the lift in the crook of the L rises, taking its weapon with it
      const lift = M(-4.5, -2, 4.5, 0.5, 1, 9.5, 0, 2, 0);
      // --- the chicane ---
      B(8, 0, -25, 9, 4.5, -13, 'block');
      B(14, 0, -28, 15, 4.5, -17, 'block');
      // --- launch deck: open floor, the tower, and one wall that slides ---
      tower(1, 13);
      M(16, 0, 7, 17, 4.5, 16, -5, 0, 0);
      cover(21, -11, 23.4, -8.6); cover(11, -4, 13.4, -1.6);
      // --- balcony, with a step up to it ---
      B(18, 0, 19, 28, 3.2, 28, 'deck');
      cover(15, 21, 18, 26, 1.6);
      // --- the rest: a sliding wall in the north-west, two covers that grow, small towers in two corners ---
      M(-21, 0, -19, -12, 4.5, -18, 5, 0, 0);
      M(6.8, -2, -8.2, 9.2, 1.2, -5.8, 0, 2, 0);
      M(-7.2, -2, 15.8, -4.8, 1.2, 18.2, 0, 2, 0);
      cover(-3.2, -13.2, -0.8, -10.8); cover(9, 19.5, 11.4, 21.9);
      cornerTower(-1); cornerTower(1);
      arena.spawn = { player: [0, 23], bot: [0, -22] };
      arena.pads = [
        { kind: 'rifle', p: [-19.5, 0, -8.5] }, { kind: 'flamer', p: [-23, 0, 9.5] },
        { kind: 'shotgun', p: [11.5, 0, -20] }, { kind: 'launcher', p: [-2, 1, 7], on: lift },
        { kind: 'rail', p: [23, 3.2, 23.5] },
        { kind: 'power', p: [17, 0, -11] }, { kind: 'power', p: [-14.5, 0, 20] },
        { kind: 'ability', p: [-25, 0, -19] }, { kind: 'ability', p: [7, 0, 17] }, { kind: 'ability', p: [-6, 0, -8] },
      ];
    },
  },
  {
    // Atrium. A stepped platform sits off-centre to the west, with a lift on
    // top and the dive tower's board reaching it. Along the east wall runs a
    // raised gallery with stairs at its south end and a bridge across to the
    // platform. The north is a trench between two low walls.
    name: 'Atrium',
    build() {
      shell();
      // --- the stepped platform ---
      B(-13, 0, -7, 1, 1.2, 7, 'deck');
      B(-10.5, 0, -4.5, -1.5, 2.4, 4.5, 'deck');
      const top = M(-8, -2, -2, -4, 3.6, 2, 0, 2, 0);
      tower(-1, 13);
      // --- the gallery ---
      B(20, 0, -20, 28, 3.2, 12, 'deck');
      cover(20, 12, 28, 15, 2.1); cover(20, 15, 28, 18, 1.05);
      // a bridge from the gallery to the platform, on one leg
      B(1, 5.4, -1.5, 20, 6, 1.5, 'deck');
      B(9, 0, -1, 11, 5.4, 1, 'block');
      // --- the trench ---
      B(-14, 0, -17, 6, 2.4, -16, 'block');
      B(4, 0, -21, 16, 2.4, -20, 'block');
      // --- tall pillars, sliding walls, covers that grow ---
      B(-22, 0, 16, -18, 6, 20, 'block');
      B(12, 0, -12, 15, 6, -9, 'block');
      M(-18, 0, 10, -17, 4.5, 22, 0, 0, -8);
      M(10, 0, 6, 11, 4.5, 16, 6, 0, 0);
      M(-1.6, -2, 12.8, 1.6, 1.2, 15.2, 0, 2, 0);
      M(15, -2, -4.2, 17.4, 1.2, -1.8, 0, 2, 0);
      cover(-5.2, 17.8, -2.8, 20.2); cover(5, 20, 7.4, 22.4);
      cover(-21.2, -13.2, -18.8, -10.8); cover(13, 19, 15.4, 21.4, 2.4);
      cover(-11.2, -23.2, -8.8, -20.8);
      cornerTower(1);
      arena.spawn = { player: [0, 25], bot: [0, -24.5] };
      arena.pads = [
        { kind: 'rifle', p: [-21, 0, 7.5] }, { kind: 'shotgun', p: [-3, 1.2, 5.8] }, { kind: 'flamer', p: [-12, 1.2, -5.8] },
        { kind: 'launcher', p: [24, 3.2, -10] }, { kind: 'rail', p: [-6, 3.6, 0], on: top },
        { kind: 'power', p: [10, 0, -18] }, { kind: 'power', p: [-23, 0, -22] },
        { kind: 'ability', p: [6, 0, 9] }, { kind: 'ability', p: [-16, 0, -8] }, { kind: 'ability', p: [24, 0, 22] },
      ];
    },
  },
];
export const ARENA_COUNT = ARENAS.length;

// ---------------------------------------------------------------------------
// Scenery: none of this collides with anything.
// ---------------------------------------------------------------------------
const SKY_VERT = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
// Gradient sky with twinkling stars and a big planet low over the horizon.
const SKY_FRAG = /* glsl */`
varying vec3 vDir;
uniform vec3 uTop, uHor, uPlanet, uFogCol, uPlanetDir;
uniform float uTime, uDim, uFog;
float hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y, 0.0, 1.0);
  vec3 col = mix(uHor, uTop, pow(h, 0.5));
  col += uHor * 0.7 * exp(-abs(d.y) * 8.0);
  float s = hash(floor(d * 380.0));
  col += vec3(step(0.9972, s) * smoothstep(0.03, 0.3, d.y) * (0.55 + 0.45 * sin(uTime * 2.0 + s * 90.0)));
  vec3 pdir = normalize(uPlanetDir);
  float pd = distance(d, pdir);
  float shade = 0.5 + 0.5 * dot(normalize(d - pdir), normalize(vec3(-0.7, 0.55, 0.1)));
  float bands = 0.88 + 0.12 * sin((d.y - pdir.y) * 160.0);
  col = mix(col, uPlanet * (0.25 + 0.75 * shade) * bands, smoothstep(0.172, 0.166, pd));
  col += uPlanet * 0.3 * exp(-pd * 6.0);
  col *= 1.0 - 0.85 * uDim;
  col = mix(col, uFogCol, uFog);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
const LAVA_FRAG = /* glsl */`
varying vec2 vUv;
uniform float uTime, uAmount;
void main() {
  vec2 p = vUv * 18.0;
  float n = sin(p.x + uTime * 0.9) * sin(p.y * 1.3 - uTime * 0.7) + 0.5 * sin(p.x * 2.3 - p.y * 1.7 + uTime * 1.6);
  n = 0.5 + 0.35 * n;
  vec3 col = mix(vec3(1.0, 0.22, 0.02), vec3(1.0, 0.8, 0.2), smoothstep(0.55, 0.95, n));
  gl_FragColor = vec4(col * (0.9 + 0.6 * n), uAmount * (0.55 + 0.3 * n));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
const UV_VERT = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

// Markings painted on the floor: frame, centre rings, lanes and spawn marks.
function floorDecal(color, tape = false) {
  const S = 1024;
  const [c, g] = canvas(S);
  const m = (v) => (v + ARENA) / (ARENA * 2) * S; // metres -> pixels
  g.strokeStyle = color; g.fillStyle = color; g.lineCap = 'butt';
  g.globalAlpha = 0.9; g.lineWidth = 5;
  const E = ARENA - 1.6;
  g.strokeRect(m(-E), m(-E), m(E) - m(-E), m(E) - m(-E));
  g.globalAlpha = 0.55; g.lineWidth = 3;
  for (const r of [7.8, 18, 18.9]) { g.beginPath(); g.arc(S / 2, S / 2, r / (ARENA * 2) * S, 0, 6.283); g.stroke(); }
  if (theme.station) g.globalAlpha = 0; // the station keeps its floor quieter: no cross, no brackets
  g.setLineDash([18, 14]);
  g.beginPath(); g.moveTo(m(-E), S / 2); g.lineTo(m(E), S / 2); g.moveTo(S / 2, m(-E)); g.lineTo(S / 2, m(E)); g.stroke();
  g.setLineDash([]);
  // corner brackets
  g.globalAlpha = theme.station ? 0 : 0.9; g.lineWidth = 7;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    g.beginPath(); g.moveTo(m(sx * (E - 3)), m(sz * (E - 8))); g.lineTo(m(sx * (E - 3)), m(sz * (E - 3))); g.lineTo(m(sx * (E - 8)), m(sz * (E - 3))); g.stroke();
  }
  // spawn marks: chevrons pointing into the arena
  for (const [sx, sz] of [arena.spawn.player, arena.spawn.bot]) {
    const dir = sz > 0 ? -1 : 1;
    g.globalAlpha = 0.8; g.lineWidth = 6;
    g.beginPath(); g.arc(m(sx), m(sz), 1.6 / (ARENA * 2) * S, 0, 6.283); g.stroke();
    for (let k = 1; k <= 3; k++) {
      g.globalAlpha = 0.9 - k * 0.2;
      g.beginPath(); g.moveTo(m(sx - 1.3), m(sz + dir * (1.8 + k))); g.lineTo(m(sx), m(sz + dir * (2.8 + k))); g.lineTo(m(sx + 1.3), m(sz + dir * (1.8 + k))); g.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.generateMipmaps = true;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(ARENA * 2, ARENA * 2), new THREE.MeshBasicMaterial({
    // In the toy shop the markings are strips of masking tape, not light.
    map: tex, transparent: true, opacity: tape ? 0.5 : 0.55, blending: tape ? THREE.NormalBlending : THREE.AdditiveBlending, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.012;
  return mesh;
}

// Towers beyond the walls, with lit windows.
function skyline(color, dark = false) {
  const [c, g] = canvas(128);
  g.fillStyle = dark ? '#121029' : '#05060c';
  g.fillRect(0, 0, 128, 128);
  // In the toy shop these are the shapes of furniture in the dark: no lit windows.
  for (let y = 6; y < 128; y += 14) for (let x = 6; x < 128; x += 12) {
    if (!dark && Math.random() < 0.2) { g.fillStyle = color; g.globalAlpha = 0.2 + Math.random() * 0.45; g.fillRect(x, y, 6, 8); }
  }
  const tex = toTexture(c);
  const items = [];
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 44; i++) {
    const a = i / 44 * 6.283 + rnd() * 0.1, r = ARENA * 1.6 + rnd() * 46;
    const w = 8 + rnd() * 12, h = 16 + rnd() * 50;
    const geo = new THREE.BoxGeometry(w, h, w);
    const uv = geo.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * w / 6, uv.getY(k) * h / 6);
    geo.rotateY(rnd() * 3);
    items.push({ geo: geo.toNonIndexed(), x: Math.cos(a) * r, y: h / 2 - 2, z: Math.sin(a) * r });
    geo.dispose();
  }
  // one mesh for the whole skyline
  const mesh = new THREE.Mesh(mergeGeometries(items, ['position', 'uv']), new THREE.MeshBasicMaterial({ map: tex }));
  for (const it of items) it.geo.dispose();
  return mesh;
}

// A flat sign: text painted on a transparent plane.
function sign(text, height, color, opacity = 1) {
  const [c, g] = canvas(512);
  c.height = 256;
  g.font = '700 200px Fredoka, "Arial Rounded MT Bold", Arial, sans-serif';
  const w = Math.min(500, g.measureText(text).width);
  g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 256, 134, 500);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(height * 2, height), new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity, depthWrite: false, fog: true }));
  mesh.userData.w = w / 256 * height;
  return mesh;
}
// What dresses a station deck. Unlike the surfaces, all of this is placed by
// hand and appears once: soft shadows where things meet the floor, one accent
// stripe round the hull, a bay letter on each wall, a number at each spawn,
// and two solar wings outside.
function stationDecor() {
  const A = ARENA, pal = theme.pal;
  // 1. Contact shadows, painted from the footprints of everything that stands on the floor.
  {
    const S = 1024, [c, g] = canvas(S), m = (v) => (v + A + 2) / (A * 2 + 4) * S;
    g.shadowColor = 'rgba(0,0,0,0.75)'; g.shadowBlur = 16; g.fillStyle = 'rgba(0,0,0,0.42)';
    for (const b of boxes) {
      if (b.floor || b.mover || b.min.y > 0.4) continue;
      g.fillRect(m(b.min.x), m(b.min.z), m(b.max.x) - m(b.min.x), m(b.max.z) - m(b.min.z));
    }
    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    const sh = new THREE.Mesh(new THREE.PlaneGeometry(A * 2 + 4, A * 2 + 4), new THREE.MeshBasicMaterial({
      map: tex, transparent: true, opacity: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    }));
    sh.rotation.x = -Math.PI / 2;
    sh.position.y = 0.008;
    decor.add(sh);
  }
  // 2. One stripe of the accent colour round the hull, at shoulder height.
  const stripe = new THREE.MeshBasicMaterial({ color: pal.trim });
  for (const [w, d, x, z] of [[A * 2, 0.06, 0, -A + 0.03], [A * 2, 0.06, 0, A - 0.03], [0.06, A * 2, -A + 0.03, 0], [0.06, A * 2, A - 0.03, 0]]) {
    const s = new THREE.Mesh(new THREE.BoxGeometry(w, 0.28, d), stripe);
    s.position.set(x, 1.5, z);
    decor.add(s);
  }
  // 3. A bay letter high on each wall, slightly off-centre, like real signage.
  [['A', 0, -A + 0.06, 0], ['B', A - 0.06, 0, -Math.PI / 2], ['C', 0, A - 0.06, Math.PI], ['D', -A + 0.06, 0, Math.PI / 2]].forEach(([ch, x, z, ry], k) => {
    const s = sign(ch, 7, shade(pal.wall, -0.32), 0.9);
    const off = (k % 2 ? -1 : 1) * A * 0.42;
    s.position.set(x + (x === 0 ? off : 0), 9.5, z + (z === 0 ? off : 0));
    s.rotation.y = ry;
    decor.add(s);
  });
  // 4. A number painted on the floor at each end.
  [[arena.spawn.player, '1'], [arena.spawn.bot, '2']].forEach(([sp, ch]) => {
    const s = sign(ch, 9, '#ffffff', 0.5);
    s.rotation.x = -Math.PI / 2;
    s.rotation.z = sp[1] > 0 ? 0 : Math.PI;
    s.position.set(sp[0] - 9 * Math.sign(sp[1]), 0.014, sp[1] - Math.sign(sp[1]) * 1);
    decor.add(s);
  });
  // 5. Overhead: two trusses span the deck, not evenly spaced, with work lamps
  //    hanging from them. Nothing up here can be touched; it gives the place a roof line.
  const steel = new THREE.MeshLambertMaterial({ color: 0x5d6778 }), lampMat = new THREE.MeshBasicMaterial({ color: 0xfff2d8 });
  for (const [z, hgt] of [[-A * 0.38, 24], [A * 0.3, 21.5]]) {
    const span = A * 1.1, rise = hgt - 16.4, run = A + 1 - span / 2, len = Math.hypot(run, rise);
    const mid = new THREE.Mesh(new THREE.BoxGeometry(span, 1.1, 1.1), steel);
    mid.position.set(0, hgt, z);
    decor.add(mid);
    for (const sx of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(len, 0.9, 0.9), steel);
      leg.position.set(sx * (span / 2 + run / 2), 16.4 + rise / 2, z);
      leg.rotation.z = -sx * Math.atan2(rise, run);
      decor.add(leg);
    }
    for (const x of [-span * 0.34, -span * 0.08, span * 0.21, span * 0.4]) {
      const rod = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.2, 0.12), steel);
      rod.position.set(x, hgt - 1.6, z);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.3, 1.1), lampMat);
      lamp.position.set(x, hgt - 2.8, z);
      decor.add(rod, lamp);
    }
  }
  // 6. Conduits along two of the walls only, with drops at uneven intervals.
  const pipe = new THREE.MeshLambertMaterial({ color: 0x8b95a6 }), pipe2 = new THREE.MeshLambertMaterial({ color: pal.trim });
  for (const [k, y, r, m] of [[0, 12.4, 0.28, pipe], [1, 13.3, 0.18, pipe2]]) {
    const north = new THREE.Mesh(new THREE.CylinderGeometry(r, r, A * 1.5, 8).rotateZ(Math.PI / 2), m);
    north.position.set(-A * 0.2 + k * 3, y, -A + 0.4);
    const east = new THREE.Mesh(new THREE.CylinderGeometry(r, r, A * 1.2, 8).rotateX(Math.PI / 2), m);
    east.position.set(A - 0.4, y, A * 0.3 - k * 4);
    decor.add(north, east);
  }
  for (const x of [-A * 0.78, -A * 0.31, -A * 0.22, A * 0.36]) {
    const drop = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 5.4, 8), pipe);
    drop.position.set(x, 9.7, -A + 0.4);
    decor.add(drop);
  }
  // 7. Outside: two solar wings on a truss, instead of a skyline.
  const [pc, pg] = canvas(256);
  pg.fillStyle = '#0d1a3a'; pg.fillRect(0, 0, 256, 256);
  pg.strokeStyle = '#2d4f9a'; pg.lineWidth = 3;
  for (let v = 0; v <= 256; v += 32) { pg.beginPath(); pg.moveTo(v, 0); pg.lineTo(v, 256); pg.moveTo(0, v); pg.lineTo(256, v); pg.stroke(); }
  pg.strokeStyle = '#8fb4ff'; pg.lineWidth = 6; pg.strokeRect(3, 3, 250, 250);
  const ptex = toTexture(pc);
  ptex.repeat.set(5, 2);
  const panelMat = new THREE.MeshBasicMaterial({ map: ptex, side: THREE.DoubleSide });
  const trussMat = new THREE.MeshBasicMaterial({ color: 0x6f7a8e });
  for (const sx of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.PlaneGeometry(90, 34), panelMat);
    wing.position.set(sx * (A + 62), 30, -18 * sx);
    wing.rotation.set(-0.5, sx * 0.25, 0);
    const truss = new THREE.Mesh(new THREE.BoxGeometry(64, 1.6, 1.6), trussMat);
    truss.position.set(sx * (A + 30), 24, -18 * sx);
    truss.rotation.z = sx * 0.2;
    decor.add(wing, truss);
  }
}

function buildDecor() {
  while (decor.children.length) {
    const o = decor.children[0];
    decor.remove(o);
    o.traverse((n) => { if (n.geometry) n.geometry.dispose(); if (n.material && n.material.map) n.material.map.dispose(); });
  }
  const line = theme.kinds.wall.line;
  // A glowing rail along the top of the outer walls, and one at their foot.
  const railMat = new THREE.MeshBasicMaterial({ color: line });
  const A = ARENA;
  for (const [w, d, x, z] of theme.plain ? [] : [[A * 2, 0.16, 0, -A + 0.08], [A * 2, 0.16, 0, A - 0.08], [0.16, A * 2, -A + 0.08, 0], [0.16, A * 2, A - 0.08, 0]]) {
    const top = new THREE.Mesh(new THREE.BoxGeometry(w, 0.22, d), railMat);
    top.position.set(x, 9.02, z);
    const foot = new THREE.Mesh(new THREE.BoxGeometry(w, 0.06, d), railMat);
    foot.position.set(x, 0.05, z);
    decor.add(top, foot);
  }
  // Light masts in the corners, above the play area.
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    // Toy shop: paper lanterns instead of beacons.
    const bulb = new THREE.Mesh(theme.toy ? new THREE.SphereGeometry(1.5, 16, 12) : new THREE.OctahedronGeometry(0.7), new THREE.MeshBasicMaterial({ color: sx * sz > 0 ? theme.lamps[0] : theme.lamps[1] }));
    bulb.position.set(sx * (A + 1), theme.toy ? 18.2 : 10.6, sz * (A + 1));
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.2, 1.8, 6), new THREE.MeshBasicMaterial({ color: 0x0c0f18 }));
    mast.position.set(sx * (A + 1), 9.6, sz * (A + 1));
    if (!theme.station) decor.add(bulb);
    if (!theme.plain) decor.add(mast);
  }
  decor.add(floorDecal(theme.station ? '#ffffff' : theme.toy ? '#f6ecd6' : `#${new THREE.Color(theme.glow).getHexString()}`, !!theme.plain));
  if (theme.station) stationDecor(); else decor.add(skyline(`#${new THREE.Color(theme.glow).getHexString()}`, !!theme.toy));
}

// Call once: sky, lights, fog and the containers for the level.
// opts.low picks cheaper materials and no shadows (phones).
export function initWorld(sc, opts = {}) {
  scene = sc;
  low = !!opts.low;
  group = new THREE.Group();
  decor = new THREE.Group();
  scene.add(group, decor);
  const add = (l) => { scene.add(l); lights.push({ light: l, base: l.intensity }); return l; };
  hemi = add(new THREE.HemisphereLight(0x9db4ff, 0x241c3a, low ? 1.9 : 1.5));
  sun = add(new THREE.DirectionalLight(0xffffff, low ? 1.7 : 2.4));
  sun.position.set(36, 62, 24);
  {
    sun.castShadow = !low;
    sun.shadow.mapSize.set(2048, 2048);
    const sc2 = sun.shadow.camera;
    sc2.left = -64; sc2.right = 64; sc2.top = 64; sc2.bottom = -64; sc2.near = 5; sc2.far = 170;
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.04;
  }
  for (const x of [-30, 30]) for (const z of [-30, 30]) {
    const l = add(new THREE.PointLight(0xffffff, 620, 70, 2));
    l.position.set(x, 9, z);
    lamps.push(l);
  }
  sky = new THREE.Mesh(new THREE.SphereGeometry(215, 32, 16), new THREE.ShaderMaterial({
    vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      uTop: { value: new THREE.Color() }, uHor: { value: new THREE.Color() }, uPlanet: { value: new THREE.Color() },
      uFogCol: { value: new THREE.Color(0x1b2533) }, uPlanetDir: { value: new THREE.Vector3(-0.55, 0.32, -0.77) },
      uTime: { value: 0 }, uDim: { value: 0 }, uFog: { value: 0 },
    },
  }));
  sky.frustumCulled = false;
  scene.add(sky);
  lava = new THREE.Mesh(new THREE.PlaneGeometry(ARENA * 2, ARENA * 2), new THREE.ShaderMaterial({
    vertexShader: UV_VERT, fragmentShader: LAVA_FRAG, transparent: true, depthWrite: false,
    uniforms: { uTime: { value: 0 }, uAmount: { value: 0 } },
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  }));
  lava.rotation.x = -Math.PI / 2;
  lava.position.y = 0.03;
  lava.visible = false;
  scene.add(lava);
  // Dust drifting in the air.
  const n = low ? 120 : 260, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    pos[i * 3] = (Math.random() * 2 - 1) * ARENA;
    pos[i * 3 + 1] = 0.4 + Math.random() * 8;
    pos[i * 3 + 2] = (Math.random() * 2 - 1) * ARENA;
  }
  const mg = new THREE.BufferGeometry();
  mg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  motes = new THREE.Points(mg, new THREE.PointsMaterial({ size: 0.07, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
  motes.frustumCulled = false;
  scene.add(motes);
  scene.background = new THREE.Color(0x05070d);
  scene.fog = new THREE.Fog(0x0a1026, 75, 205);
}

export function loadArena(i) {
  for (const b of boxes) {
    if (!b.mesh) continue;
    group.remove(b.mesh);
    b.mesh.traverse((n) => { if (n.geometry) n.geometry.dispose(); });
  }
  for (const m of merged) { group.remove(m); m.geometry.dispose(); }
  merged = [];
  boxes.length = 0;
  arena.movers = [];
  arena.index = i;
  arena.name = ARENAS[i].name;
  arena.shift = 0;
  theme = STATION ? STATION_THEMES[i % STATION_THEMES.length] : TOY ? TOY_THEME : THEMES[i % THEMES.length];
  ARENAS[i].build();
  mergeStatics();
  arena.pads = arena.pads.map((p) => ({ ...p, p: [p.p[0] * K, p.p[1], p.p[2] * K] }));
  arena.spawn = { player: arena.spawn.player.map((v) => v * K), bot: arena.spawn.bot.map((v) => v * K) };
  // Dress the place to match.
  arena.fogColor.set(theme.fog);
  scene.fog.color.set(theme.fog);
  hemi.color.set(theme.hemiSky); hemi.groundColor.set(theme.hemiGround);
  sun.color.set(theme.sun);
  lamps.forEach((l, k) => l.color.set(theme.lamps[(k === 0 || k === 3) ? 0 : 1]));
  const u = sky.material.uniforms;
  u.uTop.value.set(theme.skyTop); u.uHor.value.set(theme.skyHorizon); u.uPlanet.value.set(theme.planet);
  motes.material.color.set(theme.glow);
  buildDecor();
}

// Graphics quality. `cheap` swaps the surfaces to simpler materials (takes
// effect the next time an arena is loaded); `shadows` turns the sun's shadow on or off.
export function setWorldQuality(cheap, shadows) {
  if (cheap !== low) {
    low = cheap;
    for (const k of Object.keys(matCache)) { matCache[k].dispose(); delete matCache[k]; }
  }
  sun.castShadow = shadows;
}

// Per-frame scenery animation.
export function updateWorld(time, dt) {
  sky.material.uniforms.uTime.value = time;
  lava.material.uniforms.uTime.value = time;
  const p = motes.geometry.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let y = p.getY(i) + dt * (0.12 + (i % 5) * 0.03);
    if (y > 8.6) y = 0.3;
    p.setY(i, y);
    p.setX(i, p.getX(i) + Math.sin(time * 0.4 + i) * dt * 0.08);
  }
  p.needsUpdate = true;
}

// Event effects on the scenery: fog (0..1), blackout (0..1) and lava (0..1).
export function setAtmosphere(fog, dark, lavaAmount) {
  const u = sky.material.uniforms;
  u.uFog.value = fog;
  u.uDim.value = dark;
  u.uFogCol.value.copy(scene.fog.color);
  lava.visible = lavaAmount > 0.01;
  lava.material.uniforms.uAmount.value = lavaAmount;
  motes.material.opacity = 0.55 * (1 - fog);
}

// Moves every mover to `t` of the way (0 = home, 1 = shifted).
export function setShift(t) {
  arena.shift = t;
  const k = t * t * (3 - 2 * t);
  for (const m of arena.movers) {
    m.box.min.copy(m.from).addScaledVector(m.d, k);
    m.box.max.copy(m.box.min).add(m.size);
    m.box.mesh.position.copy(m.box.min).addScaledVector(m.size, 0.5);
  }
}
// How far mover `i` has travelled from home.
export function moverOffset(i, out) {
  const m = arena.movers[i];
  return out.copy(m.box.min).sub(m.from);
}

const _n = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];

// Ray against all boxes. Returns { t, box, axis, sign, normal } or null.
// Boxes containing the origin are ignored.
export function rayBoxes(o, d, maxT, skipFloor = false) {
  let best = null;
  const oa = [o.x, o.y, o.z], da = [d.x, d.y, d.z];
  for (const b of boxes) {
    if (skipFloor && b.floor) continue;
    const mn = [b.min.x, b.min.y, b.min.z], mx = [b.max.x, b.max.y, b.max.z];
    let tmin = 0, tmax = maxT, axis = -1, sign = 0, ok = true;
    for (let a = 0; a < 3; a++) {
      if (Math.abs(da[a]) < 1e-9) {
        if (oa[a] < mn[a] || oa[a] > mx[a]) { ok = false; break; }
        continue;
      }
      let t1 = (mn[a] - oa[a]) / da[a], t2 = (mx[a] - oa[a]) / da[a], s = -1;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; s = 1; }
      if (t1 > tmin) { tmin = t1; axis = a; sign = s; }
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) { ok = false; break; }
    }
    if (!ok || axis < 0) continue;
    if (!best || tmin < best.t) best = { t: tmin, box: b, axis, sign };
  }
  if (best) best.normal = _n[best.axis].clone().multiplyScalar(best.sign);
  return best;
}

export function pointInBoxes(p, except = null) {
  for (const b of boxes) {
    if (b === except) continue;
    if (p.x > b.min.x && p.x < b.max.x && p.y > b.min.y && p.y < b.max.y && p.z > b.min.z && p.z < b.max.z) return b;
  }
  return null;
}
