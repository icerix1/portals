import * as THREE from 'three';
import { initWorld, loadArena, updateWorld, setAtmosphere, setWorldQuality, setShift, moverOffset, arena, lights, ARENA_COUNT, boxes, rayBoxes, pointInBoxes, ARENA } from './world.js';
import { PortalPair, PortalRenderer, LINKED, ALL_PORTALS, tracePortals, PW, PH, PLAYER_COLORS, BOT_COLORS } from './portals.js';
import { Bot, DIFFICULTY, STYLES, rayFighter, BODY_Y } from './bot.js';
import { makeFighter, makePaws, paintFighter, animateFighter, holdWeapon } from './fighter.js';
import { WEAPONS, MELEE, weaponIndex, buildWeapon, newInventory } from './weapons.js';
import { HX, HY, moveAxis, depenetrate, jetpack } from './physics.js';
import { net } from './net.js';
import { CLASSIC } from './look.js';
import { Sketch } from './sketch.js';

// The rounded interface goes with every look but the old one. The arena
// textures have lettering, so the font has to be ready before they are drawn.
document.body.classList.toggle('toy', !CLASSIC);
if (!CLASSIC) { try { await document.fonts.load('700 40px Fredoka'); } catch { /* it falls back to another round font */ } }
import { initAudio, setVolume, setListener, sfx, sfxAt, music } from './audio.js';

const $ = (id) => document.getElementById(id);
const canvas = $('game');
const clampN = THREE.MathUtils.clamp;
const smooth = (x) => { const t = clampN(x, 0, 1); return t * t * (3 - 2 * t); };
const bump = (x) => (x <= 0 || x >= 1 ? 0 : Math.sin(Math.PI * x));

// ---------- Saved profile and settings ----------
const save = {
  difficulty: 'normal', style: 'random', target: 5, events: false, invertY: false,
  sens: 1, fov: 78, music: 0.5, sfx: 0.8,
  fighters: 2, mode: 'bots', sketch: true, name: 'Player', suit: '#3a6bd8', glow: '#7de3ff', wins: 0, losses: 0,
  quality: 'auto', assist: true, vibrate: true, tutorial: false, career: null,
  binds: null, // keyboard: action -> key
  layout: {}, btnScale: 1, // touch buttons moved by the player: id -> [x, y] as fractions of the screen
};
const newCareer = () => ({ matches: 0, rounds: 0, roundsWon: 0, shots: 0, hits: 0, dealt: 0, taken: 0, portals: 0, trips: 0, portalKills: 0, time: 0, streak: 0, bestStreak: 0, kills: {} });
// The save keeps its original key so existing progress carries over the rename.
try { Object.assign(save, JSON.parse(localStorage.getItem('breach-save')) || {}); } catch { /* storage unavailable */ }
save.career = Object.assign(newCareer(), save.career || {});
function persist() {
  try { localStorage.setItem('breach-save', JSON.stringify(save)); } catch { /* storage unavailable */ }
}

// ---------- Render ----------
// Touch layout or keyboard-and-mouse layout. The first guess comes from the
// device's main pointer (a laptop that merely has a touch screen counts as a
// computer); after that it follows whatever is actually used (see setInputMode).
let isTouch = window.matchMedia('(pointer: coarse)').matches;
document.body.classList.toggle('touch', isTouch);
// Graphics quality: how sharp the picture and the portal views are, how many
// portal views are drawn at once, shadows, material cost and effect density.
const QUALITY = {
  low: { ratio: 1, portal: 0.5, views: 2, shadows: false, cheap: true, fx: 0.5 },
  medium: { ratio: 1.25, portal: 0.75, views: 3, shadows: false, cheap: false, fx: 1 },
  high: { ratio: 1.75, portal: 1, views: 4, shadows: true, cheap: false, fx: 1 },
};
if (!QUALITY[save.quality]) save.quality = isTouch ? 'low' : 'high';
let Q = QUALITY[save.quality];
// Antialiasing is fixed when the renderer is made, so it follows the quality saved at load.
const renderer = new THREE.WebGLRenderer({ canvas, antialias: save.quality !== 'low', powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, Q.ratio));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
// Shadows on computers only. The map is refreshed once per frame (see step),
// not once per portal view.
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(save.fov, 1, 0.05, 260);
const sketch = new Sketch(renderer);
camera.rotation.order = 'YXZ';
scene.add(camera);
initWorld(scene, { low: Q.cheap });
setWorldQuality(Q.cheap, Q.shadows);
loadArena(0);
const myPortals = new PortalPair(scene, PLAYER_COLORS);
const botPortals = new PortalPair(scene, BOT_COLORS);
const portalRenderer = new PortalRenderer();
portalRenderer.maxViews = Q.views;

// Automatic resolution: if frames come in slow the picture is drawn a little
// smaller (and stretched), and it sharpens again when there is time to spare.
const perf = { acc: 0, n: 0, scale: 1, settle: 3 };
function adaptResolution(rawDt) {
  if (document.hidden || rawDt > 0.5) return;
  if (perf.settle > 0) { perf.settle -= rawDt; return; } // loading hitches do not count
  perf.acc += rawDt; perf.n++;
  if (perf.n < 40) return;
  const avg = perf.acc / perf.n;
  perf.acc = 0; perf.n = 0;
  let next = perf.scale;
  if (avg > 1 / 45) next = Math.max(0.5, perf.scale - 0.12);
  else if (avg < 1 / 57) next = Math.min(1, perf.scale + 0.05);
  // Already as small as it gets and still slow: draw fewer portal views.
  if (next === perf.scale) {
    if (perf.scale <= 0.5 && avg > 1 / 32 && portalRenderer.maxViews > 1) portalRenderer.maxViews--;
    return;
  }
  perf.scale = next;
  perf.settle = 0.5;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, Q.ratio) * perf.scale);
  resize();
}
function resize() {
  renderer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  const s = renderer.getDrawingBufferSize(new THREE.Vector2());
  const k = Q.portal;
  portalRenderer.resize(Math.round(s.x * k), Math.round(s.y * k), s.x, s.y);
}
window.addEventListener('resize', resize);
resize();

// ---------- Player ----------
const EYE = 0.7;
const player = {
  pos: new THREE.Vector3(), vel: new THREE.Vector3(),
  yaw: 0, pitch: 0, roll: 0, onGround: false, hp: 100, inPortal: null, stride: 0, airT: 0,
  fx: { quad: 0, haste: 0, shield: 0, guard: 0 }, // power-ups: seconds left, or shield points
  regenWait: 0,
  jet: { fuel: 1, rest: 0 }, jetSnd: 0, punchT: 0, punchCd: 0, punchHand: 0, dashT: 0,
};
// Only the sidearm at the start of a round; the rest come from the pads.
const freshAmmo = () => { const { ammo, reserve, owned, slots, slot } = newInventory(); return { ammo, reserve, owned, slots, slot }; };
const game = {
  state: 'gate', // gate | menu | playing | paused | over
  phase: 'countdown', // countdown | fight | roundEnd | replay
  phaseT: 0, round: 0, you: 0, bot: 0, time: 0, lastCount: 0, roundTime: 0,
  weapon: 0, ...freshAmmo(), fireCd: 0, swapT: 0, pumpT: 0,
  firing: false, triggerHeld: false, nextPortal: 0, portalCd: 0, kick: 0,
  hurt: 0, hurtFrom: null, annT: 0, beat: 0, tab: 'play', botStyle: 'trickster', sudden: false, fists: false,
  ability: null, abilityCd: 0, shake: 0, assistSlow: 1, tutorial: false,
};
const newStats = () => ({ shots: 0, hits: 0, dealt: 0, taken: 0, portals: 0, trips: 0, time: 0 });
let stats = newStats();
// Things the current event changes; the bot reads it too.
const env = { gravity: 22, invert: false, sight: 100, aimMul: 1, ice: false, lava: false, cloak: 0, noRegen: false };

// The player's body: shown in the lobby, through portals and in the replay.
const avatar = makeFighter(save.suit, save.glow);
holdWeapon(avatar, buildWeapon('rifle'));
avatar.visible = false;
scene.add(avatar);
const castShadows = (o) => o.traverse((n) => { if (n.isMesh) n.castShadow = true; });
castShadows(avatar);
function paintAvatar() {
  paintFighter(avatar, save.suit, save.glow);
  fists.paint(save.suit, save.glow);
}

// First-person weapons: one model per weapon, only the one in hand is shown.
const gun = new THREE.Group();
const views = WEAPONS.map((w) => {
  const m = buildWeapon(w.id);
  m.visible = false;
  gun.add(m);
  return m;
});
camera.add(gun);
// The fists live in the same group as the guns, so they share its sway.
const fists = makePaws(save.suit, save.glow);
fists.group.visible = false;
gun.add(fists.group);
const muzzle = new THREE.PointLight(0xffffff, 0, 12, 2);
muzzle.position.set(0.2, -0.1, -0.8);
camera.add(muzzle);

// ---------- Particles and tracers ----------
// Effects fired during a round are also logged so the replay can show them again.
const rec = { frames: [], fx: [], on: false };

const PMAX = 800;
const pGeo = new THREE.BufferGeometry();
const pPos = new Float32Array(PMAX * 3), pCol = new Float32Array(PMAX * 3);
pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
const pPoints = new THREE.Points(pGeo, new THREE.PointsMaterial({
  size: 0.16, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
}));
pPoints.frustumCulled = false;
scene.add(pPoints);
const parts = Array.from({ length: PMAX }, () => ({ life: 0, vel: new THREE.Vector3(), pos: new THREE.Vector3(), col: new THREE.Color() }));
let pNext = 0;
const _col = new THREE.Color();
function burst(pos, color, n, speed = 5) {
  if (rec.on) rec.fx.push({ t: game.time, k: 'b', pos: pos.clone(), color, n, speed });
  _col.set(color);
  n = Math.ceil(n * Q.fx);
  for (let i = 0; i < n; i++) {
    const p = parts[pNext]; pNext = (pNext + 1) % PMAX;
    p.life = 0.3 + Math.random() * 0.5;
    p.pos.copy(pos);
    p.vel.set(Math.random() - 0.5, Math.random() - 0.3, Math.random() - 0.5).normalize().multiplyScalar(speed * (0.3 + Math.random()));
    p.col.copy(_col);
  }
}
function updateParticles(dt) {
  for (let i = 0; i < PMAX; i++) {
    const p = parts[i];
    if (p.life > 0) {
      p.life -= dt;
      p.vel.y -= 9 * dt;
      p.pos.addScaledVector(p.vel, dt);
      const f = Math.max(0, Math.min(1, p.life * 3));
      pPos[i * 3] = p.pos.x; pPos[i * 3 + 1] = p.pos.y; pPos[i * 3 + 2] = p.pos.z;
      pCol[i * 3] = p.col.r * f; pCol[i * 3 + 1] = p.col.g * f; pCol[i * 3 + 2] = p.col.b * f;
    } else {
      pPos[i * 3 + 1] = -100;
    }
  }
  pGeo.attributes.position.needsUpdate = true;
  pGeo.attributes.color.needsUpdate = true;
}

const tracers = [];
function addTracer(a, b, color, life = 0.09) {
  if (rec.on) rec.fx.push({ t: game.time, k: 't', a: a.clone(), b: b.clone(), color, life });
  const geo = new THREE.BufferGeometry().setFromPoints([a, b]);
  const mat = new THREE.LineBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending });
  const line = new THREE.Line(geo, mat);
  line.frustumCulled = false;
  scene.add(line);
  tracers.push({ line, life, max: life });
}
function updateTracers(dt) {
  for (let i = tracers.length - 1; i >= 0; i--) {
    const t = tracers[i];
    t.life -= dt;
    t.line.material.opacity = Math.max(0, t.life / t.max);
    if (t.life <= 0) {
      scene.remove(t.line); t.line.geometry.dispose(); t.line.material.dispose();
      tracers.splice(i, 1);
    }
  }
}

// ---------- Pads: weapons, health and power-ups ----------
const HEALTH_COLOR = 0x5dff8a;
const POWERS = {
  quad: { name: 'Double damage', short: 'Damage ×2', color: 0xff5ad1, time: 12 },
  haste: { name: 'Haste', short: 'Haste', color: 0xffe14b, time: 12 },
  shield: { name: 'Shield', short: 'Shield', color: 0x6bc8ff, time: 0 },
};
// Abilities are found on pads like the weapons. One is carried at a time,
// with two uses.
const ABILITIES = {
  dash: { name: 'Dash', color: 0xffffff, hint: 'A burst of speed' },
  shockwave: { name: 'Shockwave', color: 0xff9a3d, hint: 'Blasts the bot away' },
  cloak: { name: 'Cloak', color: 0x9aa7ff, hint: 'The bot loses you' },
  barrier: { name: 'Barrier', color: 0x6bc8ff, hint: 'Nothing hurts you for a moment' },
  mend: { name: 'Mend', color: 0x5dff8a, hint: 'A burst of health' },
};
const padGroup = new THREE.Group();
padGroup.visible = false;
scene.add(padGroup);
let pads = [];
// Rebuilds the pads for the arena that was just loaded.
function buildPads() {
  while (padGroup.children.length) padGroup.remove(padGroup.children[0]);
  pads = arena.pads.map((def) => {
    const kind = def.kind;
    const random = kind === 'power' || kind === 'ability'; // contents change every time
    const color = new THREE.Color(kind === 'health' ? HEALTH_COLOR : random ? 0xffffff : WEAPONS[weaponIndex(kind)].color);
    const holder = new THREE.Group();
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.95, 0.08, 20), new THREE.MeshLambertMaterial({ color: 0x1b1f2a }));
    base.position.y = 0.04;
    const ringMat = new THREE.MeshBasicMaterial({ color });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.74, 0.04, 6, 28), ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.1;
    let item;
    if (kind === 'health') {
      item = new THREE.Group();
      const m = new THREE.MeshBasicMaterial({ color });
      item.add(new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.16, 0.16), m), new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.5, 0.16), m));
    } else if (random) {
      item = new THREE.Mesh(kind === 'power' ? new THREE.IcosahedronGeometry(0.36, 0) : new THREE.TetrahedronGeometry(0.46, 0), new THREE.MeshBasicMaterial({ color }));
    } else {
      item = buildWeapon(kind);
      item.scale.setScalar(1.7);
    }
    item.position.y = 1.0;
    holder.add(base, ring, item);
    holder.position.fromArray(def.p);
    padGroup.add(holder);
    // Power-ups take a while to appear; everything else starts ready.
    return { def, kind, color, ringMat, item, holder, wait: kind === 'power' ? 12 : kind === 'ability' ? 7 : 0, power: null, ready: false, x: def.p[0], y: def.p[1], z: def.p[2] };
  });
}
const _po = new THREE.Vector3();
function onPad(body, p) {
  const dx = body.pos.x - p.x, dz = body.pos.z - p.z;
  return dx * dx + dz * dz < 1.5 && Math.abs(body.pos.y - HY - p.y) < 1.3;
}
// Gives the pad's contents to the player, or to the bot `who`. False if they have no use for it.
function takePad(p, who) {
  const isBot = !!who;
  const body = isBot ? who : player, inv = isBot ? who.inv : game, fx = body.fx;
  const tag = isBot ? `<b class="bot">${esc(who.name)}</b>` : `<b class="you">${esc(save.name)}</b>`;
  if (p.kind === 'health') {
    if (body.hp >= 100) return false;
    body.hp = Math.min(100, body.hp + 40);
    if (!isBot) { feed('<b>+40</b> health'); sfx.pickup(); buzz(12); }
    p.wait = 20;
    return true;
  }
  if (p.kind === 'ability') {
    const def = ABILITIES[p.power];
    (isBot ? who : game).ability = { id: p.power, charges: 2 };
    feed(`${tag} found <b>${def.name}</b>`, 'evt');
    if (isBot) sfxAt('skill', who.pos); else { sfx.skill(); buzz(15); }
    p.wait = 25; p.power = null;
    return true;
  }
  if (p.kind === 'power') {
    const def = POWERS[p.power];
    if (p.power === 'shield') fx.shield = 50; else fx[p.power] = def.time;
    feed(`${tag} took <b>${def.name}</b>`, 'evt');
    sfx.power();
    p.wait = 30; p.power = null;
    return true;
  }
  const i = weaponIndex(p.kind), w = WEAPONS[i];
  if (!isBot) {
    if (!takeWeapon(i, w.mag, w.give, true)) return false;
    p.wait = 14;
    return true;
  }
  if (!inv.owned[i]) {
    // The bot keeps the sidearm and one other weapon, and only swaps that one
    // once it is out of ammo.
    const other = inv.owned.findIndex((o, k) => k > 0 && o);
    if (other > 0) {
      if (who._armed(other)) return false;
      inv.owned[other] = false; inv.ammo[other] = 0; inv.reserve[other] = 0;
      if (inv.weapon === other) who._hold(0);
    }
    inv.owned[i] = true;
    inv.ammo[i] = w.mag;
    inv.reserve[i] = w.give;
    feed(`${tag} picked up <b>${w.name}</b>`);
  } else if (inv.reserve[i] < w.give * 2) {
    inv.reserve[i] = Math.min(w.give * 2, inv.reserve[i] + w.give);
  } else return false;
  sfxAt('weaponPickup', who.pos);
  p.wait = 14;
  return true;
}

// ---------- Two weapon slots, dropping and grabbing ----------
// You carry at most two weapons. An empty slot means fists. Weapons and
// abilities are not picked up by walking over them: get close and press the
// grab key (or tap the Grab button). With both hands full the weapon you are
// holding is swapped for the new one and left on the floor. Holding a slot's
// button drops that weapon.
const dropGroup = new THREE.Group();
scene.add(dropGroup);
let drops = [];
function clearDrops() {
  while (dropGroup.children.length) dropGroup.remove(dropGroup.children[0]);
  drops = [];
}
function dropWeapon(n) {
  const i = game.slots[n];
  if (i < 0 || game.state !== 'playing' || game.phase === 'replay') return;
  const mesh = buildWeapon(WEAPONS[i].id);
  mesh.scale.setScalar(1.6);
  mesh.rotation.z = Math.PI / 2;
  const x = player.pos.x - Math.sin(player.yaw) * 1.1, z = player.pos.z - Math.cos(player.yaw) * 1.1, y = player.pos.y - HY;
  mesh.position.set(x, y + 0.3, z);
  dropGroup.add(mesh);
  drops.push({ i, ammo: game.ammo[i], reserve: game.reserve[i], x, y, z, mesh, life: 45 });
  game.owned[i] = false; game.ammo[i] = 0; game.reserve[i] = 0;
  game.slots[n] = -1;
  if (n === game.slot) selectSlot(n, true);
  sfx.swap();
  feed(`Dropped <b>${WEAPONS[i].name}</b>`);
}
// Puts weapon i in a hand. False if it is already carried and full.
function takeWeapon(i, ammo, reserve, fromPad) {
  const w = WEAPONS[i];
  if (game.owned[i]) {
    const cap = fromPad ? w.give * 2 : Infinity;
    if (game.reserve[i] === Infinity || game.reserve[i] >= cap) return false;
    game.reserve[i] = Math.min(cap, game.reserve[i] + (fromPad ? w.give : ammo + (reserve === Infinity ? 0 : reserve)));
    feed(`<b>${w.name}</b> ammo`);
  } else {
    let n = game.slots.indexOf(-1);
    if (n < 0) { n = game.slot; dropWeapon(n); }
    game.slots[n] = i;
    game.owned[i] = true; game.ammo[i] = ammo; game.reserve[i] = reserve;
    feed(`Picked up <b>${w.name}</b>`);
    selectSlot(n, true);
  }
  sfx.weaponPickup(); buzz(12);
  return true;
}
// The nearest thing worth grabbing, or null.
function findNear() {
  if (game.phase !== 'fight') return null;
  let best = null, bd = 2.4 * 2.4;
  const feet = player.pos.y - HY;
  for (const p of pads) {
    if (!p.ready || p.kind === 'power' || p.kind === 'health' || Math.abs(feet - p.y) > 1.6) continue;
    if (p.kind !== 'ability') {
      const i = weaponIndex(p.kind);
      if (game.owned[i] && (game.reserve[i] === Infinity || game.reserve[i] >= WEAPONS[i].give * 2)) continue;
    }
    const d = (p.x - player.pos.x) ** 2 + (p.z - player.pos.z) ** 2;
    if (d < bd) { bd = d; best = { pad: p }; }
  }
  for (const d of drops) {
    if (Math.abs(feet - d.y) > 1.6) continue;
    const q = (d.x - player.pos.x) ** 2 + (d.z - player.pos.z) ** 2;
    if (q < bd) { bd = q; best = { drop: d }; }
  }
  return best;
}
function nearLabel(n) {
  if (n.pad && n.pad.kind === 'ability') return `Grab ${ABILITIES[n.pad.power].name}`;
  const i = n.pad ? weaponIndex(n.pad.kind) : n.drop.i, w = WEAPONS[i];
  if (game.owned[i]) return `${w.name} ammo`;
  return `${game.slots.includes(-1) ? 'Grab' : 'Swap for'} ${w.name}`;
}
function grab() {
  const n = game.near;
  if (!n || game.state !== 'playing' || game.phase !== 'fight') return;
  if (n.pad) {
    const p = n.pad;
    if (takePad(p, false)) {
      burst(_po.set(p.x, p.y + 1, p.z), p.color.getHex(), 18, 4);
      if (game.online) net.send({ t: 'pad', i: pads.indexOf(p), wait: p.wait });
    }
  } else {
    const d = n.drop;
    // Take it off the floor first, so a swap can leave the old weapon in its place.
    drops = drops.filter((o) => o !== d);
    dropGroup.remove(d.mesh);
    takeWeapon(d.i, d.ammo, d.reserve, false);
  }
  game.near = null;
}
function updateDrops(dt) {
  for (const d of drops) {
    d.life -= dt;
    d.mesh.rotation.y += dt * 1.2;
    d.mesh.position.y = d.y + 0.3 + Math.sin(game.time * 2.2 + d.x) * 0.05;
    if (d.life <= 0) dropGroup.remove(d.mesh);
  }
  if (drops.some((d) => d.life <= 0)) drops = drops.filter((d) => d.life > 0);
  // A slot button held down long enough drops that weapon.
  if (game.slotHold && performance.now() - game.slotHold.t > 480) { const n = game.slotHold.n; game.slotHold = null; dropWeapon(n); }
  game.near = game.state === 'playing' ? findNear() : null;
}
function fillPad(p, k) {
  const set = p.kind === 'power' ? POWERS : ABILITIES;
  if (!set[k]) return;
  p.power = k;
  p.color.set(set[k].color);
  p.item.material.color.copy(p.color);
}
function updatePads(dt) {
  for (const p of pads) {
    if (p.def.on !== undefined) {
      // This pad sits on a piece of the arena that moves.
      moverOffset(p.def.on, _po);
      p.x = p.def.p[0] + _po.x; p.y = p.def.p[1] + _po.y; p.z = p.def.p[2] + _po.z;
      p.holder.position.set(p.x, p.y, p.z);
    }
    if (p.wait > 0) p.wait -= dt;
    p.ready = p.wait <= 0;
    if (p.ready && (p.kind === 'power' || p.kind === 'ability') && !p.power) {
      // Online the host picks what appears, so both players see the same thing.
      if (game.online && !net.host) p.ready = false;
      else {
        const keys3 = Object.keys(p.kind === 'power' ? POWERS : ABILITIES);
        fillPad(p, keys3[Math.floor(Math.random() * keys3.length)]);
        if (game.online) net.send({ t: 'padc', i: pads.indexOf(p), k: p.power });
      }
    }
    p.item.visible = p.ready;
    p.ringMat.color.copy(p.color).multiplyScalar(p.ready ? 1 : 0.22);
    if (!p.ready) continue;
    p.item.rotation.y += dt * 1.6;
    p.item.position.y = 1.0 + Math.sin(game.time * 2 + p.x) * 0.08;
    if (game.phase !== 'fight') continue;
    // Power-ups are taken by touching them; weapons and abilities need the grab button.
    const mine = p.kind === 'power' && onPad(player, p) && takePad(p, false);
    if (mine || ((!game.online || net.host) && rivals.some((f) => f.alive && !f.remote && onPad(f, p) && takePad(p, f)))) {
      burst(_po.set(p.x, p.y + 1, p.z), p.color.getHex(), 18, 4);
      if (game.online) net.send({ t: 'pad', i: pads.indexOf(p), wait: p.wait });
    }
  }
}

// ---------- Bot ----------
function hurtPlayer(n, from, weaponName = 'Sidearm', attacker = null) {
  if (game.state !== 'playing' || game.phase !== 'fight' || game.tutorial || player.fx.guard > 0 || player.hp <= 0) return;
  player.regenWait = 4;
  if (player.fx.shield > 0) {
    // The shield soaks damage first.
    const soak = Math.min(player.fx.shield, n);
    player.fx.shield -= soak; n -= soak;
  }
  player.hp -= n;
  stats.taken += n;
  game.hurt = 1;
  game.hurtFrom = from.clone();
  game.shake = Math.max(game.shake, 0.3);
  buzz(35);
  sfx.hurt();
  if (player.hp <= 0) {
    if (game.mode === 'ffa') playerDown(attacker, weaponName); else endRound(false, false, weaponName);
  }
}
// Damage to a rival from anything that is not a direct shot.
function hurtBot(n, weaponName, via = false, target = bot, credit = true) {
  if (game.phase !== 'fight' || !target.alive) return false;
  if (game.online) {
    // Online the other player's own game decides what a hit does to them.
    stats.dealt += n;
    dmgNumber(target.pos, n);
    target.flash = 0.12;
    sendHit(target, n, weaponName, via);
    return false;
  }
  stats.dealt += Math.min(n, Math.max(0, target.hp));
  dmgNumber(target.pos, n);
  game.focus = target;
  const killed = target.damage(n);
  if (killed) {
    if (game.mode === 'ffa') foeDown(target, credit ? player : null, weaponName);
    else endRound(true, via, weaponName);
  }
  return killed;
}
// What a bot needs from the game. `extra` sets its portals, look and detail.
const botCtx = (extra) => ({
  scene, player, env, burst,
  pads: () => pads,
  grenade: (o, d, who) => {
    launchGrenade(o, d, who);
    if (game.online && net.host) net.send({ t: 'nade', o: r2(o), d: r3(d) });
  },
  shockwave: (pos, from) => shockwave(pos, from),
  trace: (o, d, target) => tracePortals(o, d, 200, (a, b, t) => (target.alive === false ? null : rayFighter(a, b, t, target.pos))),
  tracer: (a, b, color) => {
    addTracer(a, b, color, 0.14);
    // The host's bots: everyone else gets to see their shots too.
    if (game.online && net.host && actingBot && botShots.length < 30) botShots.push([actingBot.nid, ...r2(a), ...r2(b)]);
  },
  canAct: (who) => game.state === 'playing' && game.phase === 'fight' && !game.tutorial && who.target.alive !== false,
  beforePortals() { if (player.inPortal && player.inPortal.pair === botPortals) ejectPlayer(); },
  damage: foeAttack,
  ...extra,
});
const bot = new Bot(botCtx({ pair: botPortals }));
// The bots treat the player like any other fighter.
Object.defineProperties(player, { alive: { get: () => player.hp > 0 }, cloak: { get: () => env.cloak } });

// ---------- Rivals and free-for-all ----------
// `foes` is every fighter that is not you; `rivals` are the ones in this
// match. A duel has one. A free-for-all has up to seven: everyone fights
// everyone, the fallen come back after a few seconds, and the first to the
// kill target wins. The extra bots use a lighter mesh, share one height map
// and fight without portals, which is what keeps eight fighters affordable.
// Each rival has a look, a way of fighting and things to say.
// style: which of the bot's fighting styles it uses; tweak: changes to it.
const FOE_LOOKS = [
  { name: 'Grump', fur: '#e5503f', accent: '#ffc23b', style: 'rusher', tweak: { far: 4 }, kill: ['Hmph.', 'Next.', 'Out of my way.'], die: ['Unacceptable.', 'I slipped.'] }, // never backs off
  { name: 'Mochi', fur: '#ff8fb0', accent: '#fff3a0', style: 'sniper', tweak: { near: 18, hops: 0.6 }, kill: ['Sorry!', 'Oops, sorry!', 'Did I do that?'], die: ['Eep!', 'Not the face!'] }, // keeps her distance
  { name: 'Dango', fur: '#6fd08c', accent: '#f6ffb0', style: 'trickster', tweak: { likes: ['launcher', 'shotgun', 'rifle', 'rail'] }, kill: ['Boing!', 'Kaboing.'], die: ['Worth it.', 'Again, again!'] }, // loves the bomb
  { name: 'Truffle', fur: '#8a5a3c', accent: '#ffd9a0', style: 'rusher', tweak: { speed: 1.25, near: 1.5, far: 3 }, noGuns: true, kill: ['Paws only.', 'Bonk.', 'No gadgets needed.'], die: ['Fair.', 'Good hit.'] }, // only ever punches
  { name: 'Pompom', fur: '#b48cff', accent: '#7de3ff', style: 'trickster', tweak: { hops: 0.95 }, kill: ['Wheee!', 'Boop!'], die: ['Whoa.', 'Dizzy...'] }, // never stops hopping
  { name: 'Nugget', fur: '#f2a53a', accent: '#ff6a5a', style: 'rusher', tweak: { speed: 1.3, aim: 1.5 }, kill: ['Too slow!', 'Zoom!'], die: ['Too fast for me.', 'Tripped!'] }, // fast and wild
  { name: 'Biscuit', fur: '#d9c9a8', accent: '#5ad1ff', style: 'sniper', tweak: { aim: 0.6, speed: 0.85 }, kill: ['Called it.', 'Tidy.'], die: ['Rude.', 'I was aiming!'] }, // slow, careful shot
  { name: 'Pickle', fur: '#3fbfa8', accent: '#ffe14b', style: 'trickster', tweak: {}, kill: ['Hehe.', 'Surprise!'], die: ['Aw, beans.', 'Lucky.'] },
];
const lookOf = (f) => FOE_LOOKS[foes.indexOf(f) % FOE_LOOKS.length];
const styleOf = (look) => ({ ...STYLES[look.style], ...look.tweak });
// A hand-lettered sound effect at a point in the world: BONK!, POP!, BOOM!
const POW_COLORS = ['#ffcf3f', '#ff6a5e', '#49c5b1', '#fffdf5'];
function pow(pos, text, size = 1) {
  if (!save.sketch) return;
  _proj.set(pos.x, pos.y + 0.6, pos.z).project(camera);
  if (_proj.z > 1 || Math.abs(_proj.x) > 1.05 || Math.abs(_proj.y) > 1.05) return;
  const el = document.createElement('div');
  el.className = 'pow';
  el.textContent = text;
  el.style.left = `${(_proj.x * 0.5 + 0.5) * 100}%`;
  el.style.top = `${(-_proj.y * 0.5 + 0.5) * 100}%`;
  el.style.fontSize = `${Math.round(44 * size)}px`;
  el.style.color = POW_COLORS[Math.floor(Math.random() * POW_COLORS.length)];
  el.style.setProperty('--tilt', `${Math.round(Math.random() * 24 - 12)}deg`);
  $('dmg-layer').appendChild(el);
  setTimeout(() => el.remove(), 800);
}
// A few words floating over a fighter.
function say(f, lines) {
  if (!lines || !f || Math.random() > 0.65) return;
  _proj.set(f.pos.x, f.pos.y + 1.2, f.pos.z).project(camera);
  if (_proj.z > 1 || Math.abs(_proj.x) > 1.05 || Math.abs(_proj.y) > 1.05) return;
  const el = document.createElement('div');
  el.className = 'say';
  el.textContent = lines[Math.floor(Math.random() * lines.length)];
  el.style.left = `${(_proj.x * 0.5 + 0.5) * 100}%`;
  el.style.top = `${(-_proj.y * 0.5 + 0.5) * 100}%`;
  $('dmg-layer').appendChild(el);
  setTimeout(() => el.remove(), 1700);
}
const foes = [bot];
let rivals = [bot];
function setRivals(n) {
  while (foes.length < n) {
    const f = new Bot(botCtx({ pair: null, share: bot, mood: foes.length % 2 ? 'happy' : 'grumpy', detail: 'low' }));
    f.mesh.visible = false;
    foes.push(f);
  }
  foes.forEach((f, k) => { if (k >= n) { f.alive = false; f.mesh.visible = false; } });
  rivals = foes.slice(0, n);
}
const DROP = 9; // how far up a fighter is dropped back in from
const ffaGoal = () => (game.online ? game.netGoal : save.target * 3);
// One fighter hurts another (never the local player's own shots, see hurtBot).
function foeAttack(attacker, victim, n, wname) {
  if (victim === player) { hurtPlayer(n, attacker.pos, wname, attacker); return; }
  if (!victim.alive || game.phase !== 'fight') return;
  if (game.online && victim.remote) { // a host's bot hitting another player
    net.send({ t: 'hit', to: victim.isBot ? 0 : victim.nid, v: victim.nid, a: attacker.nid, n: Math.round(n * 10) / 10, w: wname });
    return;
  }
  if (victim.damage(n)) foeDown(victim, attacker, wname);
}
// A free spot on the floor, as far from everyone as possible.
function spawnPoint() {
  let best = null, bs = -1;
  for (let k = 0; k < 20; k++) {
    const a = k / 20 * 6.283 + 0.15, r = ARENA * (k % 2 ? 0.82 : 0.5);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (bot.h[bot.cellOf(x, z)] > 0.5) continue;
    let near = player.hp > 0 ? Math.hypot(x - player.pos.x, z - player.pos.z) : 1e9;
    for (const f of rivals) if (f.alive) near = Math.min(near, Math.hypot(x - f.pos.x, z - f.pos.z));
    if (near > bs) { bs = near; best = [x, z]; }
  }
  return best || arena.spawn.player;
}
function foeDown(victim, attacker, wname) {
  victim.deadT = 3;
  if (!game.online || !victim.remote) say(victim, lookOf(victim).die);
  if (game.online) { sendDead(victim.nid, attacker === player ? net.id : attacker ? attacker.nid : -1, wname); return; }
  const v = `<b class="bot">${esc(victim.name)}</b>`;
  if (attacker === player) {
    pow(victim.pos, 'POP!', 1.3);
    game.you++;
    const cr = save.career;
    cr.kills[wname] = (cr.kills[wname] || 0) + 1;
    feed(`<b class="you">${esc(save.name)}</b> <i>${esc(wname)}</i> ${v}`, 'kill');
    sfx.roundWon();
    buzz([40, 40, 90]);
  } else if (attacker) {
    attacker.kills++;
    say(attacker, lookOf(attacker).kill);
    feed(`<b class="bot">${esc(attacker.name)}</b> <i>${esc(wname)}</i> ${v}`);
  } else feed(`${v} <i>${esc(wname)}</i>`);
  checkGoal();
}
function playerDown(attacker, wname) {
  game.deadT = 3;
  game.firing = false; rl.on = false;
  const byBot = attacker && attacker !== player && attacker.name;
  if (byBot && !game.online) attacker.kills++;
  if (!game.online) feed(`${byBot ? `<b class="bot">${esc(attacker.name)}</b> ` : ''}<i>${esc(wname)}</i> <b class="you">${esc(save.name)}</b>`, 'kill');
  sfx.death();
  buzz(220);
  if (byBot && !attacker.remote) say(attacker, lookOf(attacker).kill);
  announce('Fluff everywhere!', byBot ? `${attacker.name} got you · back in 3` : 'Back in 3', 2.4);
  if (game.online) sendDead(net.id, byBot ? attacker.nid : -1, wname); else checkGoal();
}
function checkGoal() {
  game.bot = Math.max(0, ...rivals.map((f) => f.kills));
  if (game.state === 'playing' && (game.you >= ffaGoal() || game.bot >= ffaGoal())) endMatch();
}
function respawnPlayer() {
  const p = spawnPoint();
  player.pos.set(p[0], HY + 0.01 + DROP, p[1]); // dropped back in from above
  player.vel.set(0, 0, 0);
  player.yaw = Math.atan2(p[0], p[1]); player.pitch = -0.25; player.roll = 0; // facing the middle
  player.hp = 100; player.inPortal = null; player.regenWait = 0; player.jet.fuel = 1;
  player.fx.quad = player.fx.haste = player.fx.shield = player.fx.guard = 0;
  Object.assign(game, { ...freshAmmo(), fireCd: 0.4, ability: null, hurt: 0 });
  env.cloak = 0;
  selectSlot(0, true);
  sfx.pickup();
  toast('Dropping back in…', 1.2);
}
function updateFfa(dt) {
  // Each bot goes for whoever is closest, with a bias to keep its current target.
  game.retargetT -= dt;
  if (game.retargetT <= 0) {
    game.retargetT = 0.5;
    for (const f of rivals) {
      if (!f.alive || f.remote) continue;
      let best = null, bd = 1e9;
      for (const o of [player, ...rivals]) {
        if (o === f || o.alive === false) continue;
        let d = f.pos.distanceTo(o.pos);
        if (o === f.target) d *= 0.7;
        if (o === player && env.cloak > 0) d *= 3;
        if (d < bd) { bd = d; best = o; }
      }
      if (best) f.target = best;
    }
  }
  for (const f of rivals) {
    if (f.alive || f.remote) continue; // remote fighters come back on their own
    f.deadT -= dt;
    if (f.deadT <= 0) {
      const p = spawnPoint();
      f.reset(p[0], p[1]);
      f.pos.y += DROP; // dropped back in from above
      f.noGuns = !!lookOf(f).noGuns;
    }
  }
  if (player.hp <= 0) {
    game.deadT -= dt;
    if (game.deadT <= 0) respawnPlayer();
  }
}
bot.mesh.visible = false;
castShadows(bot.mesh);
// The player's shots: the closest rival along the ray. `hitFoe` remembers who.
let hitFoe = null;
const botHit = (o, d, t) => {
  let best = null;
  for (const f of rivals) {
    if (!f.alive) continue;
    const h = rayFighter(o, d, t, f.pos);
    if (h !== null && (best === null || h < best)) { best = h; hitFoe = f; }
  }
  return best;
};

// ---------- HUD ----------
// Vibration on phones that support it.
function buzz(pattern) {
  if (isTouch && save.vibrate && navigator.vibrate) { try { navigator.vibrate(pattern); } catch { /* unsupported */ } }
}
// A number that pops out of whatever was hit and floats up.
const _proj = new THREE.Vector3();
function dmgNumber(pos, amount) {
  if (amount < 1) return;
  _proj.set(pos.x + (Math.random() - 0.5) * 0.5, pos.y + 0.6, pos.z + (Math.random() - 0.5) * 0.5).project(camera);
  if (_proj.z > 1 || Math.abs(_proj.x) > 1.1 || Math.abs(_proj.y) > 1.1) return;
  const el = document.createElement('div');
  el.className = `dmg${amount >= 40 ? ' big' : ''}`;
  el.textContent = Math.round(amount);
  el.style.left = `${(_proj.x * 0.5 + 0.5) * 100}%`;
  el.style.top = `${(-_proj.y * 0.5 + 0.5) * 100}%`;
  $('dmg-layer').appendChild(el);
  setTimeout(() => el.remove(), 750);
}
function announce(text, sub = '', dur = 1.6) {
  const el = $('announce');
  $('ann-main').textContent = text;
  $('ann-sub').textContent = sub;
  el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  game.annT = dur;
}
let toastT = 0;
function toast(text, dur = 1.1) {
  $('toast').textContent = text;
  $('toast').classList.add('show');
  toastT = dur;
}
// Short log in the corner: pickups, events and kills.
function feed(html, cls = '') {
  const box = $('feed');
  const el = document.createElement('div');
  el.className = `row ${cls}`;
  el.innerHTML = html;
  box.prepend(el);
  while (box.children.length > 4) box.lastChild.remove();
  setTimeout(() => el.classList.add('gone'), 4200);
  setTimeout(() => el.remove(), 4800);
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function pips(el, n) {
  const key = `${n}/${save.target}`;
  if (el.dataset.n === key) return;
  let html = '';
  for (let i = 0; i < save.target; i++) html += `<i class="${i < n ? 'on' : ''}"></i>`;
  el.innerHTML = html;
  el.dataset.n = key;
}
const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
// The HUD is refreshed every frame, but the page is only touched when a value
// actually changes.
const hudCache = new Map();
function txt(id, v) {
  if (hudCache.get(id) === v) return;
  hudCache.set(id, v);
  $(id).textContent = v;
}
function wid(id, v) {
  const k = `${id}/w`;
  if (hudCache.get(k) === v) return;
  hudCache.set(k, v);
  $(id).style.width = v;
}
let hudFrame = 0;
function updateHud() {
  const hp = Math.max(0, Math.ceil(player.hp));
  txt('hp-num', hp);
  $('vitals').classList.toggle('low', hp <= 30);
  $('vitals').classList.toggle('regen', hp < 100 && player.regenWait <= 0 && !env.noRegen && game.phase === 'fight');
  const segs = $('hp-segs').children;
  for (let i = 0; i < segs.length; i++) segs[i].classList.toggle('on', hp > i * 10);
  const w = WEAPONS[game.weapon];
  txt('weapon', game.fists ? MELEE.name : w.name);
  const res = game.reserve[game.weapon];
  txt('ammo', game.fists ? '–' : game.ammo[game.weapon]);
  $('ammo').classList.toggle('dry', !game.fists && game.ammo[game.weapon] === 0);
  txt('reserve', game.fists || res === Infinity ? '∞' : res);
  for (let n = 0; n < 2; n++) {
    const i = game.slots[n];
    $(n ? 'st-fist' : 'st-gun').classList.toggle('on', game.slot === n);
    txt(n ? 'st-b' : 'st-a', i < 0 ? MELEE.name : WEAPONS[i].name);
    txt(n ? 'st-b-ammo' : 'st-a-ammo', i < 0 ? '' : (game.reserve[i] === Infinity ? game.ammo[i] : `${game.ammo[i]} / ${game.reserve[i]}`));
  }
  const near = game.near && game.state === 'playing' ? nearLabel(game.near) : '';
  $('grab').classList.toggle('hidden', !near);
  $('b-grab').classList.toggle('hidden', !near);
  if (near) { txt('grab-text', near); txt('b-grab', near); }
  $('reload-ui').classList.toggle('hidden', !rl.on);
  if (rl.on) wid('reload-fill', `${reloadProgress() * 100}%`);
  wid('jet-fill', `${player.jet.fuel * 100}%`);
  const spd = Math.round(player.vel.length());
  $('speed').classList.toggle('hidden', spd < 13);
  if (spd >= 13) txt('speed-num', `${spd} m/s`);
  $('jet').classList.toggle('low', player.jet.fuel < 0.2);
  const fx = player.fx;
  const buffs = [fx.guard > 0 ? `Barrier · ${Math.ceil(fx.guard)}s` : '', fx.shield > 0 ? `Shield ${Math.ceil(fx.shield)}` : '', fx.quad > 0 ? `Damage ×2 · ${Math.ceil(fx.quad)}s` : '', fx.haste > 0 ? `Haste · ${Math.ceil(fx.haste)}s` : '', env.cloak > 0 ? `Cloaked · ${Math.ceil(env.cloak)}s` : ''].filter(Boolean).join('   ');
  if ($('buffs').textContent !== buffs) txt('buffs', buffs);
  const ab = game.ability;
  $('ability').classList.toggle('hidden', !ab);
  if (ab) {
    txt('ab-name', ABILITIES[ab.id].name);
    txt('ab-hint', ABILITIES[ab.id].hint);
    txt('ab-uses', '●'.repeat(ab.charges));
  }
  if (isTouch) {
    $('b-skill').classList.toggle('off', !ab);
    $('b-x0').classList.toggle('on', myPortals.list[0].active);
    $('b-x1').classList.toggle('on', myPortals.list[1].active);
  }
  const ffa = game.mode === 'ffa';
  if (ffa) {
    // The other side of the scoreboard shows whoever is ahead among the rivals.
    let lead = rivals[0];
    for (const f of rivals) if (f.kills > lead.kills) lead = f;
    game.bot = lead.kills;
    txt('n-bot', lead.name);
  }
  txt('s-you', game.you);
  txt('s-bot', game.bot);
  pips($('pips-you'), ffa ? 0 : game.you);
  pips($('pips-bot'), ffa ? 0 : game.bot);
  txt('round', ffa ? `First to ${ffaGoal()}` : `Round ${game.round}`);
  txt('timer', mmss(game.roundTime));
  const focus = game.focus && game.focus.alive && rivals.includes(game.focus) ? game.focus : rivals[0];
  wid('bot-fill', `${Math.max(0, focus.hp)}%`);
  myPortals.list.forEach((p, i) => $(`p${i}`).classList.toggle('on', p.active));
  $('p0').classList.toggle('next', game.nextPortal === 0);
  $('p1').classList.toggle('next', game.nextPortal === 1);
  $('hurt').style.opacity = Math.max(0, game.hurt) * 0.6 + (player.hp <= 30 ? 0.25 : 0);
  const dd = $('dmg-dir');
  dd.style.opacity = game.hurtFrom ? Math.max(0, game.hurt) : 0;
  if (game.hurtFrom && game.hurt > 0) {
    const dx = game.hurtFrom.x - player.pos.x, dz = game.hurtFrom.z - player.pos.z;
    const s = Math.sin(player.yaw), c = Math.cos(player.yaw);
    dd.style.transform = `rotate(${Math.atan2(dx * c - dz * s, -dx * s - dz * c)}rad)`;
  }
  $('cross').style.setProperty('--gap', `${5 + w.spread * 90 + game.kick * 6}px`);
  // The warning itself is the big announcement; the chip shows while it lasts.
  const e = ev.active;
  $('event').classList.toggle('hidden', !e);
  if (e) {
    txt('event-name', e.name);
    txt('event-hint', e.hint);
    wid('event-fill', `${Math.max(0, ev.t / e.dur) * 100}%`);
  }
  if ((hudFrame++ & 3) === 0) drawRadar(); // the radar does not need every frame
}

// Radar: the arena seen from above, turning with the player. The bot only
// shows while it has a line of sight to you or has just fired.
const radar = $('radar').getContext('2d');
function drawRadar() {
  if (isTouch) return;
  const S = 176, c = S / 2, k = c / 27, g = radar;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, S, S);
  g.save();
  g.beginPath(); g.arc(c, c, c - 2, 0, 6.283); g.clip();
  g.fillStyle = 'rgba(12,15,20,0.78)'; g.fillRect(0, 0, S, S);
  g.translate(c, c); g.rotate(player.yaw); g.scale(k, k); g.translate(-player.pos.x, -player.pos.z);
  g.strokeStyle = 'rgba(236,232,225,0.25)'; g.lineWidth = 0.3;
  g.strokeRect(-ARENA, -ARENA, ARENA * 2, ARENA * 2);
  for (const b of boxes) {
    if (b.floor || b.max.y < 0.5 || b.min.x < -ARENA - 0.5 || b.max.x > ARENA + 0.5 || b.min.z < -ARENA - 0.5 || b.max.z > ARENA + 0.5) continue;
    g.fillStyle = b.min.y > 1.6 ? 'rgba(236,232,225,0.1)' : (b.max.y < 2 ? 'rgba(236,232,225,0.22)' : 'rgba(236,232,225,0.42)');
    g.fillRect(b.min.x, b.min.z, b.max.x - b.min.x, b.max.z - b.min.z);
  }
  for (const p of pads) {
    g.fillStyle = `#${p.color.getHexString()}`;
    g.globalAlpha = p.wait <= 0 ? 1 : 0.25;
    g.fillRect(p.x - 0.7, p.z - 0.7, 1.4, 1.4);
  }
  g.globalAlpha = 1;
  for (const P of ALL_PORTALS) {
    if (!P.active) continue;
    g.fillStyle = `#${P.color.getHexString()}`;
    g.beginPath(); g.arc(P.center.x + P.normal.x * 0.5, P.center.z + P.normal.z * 0.5, 1.1, 0, 6.283); g.fill();
  }
  g.fillStyle = '#ff5a4a';
  for (const f of rivals) {
    // A rival shows when it has you in sight or has just fired.
    if (!f.alive || !((f.target === player && f.los) || performance.now() - f.shotT < 1500 || game.time - f.shotT < 1.5)) continue;
    g.beginPath(); g.arc(f.pos.x, f.pos.z, 1.3, 0, 6.283); g.fill();
  }
  g.restore();
  // You, always in the middle pointing up.
  g.fillStyle = '#3dd6c6';
  g.beginPath(); g.moveTo(c, c - 7); g.lineTo(c + 5, c + 5); g.lineTo(c, c + 2); g.lineTo(c - 5, c + 5); g.closePath(); g.fill();
  g.strokeStyle = 'rgba(236,232,225,0.35)'; g.lineWidth = 2;
  g.beginPath(); g.arc(c, c, c - 2, 0, 6.283); g.stroke();
}

// ---------- Random events ----------
const EVENTS = [
  { id: 'invert', name: 'Scrambled controls', hint: 'Movement is reversed', dur: 10 },
  { id: 'lowgrav', name: 'Low gravity', hint: 'Jump high, fall slow', dur: 13 },
  { id: 'fog', name: 'Fog bank', hint: 'Nobody can see far', dur: 13 },
  { id: 'storm', name: 'Portal storm', hint: 'Every portal keeps moving', dur: 11 },
  { id: 'lava', name: 'The floor is lava', hint: 'Get off the ground', dur: 11 },
  { id: 'ice', name: 'Black ice', hint: 'The floor is slippery', dur: 12 },
  { id: 'dark', name: 'Blackout', hint: 'Lights out', dur: 12 },
  { id: 'bolts', name: 'Lightning', hint: 'Stay out of the rings', dur: 11 },
];
const ev = { next: 0, warn: 0, active: null, pending: null, last: null, t: 0, tick: 0, fog: 0, dark: 0, lava: 0 };
const FOG_THICK = new THREE.Color(0x1b2533);
function applyEvent(e) {
  const id = e ? e.id : null;
  env.invert = id === 'invert';
  env.gravity = id === 'lowgrav' ? 6.5 : 22;
  env.sight = id === 'fog' ? 15 : (id === 'dark' ? 20 : 100);
  env.aimMul = id === 'invert' ? 1.9 : 1;
  env.ice = id === 'ice';
  env.lava = id === 'lava';
}
function resetEvents() {
  ev.active = ev.pending = null;
  ev.next = 9 + Math.random() * 6;
  applyEvent(null);
}
// Lightning: a ring on the ground warns where each bolt will land.
const strikes = [];
const RING_GEO = new THREE.TorusGeometry(2.6, 0.07, 6, 36);
const RING_MAT = new THREE.MeshBasicMaterial({ color: 0xffe14b });
function addStrike() {
  const who = Math.random() < 0.5 ? player : bot;
  const a = Math.random() * 6.283, r = Math.random() * 5;
  const x = clampN(who.pos.x + Math.cos(a) * r, -ARENA + 3, ARENA - 3), z = clampN(who.pos.z + Math.sin(a) * r, -ARENA + 3, ARENA - 3);
  const down = rayBoxes(new THREE.Vector3(x, 8.5, z), new THREE.Vector3(0, -1, 0), 12);
  const y = down ? 8.5 - down.t : 0;
  const mesh = new THREE.Mesh(RING_GEO, RING_MAT);
  mesh.rotation.x = Math.PI / 2;
  mesh.position.set(x, y + 0.08, z);
  scene.add(mesh);
  strikes.push({ x, y, z, t: 1.0, mesh });
}
function clearStrikes() {
  for (const s of strikes) scene.remove(s.mesh);
  strikes.length = 0;
}
function updateStrikes(dt) {
  for (let i = strikes.length - 1; i >= 0; i--) {
    const s = strikes[i];
    s.t -= dt;
    s.mesh.scale.setScalar(0.25 + 0.75 * (1 - Math.max(0, s.t)));
    if (s.t > 0) continue;
    scene.remove(s.mesh);
    strikes.splice(i, 1);
    const ground = new THREE.Vector3(s.x, s.y, s.z);
    for (let k = 0; k < 3; k++) addTracer(new THREE.Vector3(s.x + Math.random() * 2 - 1, 30, s.z + Math.random() * 2 - 1), ground, 0xfff3a0, 0.3);
    burst(ground, 0xffe14b, 40, 8);
    sfxAt('thunder', ground);
    game.shake = Math.max(game.shake, 0.9 * Math.max(0, 1 - Math.hypot(player.pos.x - s.x, player.pos.z - s.z) / 16));
    const hit = (b) => Math.hypot(b.pos.x - s.x, b.pos.z - s.z) < 2.7 && b.pos.y - HY > s.y - 1.5;
    if (hit(player)) hurtPlayer(28, ground, 'Lightning');
    for (const f of rivals) if (f.alive && hit(f)) hurtBot(28, 'Lightning', false, f, false);
  }
}
// Portal storm: every placed portal jumps to a random wall.
function shufflePortals() {
  if (player.inPortal) ejectPlayer();
  for (const pair of [myPortals, botPortals]) {
    for (let i = 0; i < 2; i++) {
      if (!pair.list[i].active) continue;
      for (let k = 0; k < 10; k++) {
        const span = ARENA - 7;
        const origin = new THREE.Vector3((Math.random() * 2 - 1) * span, 1.2 + Math.random() * 1.5, (Math.random() * 2 - 1) * span);
        if (pointInBoxes(origin)) continue;
        const a = Math.random() * 6.283;
        const res = pair.tryPlace(i, origin, new THREE.Vector3(Math.sin(a), 0, Math.cos(a)));
        if (res.ok) { burst(res.point, pair.list[i].color.getHex(), 16, 4); break; }
      }
    }
  }
  sfx.portal(1);
}
function updateEvents(dt) {
  // Fog fades in and out whatever the phase.
  const want = ev.active && ev.active.id === 'fog' ? 1 : 0;
  ev.fog += (want - ev.fog) * (1 - Math.exp(-2.5 * dt));
  scene.fog.near = 75 - 74 * ev.fog;
  scene.fog.far = 205 - 187 * ev.fog;
  scene.fog.color.copy(arena.fogColor).lerp(FOG_THICK, ev.fog);
  // So do the blackout (every light dims) and the glow of a lava floor.
  const kf = 1 - Math.exp(-3 * dt);
  ev.dark += ((ev.active && ev.active.id === 'dark' ? 1 : 0) - ev.dark) * kf;
  for (const l of lights) l.light.intensity = l.base * (1 - 0.92 * ev.dark);
  ev.lava += ((ev.active && ev.active.id === 'lava' ? 1 : 0) - ev.lava) * kf;
  setAtmosphere(ev.fog, ev.dark, ev.lava);
  updateStrikes(dt);
  if (!save.events || game.tutorial || game.state !== 'playing' || game.phase !== 'fight') return;
  if (ev.active) {
    ev.t -= dt;
    if (ev.active.id === 'bolts') {
      ev.tick -= dt;
      if (ev.tick <= 0) { ev.tick = 1.0; addStrike(); }
    }
    if (ev.active.id === 'lava') {
      // Standing on the arena floor burns; any box above it is safe.
      ev.tick -= dt;
      if (ev.tick <= 0) {
        ev.tick = 0.5;
        if (player.onGround && player.pos.y - HY < 0.3) hurtPlayer(6, new THREE.Vector3(player.pos.x, -1, player.pos.z), 'The floor');
        for (const f of rivals) if (f.alive && f.onGround && f.feet < 0.3) hurtBot(6, 'The floor', false, f, false);
      }
    }
    if (ev.active.id === 'storm') {
      ev.tick -= dt;
      if (ev.tick <= 0) { ev.tick = 2.6; shufflePortals(); }
    }
    if (ev.t <= 0) {
      toast(`${ev.active.name} over`, 1.4);
      sfx.eventEnd();
      ev.active = null;
      applyEvent(null);
      ev.next = 11 + Math.random() * 8;
    }
  } else if (ev.pending) {
    ev.warn -= dt;
    if (ev.warn <= 0) {
      ev.active = ev.pending; ev.pending = null;
      ev.t = ev.active.dur; ev.tick = ev.active.id === 'lava' ? 1.2 : 0.4;
      applyEvent(ev.active);
      feed(`Event · <b>${ev.active.name}</b>`, 'evt');
      sfx.event();
    }
  } else {
    ev.next -= dt;
    if (ev.next <= 0) {
      const pool = EVENTS.filter((e) => e !== ev.last);
      ev.pending = ev.last = pool[Math.floor(Math.random() * pool.length)];
      ev.warn = 2.5;
      announce(ev.pending.name, 'Event incoming', 2.2);
      sfx.warn();
    }
  }
}

// ---------- Arena shift ----------
// Every so often the marked pieces of the arena slide or rise to their other
// position. Portals on them close, and whoever is in the way gets pushed.
const shiftS = { next: 18, dir: 1, moving: false };
function resetShift() { shiftS.next = 16 + Math.random() * 8; shiftS.dir = 1; shiftS.moving = false; }
function updateShift(dt) {
  if (game.phase !== 'fight' || game.tutorial || !arena.movers.length) return;
  if (!shiftS.moving) {
    shiftS.next -= dt;
    if (shiftS.next > 0) return;
    shiftS.moving = true;
    const onMover = (b) => b.mover;
    if (player.inPortal && player.inPortal.box && player.inPortal.box.mover) ejectPlayer();
    myPortals.closeOn(onMover); botPortals.closeOn(onMover);
    announce('Reconfiguring', arena.name, 1.6);
    feed('The station is <b>reconfiguring</b>', 'evt');
    sfx.shift();
    return;
  }
  const t = clampN(arena.shift + shiftS.dir * dt / 2.4, 0, 1);
  setShift(t);
  if (t === 0 || t === 1) {
    shiftS.moving = false;
    shiftS.dir = -shiftS.dir;
    shiftS.next = 20 + Math.random() * 10;
    bot.rebuild();
  }
}

// ---------- Game flow ----------
function startRound() {
  game.round++;
  game.phase = 'countdown'; game.phaseT = 3; game.lastCount = 4; game.roundTime = 0; game.sudden = false;
  myPortals.clear(); botPortals.clear();
  clearGrenades();
  clearStrikes();
  resetEvents();
  // Arenas take turns, one per round.
  loadArena(game.online ? game.netArena : game.mode === 'ffa' ? save.career.matches % ARENA_COUNT : (game.round - 1) % ARENA_COUNT);
  buildPads();
  bot.rebuild();
  resetShift();
  rl.on = false;
  rec.frames.length = 0; rec.fx.length = 0;
  player.pos.set(arena.spawn.player[0], HY + 0.01, arena.spawn.player[1]);
  player.vel.set(0, 0, 0);
  player.yaw = 0; player.pitch = 0; player.roll = 0; player.hp = 100; player.inPortal = null;
  player.fx.quad = player.fx.haste = player.fx.shield = player.fx.guard = 0;
  player.regenWait = 0; env.noRegen = false;
  player.jet.fuel = 1; player.punchT = 0;
  bot.diff = DIFFICULTY[save.difficulty];
  bot.reset(arena.spawn.bot[0], arena.spawn.bot[1], STYLES[game.botStyle]);
  if (game.mode === 'ffa') {
    // Everyone else is spread round the arena, each with its own style.
    for (const f of rivals) f.alive = false;
    rivals.forEach((f, k) => {
      const p = spawnPoint();
      f.diff = DIFFICULTY[save.difficulty];
      f.reset(p[0], p[1], styleOf(lookOf(f)));
      f.yaw = Math.atan2(-p[0], -p[1]);
      f.flowEvery = 0.5; f.flowTimer = k * 0.07; // their path-finding takes turns
    });
    game.retargetT = 0; game.deadT = 0;
  } else { bot.target = player; bot.flowEvery = 0.25; }
  if (game.online) {
    // Everyone has a seat on a ring. Each game places its own fighters; the
    // others are put on their seats until their first report arrives.
    const seats = game.seats, n = seats.length;
    const mine = seatSpawn(seats.findIndex((st) => st.id === net.id), n);
    player.pos.set(mine[0], HY + 0.01, mine[1]);
    player.yaw = Math.atan2(mine[0], mine[1]);
    for (const f of rivals) {
      const p = seatSpawn(seats.findIndex((st) => st.id === f.nid), n);
      f.pos.set(p[0], HY + 0.01, p[1]);
      f.yaw = Math.atan2(-p[0], -p[1]);
      f.net.pos.copy(f.pos); f.net.yaw = f.yaw; f.net.ground = true; f.net.cloak = false; f.net.weapon = 0;
      f.gone = false;
      if (f.netPair) f.netPair.clear();
    }
  }
  Object.assign(game, { ...freshAmmo(), fireCd: 0, firing: false, nextPortal: 0, hurt: 0, hurtFrom: null, ability: null, abilityCd: 0, shake: 0 });
  env.cloak = 0; player.dashT = 0;
  clearDrops(); game.near = null; game.slotHold = null;
  selectSlot(0, true);
  announce(`Round ${game.round}`, `${arena.name} · first to ${save.target}`, 1.2);
  if (game.tutorial) beginTutorial();
}
function showScreen(name) {
  if (name !== 'hud') $('layout-bar').classList.add('hidden');
  for (const id of ['gate', 'menu', 'over', 'pause']) $(id).classList.toggle('hidden', id !== name);
  $('hud').classList.toggle('hidden', name !== 'hud' && name !== 'pause');
}
function startMatch() {
  initAudio();
  sfx.uiStart();
  // The first match ever is a short guided practice.
  game.mode = game.online || save.fighters > 2 ? 'ffa' : 'duel';
  setRivals(game.online ? game.seats.length - 1 : game.mode === 'ffa' ? save.fighters - 1 : 1);
  game.focus = null;
  game.tutorial = !save.tutorial && !game.online && game.mode === 'duel';
  $('tut').classList.toggle('hidden', !game.tutorial);
  stats = newStats();
  Object.assign(game, { you: 0, bot: 0, round: 0, state: 'playing' });
  $('feed').innerHTML = '';
  txt('n-you', save.name);
  const styles = Object.keys(STYLES);
  game.botStyle = save.style === 'random' ? styles[Math.floor(Math.random() * styles.length)] : save.style;
  $('diff-tag').textContent = game.online ? 'online' : game.mode === 'ffa' ? `${save.fighters - 1} bots` : `${STYLES[game.botStyle].name} · ${save.difficulty}`;
  txt('n-bot', rivals[0].name);
  // Online, each rival takes a seat: another player, or one of the host's bots.
  const others = game.online ? game.seats.filter((st) => st.id !== net.id) : [];
  bot.ctx.pair = game.online ? null : botPortals; // bots keep their portals for offline play
  rivals.forEach((f, k) => {
    f.kills = 0;
    f.remote = false; f.isBot = true; f.nid = -1; f.gone = false;
    if (game.online) {
      const st = others[k];
      f.nid = st.id; f.isBot = st.bot; f.remote = !(st.bot && net.host);
      f.name = st.name;
      f.net = f.net || { pos: new THREE.Vector3(), yaw: 0, ground: true, weapon: 0, cloak: false };
      paintFighter(f.mesh, st.suit, st.glow);
      return;
    }
    const look = FOE_LOOKS[k % FOE_LOOKS.length];
    f.name = look.name;
    if (k === 0) txt('n-bot', f.name);
    f.noGuns = game.mode === 'ffa' && !!look.noGuns;
    paintFighter(f.mesh, look.fur, look.accent);
  });
  myPortals.clear();
  padGroup.visible = true; dropGroup.visible = true;
  music.set('fight');
  showScreen('hud');
  startRound();
  lock();
}
function endRound(won, viaPortal, weaponName) {
  if (game.phase !== 'fight') return;
  if (game.tutorial) { bot.alive = true; bot.hp = 100; bot.mesh.visible = true; player.hp = 100; return; } // nobody loses in practice
  const cr = save.career;
  cr.rounds++;
  if (won) {
    cr.roundsWon++;
    cr.kills[weaponName] = (cr.kills[weaponName] || 0) + 1;
    if (viaPortal) cr.portalKills++;
  }
  buzz(won ? [40, 40, 90] : 220);
  game.phase = 'roundEnd'; game.phaseT = 1.3;
  game.firing = false;
  rl.on = false;
  // Keep the last seconds for the replay.
  rec.frames.push(snapshot());
  replay.data = { frames: rec.frames.slice(), fx: rec.fx.slice(), victim: won ? 'bot' : 'player', tEnd: game.time };
  resetEvents();
  const me = `<b class="you">${esc(save.name)}</b>`, them = `<b class="bot">${esc(bot.name)}</b>`;
  feed(`${won ? me : them} <i>${esc(weaponName)}${viaPortal ? ' · portal' : ''}</i> ${won ? them : me}`, 'kill');
  if (won) {
    game.you++;
    sfx.roundWon();
    say(bot, lookOf(bot).die);
    pow(bot.pos, 'POP!', 1.3);
    announce('Stuffed!', viaPortal ? 'Through a portal, even' : `${game.you} – ${game.bot}`, 1.3);
  } else {
    game.bot++;
    sfx.death();
    say(bot, lookOf(bot).kill);
    announce('Unstuffed.', `${game.you} – ${game.bot}`, 1.3);
  }
}
function afterRound() {
  if (game.you >= save.target || game.bot >= save.target) endMatch();
  else startRound();
}
function endMatch() {
  const won = game.you > game.bot;
  game.state = 'over';
  music.set('calm');
  if (won) { sfx.win(); save.wins++; } else save.losses++;
  const cr = save.career;
  cr.matches++;
  cr.streak = won ? cr.streak + 1 : 0;
  cr.bestStreak = Math.max(cr.bestStreak, cr.streak);
  for (const k of ['shots', 'hits', 'dealt', 'taken', 'portals', 'trips', 'time']) cr[k] += stats[k];
  persist();
  refreshProfile();
  $('over').classList.toggle('won', won);
  $('over-title').textContent = won ? 'Top fluff!' : 'Out of puff';
  $('final').innerHTML = `<span class="you">${game.you}</span><i>:</i><span class="bot">${game.bot}</span>`;
  $('final-sub').textContent = game.online ? `Online · ${rivals.length + 1} fighters · first to ${ffaGoal()}` : game.mode === 'ffa' ? `Free-for-all · ${rivals.length + 1} fighters · ${save.difficulty} bots · first to ${ffaGoal()}` : `Portal Duel · ${save.difficulty} bot · ${game.round} ${game.round === 1 ? 'round' : 'rounds'}`;
  $('st-acc').textContent = stats.shots ? `${Math.round(100 * stats.hits / stats.shots)}%` : '–';
  $('st-dealt').textContent = Math.round(stats.dealt);
  $('st-taken').textContent = Math.round(stats.taken);
  $('st-portals').textContent = stats.portals;
  $('st-trips').textContent = stats.trips;
  $('st-time').textContent = mmss(stats.time);
  enterLobby();
  showScreen('over');
  if (document.pointerLockElement) document.exitPointerLock();
}
function toMenu() {
  if (game.online) { game.state = 'menu'; leaveOnline('You left the match'); }
  game.state = 'menu';
  game.tutorial = false;
  $('tut').classList.add('hidden');
  replay.active = false;
  $('hud').classList.remove('replaying');
  enterLobby();
  showScreen('menu');
}
function updateFlow(dt) {
  game.phaseT -= dt;
  if (game.phase === 'countdown') {
    const n = Math.ceil(game.phaseT - 0.0001);
    if (game.phaseT <= 0) {
      game.phase = 'fight';
      announce('Go!', '', 0.9);
      sfx.go();
    } else if (n < game.lastCount && n <= 2) {
      game.lastCount = n;
      announce(String(n), '', 0.8);
      sfx.count();
    }
  } else if (game.phase === 'fight') {
    game.roundTime += dt;
    stats.time += dt;
    // A round that drags on is settled by the next hit.
    if (!game.sudden && !game.tutorial && game.mode !== 'ffa' && game.roundTime > 100) {
      game.sudden = true;
      player.hp = Math.min(player.hp, 1); bot.hp = Math.min(bot.hp, 1);
      env.noRegen = true; // and nothing heals from here on
      player.fx.shield = 0; bot.fx.shield = 0;
      announce('Last stitch', 'The next hit wins', 2);
      sfx.warn();
    }
  } else if (game.phase === 'roundEnd' && game.phaseT <= 0) {
    if (!startReplay()) afterRound();
  }
}

// ---------- Lobby ----------
// The menu shows the player's character standing on the central platform,
// with the camera framing it to one side of the interface.
const LOBBY = new THREE.Vector3(0, 1 + BODY_Y, 1.5);
const lobbyLight = new THREE.PointLight(0xfff1e0, 0, 16, 1.6);
lobbyLight.position.set(LOBBY.x - 1.6, LOBBY.y + 1.8, LOBBY.z + 2.6);
scene.add(lobbyLight);
const lobbyCam = { pos: new THREE.Vector3(0, 6, 14), look: new THREE.Vector3(0, 2, 0) };
function enterLobby() {
  for (const f of foes) f.mesh.visible = false;
  padGroup.visible = false; dropGroup.visible = false; clearDrops();
  clearGrenades();
  clearStrikes();
  resetEvents();
  botPortals.clear();
  myPortals.clear();
  if (arena.index !== 0 || arena.shift !== 0 || arena.stale) { loadArena(0); buildPads(); bot.rebuild(); arena.stale = false; }
  // Two portals on the pillars behind the character, as a backdrop.
  myPortals.clear();
  myPortals.tryPlace(0, new THREE.Vector3(-13.5, 1.6, 0), new THREE.Vector3(0, 0, -1));
  myPortals.tryPlace(1, new THREE.Vector3(13.5, 1.6, 0), new THREE.Vector3(0, 0, -1));
  music.set('menu');
}
const _lp = new THREE.Vector3(), _ll = new THREE.Vector3();
function updateLobby(dt) {
  const wide = camera.aspect > 1.25, locker = game.tab === 'locker' && game.state === 'menu';
  const side = wide ? (game.state === 'over' ? -1.7 : 1) : 0;
  // Looking to one side of the character pushes it to the other side of the screen.
  _lp.set(LOBBY.x - 0.45 * side, LOBBY.y + 0.12, LOBBY.z + (locker ? 2.2 : 2.7));
  _ll.set(LOBBY.x - (locker ? 0.8 : 1.1) * side, LOBBY.y - 0.12, LOBBY.z);
  const k = 1 - Math.exp(-4 * dt);
  lobbyCam.pos.lerp(_lp, k); lobbyCam.look.lerp(_ll, k);
  camera.position.copy(lobbyCam.pos);
  camera.lookAt(lobbyCam.look);
  // The character stands still in the lobby: it only blinks, and turns in the locker.
  avatar.position.copy(LOBBY);
  animateFighter(avatar, game.time, 0, 0, 0, true);
  avatar.rotation.y = Math.PI + (locker ? game.time * 0.6 : -0.3 * side);
  lobbyLight.intensity = 26;
}

// ---------- Kill replay ----------
// The last seconds of the round, played back in slow motion from a camera
// placed beside the fighter who lost.
const replay = { active: false, data: null, t: 0, i: 0, fx: 0, done: false, hold: 0, cam: new THREE.Vector3() };
function snapshot() {
  return {
    t: game.time,
    p: player.pos.toArray(), py: player.yaw,
    b: bot.pos.toArray(), by: bot.yaw,
  };
}
function recordFrame() {
  rec.frames.push(snapshot());
  const cut = game.time - 3.2;
  while (rec.frames.length && rec.frames[0].t < cut) rec.frames.shift();
  while (rec.fx.length && rec.fx[0].t < cut) rec.fx.shift();
}
function startReplay() {
  if (game.online) return false; // straight to the next round
  const d = replay.data;
  if (!d || d.frames.length < 20) return false;
  const last = d.frames[d.frames.length - 1];
  const victim = new THREE.Vector3().fromArray(d.victim === 'bot' ? last.b : last.p);
  const killer = new THREE.Vector3().fromArray(d.victim === 'bot' ? last.p : last.b);
  // Camera: off to one side of the line between the two, a little above.
  const dir = killer.clone().sub(victim).setY(0);
  if (dir.lengthSq() < 0.01) dir.set(0, 0, 1);
  dir.normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.65);
  const from = victim.clone().add(new THREE.Vector3(0, 0.8, 0));
  const to = dir.multiplyScalar(6.5).add(new THREE.Vector3(0, 2.6, 0));
  const len = to.length();
  to.normalize();
  const hit = rayBoxes(from, to, len);
  replay.cam.copy(from).addScaledVector(to, hit ? Math.max(1.2, hit.t - 0.5) : len);
  replay.t = Math.max(d.frames[0].t, d.tEnd - 2.4);
  replay.i = 0;
  replay.fx = d.fx.findIndex((f) => f.t >= replay.t);
  if (replay.fx < 0) replay.fx = d.fx.length;
  replay.done = false; replay.hold = 1.0; replay.active = true;
  game.phase = 'replay';
  bot.mesh.visible = true;
  $('announce').classList.remove('show');
  $('hud').classList.add('replaying');
  $('replay-who').textContent = d.victim === 'bot' ? `${save.name} scored` : 'Bot scored';
  return true;
}
function finishReplay() {
  if (!replay.active) return;
  replay.active = false;
  replay.data = null;
  $('hud').classList.remove('replaying');
  afterRound();
}
function updateReplay(dt) {
  const d = replay.data, fr = d.frames;
  if (!replay.done) replay.t += dt * 0.5;
  while (replay.i < fr.length - 2 && fr[replay.i + 1].t <= replay.t) replay.i++;
  const a = fr[replay.i], b = fr[Math.min(fr.length - 1, replay.i + 1)];
  const k = b.t > a.t ? clampN((replay.t - a.t) / (b.t - a.t), 0, 1) : 0;
  const mix = (u, v, i) => u[i] + (v[i] - u[i]) * k;
  avatar.position.set(mix(a.p, b.p, 0), mix(a.p, b.p, 1) + (BODY_Y - HY), mix(a.p, b.p, 2));
  avatar.rotation.y = a.py;
  bot.mesh.position.set(mix(a.b, b.b, 0), mix(a.b, b.b, 1), mix(a.b, b.b, 2));
  bot.mesh.rotation.y = a.by;
  animateFighter(avatar, replay.t, replay.t * 9, Math.min(1, Math.hypot(b.p[0] - a.p[0], b.p[2] - a.p[2]) * 30));
  animateFighter(bot.mesh, replay.t, replay.t * 9, Math.min(1, Math.hypot(b.b[0] - a.b[0], b.b[2] - a.b[2]) * 30));
  // Replay the shots and sparks of that moment (not logged a second time).
  while (replay.fx < d.fx.length && d.fx[replay.fx].t <= replay.t) {
    const f = d.fx[replay.fx++];
    if (f.k === 't') addTracer(f.a, f.b, f.color, f.life * 2.5);
    else burst(f.pos, f.color, f.n, f.speed);
  }
  const victimMesh = d.victim === 'bot' ? bot.mesh : avatar;
  camera.position.copy(replay.cam);
  camera.lookAt(victimMesh.position.x, victimMesh.position.y + 0.2, victimMesh.position.z);
  if (!replay.done && replay.t >= d.tEnd) {
    replay.done = true;
    burst(victimMesh.position, d.victim === 'bot' ? 0xff5a4a : 0x7de3ff, 70);
    sfx.kill();
  }
  if (replay.done) {
    replay.hold -= dt;
    if (replay.hold <= 0) finishReplay();
  }
}

// Fullscreen hides the browser bars; on phones it also turns the screen to
// landscape. Both are best effort: some browsers (iPhone Safari) refuse.
function goFullscreen() {
  try {
    const el = document.documentElement;
    const land = () => { if (!isTouch) return; try { const o = screen.orientation.lock('landscape'); if (o && o.catch) o.catch(() => {}); } catch { /* unsupported */ } };
    if (document.fullscreenElement || document.webkitFullscreenElement) { land(); return; }
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    const r = req ? req.call(el) : null;
    if (r && r.then) r.then(land).catch(() => {}); else land();
  } catch { /* unsupported */ }
}
function toggleFullscreen() {
  if (document.fullscreenElement || document.webkitFullscreenElement) {
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    if (exit) exit.call(document);
  } else goFullscreen();
}
function lock() {
  if (isTouch) { goFullscreen(); return; }
  try {
    const r = canvas.requestPointerLock();
    if (r && r.catch) r.catch(() => {});
  } catch { /* not allowed by the browser */ }
}
document.addEventListener('pointerlockchange', () => {
  if (!document.pointerLockElement && !isTouch) pauseGame();
});

// ---------- Menu ----------
const OPTION_VALUES = {
  difficulty: Object.keys(DIFFICULTY), style: ['random', ...Object.keys(STYLES)], target: [3, 5, 7], fighters: [2, 4, 6, 8, 9], sketch: [true, false], mode: ['bots', 'online'], events: [true, false], invertY: [true, false],
  quality: Object.keys(QUALITY), assist: [true, false], vibrate: [true, false],
};
function refreshProfile() {
  $('prof-name').textContent = save.name;
  $('plate-name').textContent = save.name;
  $('prof-rec').textContent = `${save.wins} W · ${save.losses} L`;
  $('play-sub').textContent = save.mode === 'online' ? (!net.connected ? 'Creates a room to share' : net.host ? 'Starts the match for everyone' : 'Waiting for the host')
    : save.fighters > 2 ? `Free-for-all · you and ${save.fighters - 1} bots · first to ${save.target * 3}`
      : save.tutorial ? `Portal Duel · ${save.difficulty} · first to ${save.target}` : 'Starts with a short practice';
  renderCareer();
}
// Fills the Career tab from the saved totals.
function renderCareer() {
  const c = save.career, set = (id, v) => { $(id).textContent = v; };
  const fav = Object.entries(c.kills).sort((a, b) => b[1] - a[1])[0];
  set('cr-matches', c.matches);
  set('cr-winrate', c.matches ? `${Math.round(100 * save.wins / c.matches)}%` : '–');
  set('cr-record', `${save.wins} W · ${save.losses} L`);
  set('cr-rounds', `${c.roundsWon} / ${c.rounds}`);
  set('cr-acc', c.shots ? `${Math.round(100 * c.hits / c.shots)}%` : '–');
  set('cr-dealt', Math.round(c.dealt));
  set('cr-taken', Math.round(c.taken));
  set('cr-fav', fav ? fav[0] : '–');
  set('cr-streak', c.bestStreak);
  set('cr-pkills', c.portalKills);
  set('cr-trips', c.trips);
  set('cr-time', `${Math.floor(c.time / 60)} min`);
}
// Applies the chosen graphics quality. Materials change with the next arena
// load, so in the lobby the arena is rebuilt on the spot.
function applyQuality() {
  Q = QUALITY[save.quality];
  perf.scale = 1; perf.settle = 2;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, Q.ratio));
  portalRenderer.maxViews = Q.views;
  setWorldQuality(Q.cheap, Q.shadows);
  resize();
  arena.stale = true;
  if (game.state === 'menu' || game.state === 'gate' || game.state === 'over') enterLobby();
}
function setOption(key, raw) {
  if (!OPTION_VALUES[key]) return; // a button styled like an option, not an option
  const v = OPTION_VALUES[key].find((x) => String(x) === String(raw));
  if (v === undefined) return;
  save[key] = v;
  document.querySelectorAll(`.opt[data-k="${key}"]`).forEach((b) => b.classList.toggle('on', b.dataset.v === String(v)));
  persist();
  refreshProfile();
  if (key === 'quality' && Q !== QUALITY[v]) applyQuality();
  if (key === 'sketch') document.body.classList.toggle('sketch', !!v && !CLASSIC);
  if (key === 'mode') {
    // The chosen mode card is marked, and Play does what that mode needs.
    $('mode-bots').classList.toggle('on', v === 'bots');
    $('mode-online').classList.toggle('on', v === 'online');
  }
  if (key === 'fighters' || key === 'target' || key === 'mode') {
    const ffa = save.fighters > 2;
    $('target-label').textContent = ffa ? 'Kills to win' : 'Rounds to win';
    document.querySelectorAll('.opt[data-k="target"]').forEach((b) => { b.textContent = ffa ? Number(b.dataset.v) * 3 : b.dataset.v; });
  }
}
function setSlider(key, value) {
  save[key] = Number(value);
  const el = document.querySelector(`input[data-s="${key}"]`);
  el.value = save[key];
  $(`${key}-val`).textContent = key === 'fov' ? `${save.fov}°` : (key === 'sens' ? `${save.sens.toFixed(1)}×` : `${Math.round(save[key] * 100)}%`);
  if (key === 'fov') { camera.fov = save.fov; camera.updateProjectionMatrix(); }
  if (key === 'music' || key === 'sfx') setVolume(key, save[key]);
  persist();
}
function setSwatch(key, value) {
  save[key] = value;
  document.querySelectorAll(`.sw[data-k="${key}"]`).forEach((b) => b.classList.toggle('on', b.dataset.v === value));
  paintAvatar();
  persist();
}
function setTab(tab) {
  game.tab = tab;
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('on', p.dataset.pane === tab));
  $('menu').dataset.tab = tab;
}
for (const key of Object.keys(OPTION_VALUES)) setOption(key, save[key]);
for (const key of ['sens', 'fov', 'music', 'sfx']) setSlider(key, save[key]);
setSwatch('suit', save.suit); setSwatch('glow', save.glow);
$('name').value = save.name;
refreshProfile();
document.querySelectorAll('.opt').forEach((b) => b.addEventListener('click', () => setOption(b.dataset.k, b.dataset.v)));
document.querySelectorAll('.sw').forEach((b) => b.addEventListener('click', () => setSwatch(b.dataset.k, b.dataset.v)));
document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
document.querySelectorAll('input[data-s]').forEach((el) => el.addEventListener('input', () => setSlider(el.dataset.s, el.value)));
$('name').addEventListener('input', () => {
  save.name = $('name').value.trim().slice(0, 12) || 'Player';
  persist();
  refreshProfile();
});
// Interface sounds, and the first tap also unlocks audio so the menu music can start.
document.addEventListener('pointerdown', (e) => {
  initAudio();
  if (e.target.closest && e.target.closest('button')) sfx.uiClick();
});
document.addEventListener('pointerover', (e) => {
  if (!isTouch && e.target.closest && e.target.closest('button') && !(e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('button') === e.target.closest('button'))) sfx.uiHover();
});
// Entry screen: one tap starts the audio and goes fullscreen, then the lobby.
$('enter').addEventListener('click', () => {
  initAudio();
  goFullscreen();
  sfx.uiStart();
  game.state = 'menu';
  showScreen('menu');
});
$('fs').addEventListener('click', toggleFullscreen);
// Keyboard settings (the list itself is drawn once the bindings are loaded, further down)
$('binds').addEventListener('click', (e) => {
  const b = e.target.closest('.bind');
  if (!b) return;
  rebinding = rebinding === b.dataset.a ? null : b.dataset.a;
  renderBinds();
});
$('binds-reset').addEventListener('click', () => { save.binds = null; rebuildBinds(); persist(); renderBinds(); });

// Touch layout: every on-screen button can be dragged to a new place and
// they can all be made bigger or smaller.
const LAYOUT_IDS = ['b-fire', 'b-jump', 'b-portal', 'b-x0', 'b-x1', 'b-reload', 'b-skill', 'b-pause'];
function applyLayout() {
  for (const id of LAYOUT_IDS) {
    const el = $(id), at = save.layout[id];
    if (at) {
      el.style.left = `${at[0] * 100}%`; el.style.top = `${at[1] * 100}%`;
      el.style.right = 'auto'; el.style.bottom = 'auto';
      el.style.translate = '-50% -50%';
    } else {
      for (const k of ['left', 'top', 'right', 'bottom', 'translate']) el.style[k] = '';
    }
    el.style.scale = save.btnScale === 1 ? '' : String(save.btnScale);
  }
}
function openLayoutEditor() {
  game.state = 'layout';
  document.body.classList.add('editing');
  showScreen('hud');
  $('layout-bar').classList.remove('hidden');
}
function closeLayoutEditor() {
  persist();
  document.body.classList.remove('editing');
  $('layout-bar').classList.add('hidden');
  game.state = 'menu';
  showScreen('menu');
}
{
  let drag = null;
  for (const id of LAYOUT_IDS) {
    $(id).addEventListener('pointerdown', (e) => {
      if (game.state !== 'layout') return;
      drag = id;
      $(id).setPointerCapture(e.pointerId);
      $(id).classList.add('drag');
      e.preventDefault();
    });
    $(id).addEventListener('pointermove', (e) => {
      if (drag !== id) return;
      save.layout[id] = [clampN(e.clientX / window.innerWidth, 0.03, 0.97), clampN(e.clientY / window.innerHeight, 0.05, 0.95)];
      applyLayout();
    });
    const drop = () => { if (drag === id) { drag = null; $(id).classList.remove('drag'); } };
    $(id).addEventListener('pointerup', drop);
    $(id).addEventListener('pointercancel', drop);
  }
}
$('layout-edit').addEventListener('click', openLayoutEditor);
$('layout-done').addEventListener('click', closeLayoutEditor);
$('layout-reset').addEventListener('click', () => { save.layout = {}; save.btnScale = 1; applyLayout(); });
$('layout-smaller').addEventListener('click', () => { save.btnScale = Math.max(0.7, +(save.btnScale - 0.1).toFixed(2)); applyLayout(); });
$('layout-bigger').addEventListener('click', () => { save.btnScale = Math.min(1.5, +(save.btnScale + 0.1).toFixed(2)); applyLayout(); });
applyLayout();
$('tut-again').addEventListener('click', () => { save.tutorial = false; persist(); startMatch(); });
// Installing as an app: browsers that support it hand us a prompt to show later.
let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; $('install-row').classList.remove('hidden'); });
$('install').addEventListener('click', () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  installPrompt = null;
  $('install-row').classList.add('hidden');
});
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
$('start').addEventListener('click', () => {
  if (save.mode === 'online') {
    // Play creates a room; with a room open, the host's Play starts the match.
    if (!net.connected) onlineConnect('create');
    else if (net.host) hostBegin();
    else onlineStatus(`Room ${net.code} · only the host can start the match`);
    return;
  }
  if (net.connected) leaveOnline('');
  startMatch();
});
for (const id of ['mode-bots', 'mode-online']) {
  $(id).addEventListener('click', (e) => {
    if (e.target.closest('input, .opt')) return; // the card's own controls
    setOption('mode', $(id).dataset.mode);
  });
}
$('retry').addEventListener('click', () => {
  // Online, "play again" restarts for both players if the other one is still there.
  if (game.online && net.connected) {
    if (net.host) hostBegin(); else toast('Waiting for the host to start again', 1.5);
    return;
  }
  game.online = false;
  startMatch();
});
$('to-menu').addEventListener('click', toMenu);
$('quit').addEventListener('click', toMenu);
$('resume').addEventListener('click', () => {
  initAudio();
  game.state = 'playing';
  showScreen('hud');
  lock();
});

// ---------- Input ----------
const keys = {};
// Keyboard bindings. The rest of the code keeps thinking in the default keys
// (W, Space, Q...); a pressed key is translated to the default key of
// whatever action it is bound to.
const ACTIONS = [
  ['forward', 'Move forward', 'KeyW'], ['back', 'Move back', 'KeyS'], ['left', 'Move left', 'KeyA'], ['right', 'Move right', 'KeyD'],
  ['jump', 'Jump / jetpack', 'Space'], ['sprint', 'Sprint', 'ShiftLeft'],
  ['portal1', 'Portal 1', 'KeyQ'], ['portal2', 'Portal 2', 'KeyE'], ['closeBoth', 'Close both portals', 'KeyF'],
  ['reload', 'Reload', 'KeyR'], ['fists', 'Switch weapon', 'KeyV'], ['grab', 'Grab / swap', 'KeyG'], ['ability', 'Use ability', 'KeyC'],
  ['pause', 'Pause', 'KeyP'], ['music', 'Music on / off', 'KeyM'],
];
const DEFAULT_KEYS = new Set(ACTIONS.map((a) => a[2]));
let keyToDefault = {};
function rebuildBinds() {
  if (!save.binds) save.binds = {};
  for (const [id, , def] of ACTIONS) if (!save.binds[id]) save.binds[id] = def;
  keyToDefault = {};
  for (const [id, , def] of ACTIONS) keyToDefault[save.binds[id]] = def;
}
function canon(code) {
  if (code in keyToDefault) return keyToDefault[code];
  return DEFAULT_KEYS.has(code) ? 'Unbound' : code; // a default key that was given away does nothing
}
function keyName(code) {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  const names = { Space: 'Space', ShiftLeft: 'Shift', ShiftRight: 'R Shift', ControlLeft: 'Ctrl', ControlRight: 'R Ctrl', AltLeft: 'Alt', AltRight: 'R Alt',
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Enter: 'Enter', Tab: 'Tab', Backspace: 'Back', CapsLock: 'Caps' };
  return names[code] || code;
}
// Shows the current keys wherever the page mentions one, and in the settings list.
let rebinding = null;
function renderBinds() {
  document.querySelectorAll('[data-key]').forEach((el) => { el.textContent = keyName(save.binds[el.dataset.key]); });
  $('binds').innerHTML = ACTIONS.map(([id, label]) =>
    `<div class="rule"><span>${label}</span><button class="opt bind${rebinding === id ? ' on' : ''}" data-a="${id}">${rebinding === id ? 'Press a key…' : keyName(save.binds[id])}</button></div>`).join('');
}
function bindKey(id, code) {
  // If the key was doing something else, the two actions swap keys.
  const other = ACTIONS.find((a) => a[0] !== id && save.binds[a[0]] === code);
  if (other) save.binds[other[0]] = save.binds[id];
  save.binds[id] = code;
  rebuildBinds();
  persist();
}
rebuildBinds();
renderBinds();
window.addEventListener('keydown', (e) => {
  if (!rebinding) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (e.code !== 'Escape') bindKey(rebinding, e.code);
  rebinding = null;
  renderBinds();
}, { capture: true });
let muted = false;
// Which layout is showing follows the last kind of input used: touching the
// screen brings up the on-screen controls, a real mouse or a key puts them away.
let lastTouch = -1e9;
function setInputMode(touch) {
  if (touch === isTouch) return;
  isTouch = touch;
  document.body.classList.toggle('touch', touch);
  stick.x = stick.y = 0; stick.active = false;
  $('stick').classList.add('hidden');
  touches.clear();
  game.firing = false;
  keys.Space = false;
  if (game.tutorial) showTutStep();
}
window.addEventListener('touchstart', () => { lastTouch = performance.now(); setInputMode(true); }, { capture: true, passive: true });
window.addEventListener('mousemove', (e) => {
  // touches also produce mouse events; only a real mouse counts
  if ((e.movementX || e.movementY) && performance.now() - lastTouch > 1200) setInputMode(false);
});
window.addEventListener('keydown', () => { if (performance.now() - lastTouch > 1200) setInputMode(false); }, { capture: true });
window.addEventListener('keydown', (e) => {
  if (e.target === $('name')) return;
  if (game.state !== 'playing') return;
  if (game.phase === 'replay') { if (canon(e.code) === 'Space' || e.code === 'Enter') finishReplay(); return; }
  const code = canon(e.code);
  keys[code] = true;
  if (code === 'KeyQ') placePortal(0);
  else if (code === 'KeyE') placePortal(1);
  else if (code === 'KeyF') {
    if (player.inPortal && player.inPortal.pair === myPortals) ejectPlayer();
    myPortals.clear();
    if (game.online) net.send({ t: 'pclose', i: -1 });
    sfx.portalFail();
  } else if (code === 'KeyR') reload();
  else if (code === 'KeyV') toggleFists();
  else if (code === 'KeyG') grab();
  else if (code === 'KeyC') useAbility();
  else if (code === 'KeyP') { if (document.pointerLockElement) document.exitPointerLock(); else pauseGame(); }
  else if (code === 'KeyM') { muted = !muted; setVolume('music', muted ? 0 : save.music); toast(muted ? 'Music off' : 'Music on', 0.8); }
  else if (e.code === 'Enter' && game.tutorial) skipTutorial();
  else if ((code === 'Digit1' || code === 'Digit2') && !e.repeat) {
    // Tap to hold that weapon, keep the key down to drop it.
    const n = Number(code[5]) - 1;
    selectSlot(n);
    game.slotHold = game.slots[n] >= 0 ? { n, t: performance.now(), key: code } : null;
  }
  if (code === 'Space' || e.code === 'Space' || e.code === 'Tab' || e.code.startsWith('Arrow')) e.preventDefault();
});
window.addEventListener('keyup', (e) => {
  keys[canon(e.code)] = false; keys[e.code] = false;
  if (game.slotHold && game.slotHold.key === canon(e.code)) game.slotHold = null;
});
window.addEventListener('mousemove', (e) => {
  if (game.state !== 'playing' || document.pointerLockElement !== canvas) return;
  const k = 0.0022 * save.sens;
  player.yaw -= e.movementX * k;
  player.pitch = clampN(player.pitch - e.movementY * k * (save.invertY ? -1 : 1), -1.5, 1.5);
});
canvas.addEventListener('mousedown', (e) => {
  if (game.state !== 'playing') return;
  if (document.pointerLockElement !== canvas) lock();
  if (game.phase === 'replay') { finishReplay(); return; }
  if (e.button === 0) { game.firing = true; game.triggerHeld = false; }
  if (e.button === 1) { toggleFists(); e.preventDefault(); }
  if (e.button === 2) portalPress('mouse');
});
window.addEventListener('mouseup', (e) => { if (e.button === 0) game.firing = false; if (e.button === 2) portalRelease('mouse'); });
window.addEventListener('contextmenu', (e) => e.preventDefault());
let wheelAt = 0;
window.addEventListener('wheel', () => {
  // one switch per flick of the wheel
  if (game.state === 'playing' && performance.now() - wheelAt > 250) { wheelAt = performance.now(); toggleFists(); }
});

// Touch controls: left half = movement stick, right half = look, plus buttons.
const stick = { x: 0, y: 0, active: false };
const touches = new Map();
const STICK_R = 55;
function pauseGame() {
  if (game.state !== 'playing') return;
  game.state = 'paused';
  game.firing = false;
  stick.x = stick.y = 0; stick.active = false;
  $('stick').classList.add('hidden');
  touches.clear();
  for (const k in keys) keys[k] = false;
  showScreen('pause');
}
// The touch layer is always wired up; it is only on screen in touch mode.
{
  const layer = $('touch');
  const opts = { passive: false };
  layer.addEventListener('touchstart', (e) => {
    if (e.cancelable) e.preventDefault();
    if (game.state !== 'playing') return;
    if (game.phase === 'replay') { finishReplay(); return; }
    for (const t of e.changedTouches) {
      // The gun / fists selector can be tapped directly.
      const inside = (id) => { const r = $(id).getBoundingClientRect(); return t.clientX >= r.left && t.clientX <= r.right && t.clientY >= r.top - 6 && t.clientY <= r.bottom + 6; };
      if (game.tutorial && inside('tut')) { skipTutorial(); continue; }
      // The two weapon slots: tap to hold that weapon, keep the finger down to drop it.
      const sl = inside('st-gun') ? 0 : inside('st-fist') ? 1 : -1;
      if (sl >= 0) {
        selectSlot(sl);
        game.slotHold = game.slots[sl] >= 0 ? { n: sl, t: performance.now(), id: t.identifier } : null;
        touches.set(t.identifier, { type: 'slot' });
        continue;
      }
      const btn = t.target.closest ? t.target.closest('[data-act]') : null;
      const act = btn ? btn.dataset.act : null;
      if (act === 'pause') pauseGame();
      else if (act) {
        // Every button doubles as a look pad: keep the finger down and drag
        // to turn the camera while it does its thing.
        if (act === 'fire') game.firing = true;
        else if (act === 'jump') keys.Space = true;
        else if (act === 'portal') portalPress(t.identifier);
        else if (act === 'x0') closeMyPortal(0);
        else if (act === 'x1') closeMyPortal(1);
        else if (act === 'skill') useAbility();
        else if (act === 'grab') grab();
        else if (act === 'reload') reload();
        touches.set(t.identifier, { type: 'look', fire: act === 'fire', jump: act === 'jump', portal: act === 'portal', x: t.clientX, y: t.clientY });
      } else if (t.clientX < window.innerWidth / 2 && !stick.active) {
        stick.active = true;
        touches.set(t.identifier, { type: 'stick', x: t.clientX, y: t.clientY });
        const el = $('stick');
        el.style.left = `${t.clientX}px`; el.style.top = `${t.clientY}px`;
        $('knob').style.transform = 'translate(-50%, -50%)';
        el.classList.remove('hidden');
      } else {
        touches.set(t.identifier, { type: 'look', x: t.clientX, y: t.clientY });
      }
    }
  }, opts);
  layer.addEventListener('touchmove', (e) => {
    if (e.cancelable) e.preventDefault();
    for (const t of e.changedTouches) {
      const s = touches.get(t.identifier);
      if (!s) continue;
      if (s.type === 'stick') {
        let dx = t.clientX - s.x, dy = t.clientY - s.y;
        const d = Math.hypot(dx, dy);
        if (d > STICK_R) { dx *= STICK_R / d; dy *= STICK_R / d; }
        stick.x = dx / STICK_R; stick.y = dy / STICK_R;
        $('knob').style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
      } else if (s.type === 'look') {
        const k = 0.006 * save.sens * game.assistSlow;
        player.yaw -= (t.clientX - s.x) * k;
        player.pitch = clampN(player.pitch - (t.clientY - s.y) * k * (save.invertY ? -1 : 1), -1.5, 1.5);
        s.x = t.clientX; s.y = t.clientY;
      }
    }
  }, opts);
  const end = (e) => {
    if (e.cancelable) e.preventDefault();
    for (const t of e.changedTouches) {
      const s = touches.get(t.identifier);
      if (!s) continue;
      touches.delete(t.identifier);
      if (s.type === 'slot') { if (game.slotHold && game.slotHold.id === t.identifier) game.slotHold = null; continue; }
      if (s.type === 'stick') {
        stick.x = stick.y = 0; stick.active = false;
        $('stick').classList.add('hidden');
      }
      if (s.jump) keys.Space = false;
      if (s.fire) game.firing = false;
      if (s.portal) portalRelease(t.identifier);
    }
  };
  layer.addEventListener('touchend', end, opts);
  layer.addEventListener('touchcancel', end, opts);
  document.addEventListener('visibilitychange', () => { if (document.hidden) pauseGame(); });
}

// ---------- Weapons ----------
function setWeapon(i, silent = false) {
  if (!game.owned[i]) return;
  if (i === game.weapon && views[i].visible && !game.fists) return;
  rl.on = false;
  game.fists = false;
  fists.group.visible = false;
  game.weapon = i;
  game.fireCd = Math.max(game.fireCd, 0.3);
  game.swapT = 0.3;
  views.forEach((m, k) => { m.visible = k === i; });
  if (!silent) sfx.swap();
}
// Holds what is in slot n: a weapon, or fists if that hand is empty.
function selectSlot(n, silent) {
  game.slot = n;
  const i = game.slots[n];
  if (i >= 0) { setWeapon(i, silent); return; }
  if (game.fists && fists.group.visible) return;
  rl.on = false;
  game.fists = true;
  game.swapT = 0.3;
  game.fireCd = Math.max(game.fireCd, 0.25);
  views.forEach((m) => { m.visible = false; });
  fists.group.visible = true;
  if (!silent) sfx.swap();
}
// Switches to the other slot.
function toggleFists() {
  if (game.state !== 'playing' || game.phase === 'replay') return;
  selectSlot(1 - game.slot);
}

// Reloading happens in stages, each with its own sound and animation. The
// ammo only changes when the new magazine (or each shell) actually goes in,
// so switching weapons or firing early interrupts it.
//  - Magazine weapons: mag out, mag in, and a rack of the slide only if the
//    gun was run dry. Reloading early keeps the round in the chamber (+1).
//  - Shotgun: one shell at a time; firing stops the reload.
const rl = { on: false, t: 0, dur: 0, type: 'mag', empty: false, tOut: 0, tIn: 0, tRack: 0, out: false, in: false, rack: false, phase: '', left: 0, each: 1 };
function capacity(i) {
  const w = WEAPONS[i];
  return w.mag + (w.chamber && game.ammo[i] > 0 ? 1 : 0);
}
function reload() {
  const i = game.weapon, w = WEAPONS[i];
  if (game.fists || rl.on || game.phase === 'replay' || game.reserve[i] <= 0 || game.ammo[i] >= capacity(i)) return;
  Object.assign(rl, { on: true, t: 0, type: w.reload.type, empty: game.ammo[i] === 0, out: false, in: false, rack: false });
  if (rl.type === 'mag') {
    rl.dur = rl.empty ? w.reload.tEmpty : w.reload.t;
    rl.tOut = 0.3; rl.tIn = w.reload.t * 0.68; rl.tRack = rl.dur - 0.38;
  } else {
    rl.phase = 'start'; rl.left = w.reload.start; rl.each = w.reload.each;
  }
}
function reloadProgress() {
  const i = game.weapon;
  if (rl.type === 'mag') return clampN(rl.t / rl.dur, 0, 1);
  return clampN(game.ammo[i] / WEAPONS[i].mag, 0, 1);
}
function updateReload(dt) {
  if (!rl.on) return;
  const i = game.weapon, w = WEAPONS[i];
  rl.t += dt;
  if (rl.type === 'mag') {
    if (!rl.out && rl.t >= rl.tOut) { rl.out = true; sfx.magOut(); }
    if (!rl.in && rl.t >= rl.tIn) {
      rl.in = true;
      sfx.magIn();
      const need = Math.min(capacity(i) - game.ammo[i], game.reserve[i]);
      game.ammo[i] += need;
      if (game.reserve[i] !== Infinity) game.reserve[i] -= need;
    }
    if (rl.empty && !rl.rack && rl.t >= rl.tRack) { rl.rack = true; sfx.rack(); }
    if (rl.t >= rl.dur) rl.on = false;
    return;
  }
  rl.left -= dt;
  if (rl.left > 0) return;
  if (rl.phase === 'start') {
    rl.phase = 'shell'; rl.left = rl.each;
  } else if (rl.phase === 'shell') {
    game.ammo[i]++; game.reserve[i]--;
    sfx.shell();
    if (game.ammo[i] < w.mag && game.reserve[i] > 0) rl.left = rl.each;
    else { rl.phase = 'end'; rl.left = w.reload.end; if (rl.empty) sfx.pump(); }
  } else {
    rl.on = false;
  }
}
// Positions the weapon in view: idle sway, recoil, weapon swap and every reload stage.
function poseGun(dt) {
  const m = views[game.weapon], u = m.userData, w = WEAPONS[game.weapon];
  game.swapT = Math.max(0, game.swapT - dt);
  game.pumpT = Math.max(0, game.pumpT - dt);
  let drop = 0, magOut = 0, rack = 0;
  u.mag.visible = w.id !== 'shotgun';
  if (rl.on && rl.type === 'mag') {
    const t = rl.t;
    drop = smooth(t / 0.22) * (1 - smooth((t - (rl.dur - 0.25)) / 0.25));
    if (t >= rl.tOut) magOut = t < rl.tIn - 0.28 ? Math.min(1, (t - rl.tOut) / 0.16) : Math.max(0, (rl.tIn - t) / 0.28);
    if (rl.empty) rack = bump((t - rl.tRack) / 0.3);
  } else if (rl.on) {
    drop = rl.phase === 'end' ? smooth(rl.left / 0.3) * 0.8 : smooth(rl.t / 0.25) * 0.8;
    if (rl.phase === 'shell') { u.mag.visible = true; magOut = smooth(rl.left / rl.each); }
    if (rl.phase === 'end' && rl.empty) rack = bump(1 - rl.left / w.reload.end);
  }
  if (w.id === 'shotgun') rack = Math.max(rack, bump(1 - game.pumpT / 0.45));
  if (w.id === 'pistol') rack = Math.max(rack, game.kick);
  // Fists: the hand that is punching shoots forward and comes back.
  player.punchT = Math.max(0, player.punchT - dt);
  const jab = bump(1 - player.punchT / 0.24);
  for (const [hand, n] of [[fists.right, 0], [fists.left, 1]]) {
    const side = hand.userData.side, j = player.punchHand === n ? jab : 0;
    // The little arms come up from the bottom corners of the screen and sway a
    // bit; the punching one shoots forward to the middle, stretching as it goes.
    const idle = Math.sin(game.time * 2.4 + n * 1.7) * 0.006;
    hand.position.set(-0.17 + side * 0.23 - side * j * 0.17, -0.07 + idle + j * 0.13, -0.22 - j * 0.4);
    hand.rotation.set(0.5 - j * 0.42, side * -0.2 + side * j * 0.22, side * -0.15);
    hand.scale.set(0.8 * (1 - j * 0.12), 0.8 * (1 - j * 0.12), 0.8 * (1 + j * 0.35));
  }
  const swap = smooth(game.swapT / 0.3);
  const speed = Math.hypot(player.vel.x, player.vel.z);
  const bob = player.onGround ? Math.sin(player.stride * 2.9) * Math.min(1, speed / 7) : 0;
  gun.position.set(0.17 + bob * 0.006, -0.17 - drop * 0.09 - swap * 0.22 - Math.abs(bob) * 0.008 - game.kick * 0.008, -0.42 + game.kick * 0.045);
  gun.rotation.set(game.kick * 0.11 - drop * 0.4 - swap * 0.6, drop * 0.3, drop * 0.55);
  u.mag.position.copy(u.magRest);
  u.mag.position.y -= magOut * (w.id === 'shotgun' ? 0.12 : 0.32);
  u.slide.position.copy(u.slideRest);
  u.slide.position.z += rack * (w.id === 'shotgun' ? 0.09 : 0.05);
}

// A punch: thrown with the fire button while the fists are up.
function punch() {
  if (player.punchCd > 0) return;
  player.punchCd = MELEE.cooldown;
  player.punchT = 0.24;
  player.punchHand = 1 - player.punchHand;
  sfx.swing();
  if (game.online) net.send({ t: 'f', w: -1, s: [] });
  stats.shots++;
  camera.updateMatrixWorld();
  const { origin, dir } = aim();
  // The closest rival in reach and in front.
  let tg = null, bd = MELEE.range;
  const to = new THREE.Vector3(), v = new THREE.Vector3();
  for (const f of rivals) {
    if (!f.alive) continue;
    const d = v.copy(f.pos).sub(origin).length();
    v.normalize();
    if (d < bd && v.dot(dir) >= 0.5 && !rayBoxes(origin, v, d, true)) { bd = d; tg = f; to.copy(v); }
  }
  if (!tg) return;
  stats.hits++;
  sfx.punch();
  buzz(20);
  game.shake = Math.max(game.shake, 0.15);
  burst(tg.pos.clone().addScaledVector(to, -0.5), 0xffffff, 16, 5);
  pow(tg.pos, 'BONK!');
  tg.vel.addScaledVector(to, 7);
  if (game.online) sendPush(tg, [to.x * 7, 0, to.z * 7]);
  hitMarker(hurtBot(MELEE.dmg * (player.fx.quad > 0 ? 2 : 1), MELEE.name, false, tg));
}

// Spent casings: a few brass bits that hop out of the gun and bounce once.
const casings = Array.from({ length: 18 }, () => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.02, 0.05), new THREE.MeshBasicMaterial({ color: 0xd9a441 }));
  m.visible = false;
  scene.add(m);
  return { m, vel: new THREE.Vector3(), life: 0, floor: 0, hit: false };
});
let casingNext = 0;
function spawnCasing() {
  if (Q.fx < 1) return;
  const c = casings[casingNext]; casingNext = (casingNext + 1) % casings.length;
  c.m.position.set(0.2, -0.1, -0.45).applyMatrix4(camera.matrixWorld);
  c.vel.set(2.2 + Math.random(), 2.4 + Math.random(), 0.4 * (Math.random() - 0.5)).applyQuaternion(camera.quaternion).add(player.vel);
  c.life = 1.5; c.floor = player.pos.y - HY + 0.02; c.hit = false;
  c.m.visible = true;
}
function updateCasings(dt) {
  for (const c of casings) {
    if (c.life <= 0) continue;
    c.life -= dt;
    c.vel.y -= 20 * dt;
    c.m.position.addScaledVector(c.vel, dt);
    c.m.rotation.x += dt * 14; c.m.rotation.z += dt * 9;
    if (c.m.position.y < c.floor && c.vel.y < 0) {
      c.m.position.y = c.floor;
      c.vel.y *= -0.35; c.vel.x *= 0.5; c.vel.z *= 0.5;
      if (!c.hit) { c.hit = true; sfxAt('casing', c.m.position); }
    }
    if (c.life <= 0) c.m.visible = false;
  }
}

// ---------- Abilities ----------
// `from` is the bot that set it off, or nothing when it is the player's.
function shockwave(pos, from) {
  for (let k = 0; k < 28; k++) {
    const a = k / 28 * 6.283;
    burst(_t1.set(pos.x + Math.cos(a) * 1.5, pos.y - 0.3, pos.z + Math.sin(a) * 1.5), 0xff9a3d, 3, 9);
  }
  sfxAt('shockwave', pos);
  game.shake = Math.max(game.shake, 0.8 * Math.max(0, 1 - pos.distanceTo(player.pos) / 25));
  const blast = (target, then) => {
    if (target.alive === false) return;
    const to = target.pos.clone().sub(pos), d = to.length();
    if (d > 7.5) return;
    to.normalize();
    if (rayBoxes(pos, to, d, true)) return;
    const push = 15 * (1 - d / 10);
    target.vel.x += to.x * push; target.vel.z += to.z * push; target.vel.y = 6.5;
    target.onGround = false;
    then(to, push);
  };
  if (from) blast(from.target, () => foeAttack(from, from.target, 18 * from.diff.dmg + 6, 'Shockwave'));
  else for (const f of rivals) blast(f, (to, push) => {
    if (game.online) sendPush(f, [to.x * push, 6.5, to.z * push]);
    hitMarker(hurtBot(25 * (player.fx.quad > 0 ? 2 : 1), 'Shockwave', false, f));
  });
}
function useAbility() {
  const ab = game.ability;
  if (!ab || game.state !== 'playing' || game.phase !== 'fight' || game.abilityCd > 0 || player.hp <= 0) return;
  if (ab.id === 'dash') {
    const dir = camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize();
    player.vel.x = dir.x * 30; player.vel.z = dir.z * 30;
    player.dashT = 0.2;
    burst(player.pos, 0xffffff, 18, 5);
    sfx.dash();
  } else if (ab.id === 'shockwave') {
    if (game.online) net.send({ t: 'fx', k: 'shock', p: r2(player.pos) });
    shockwave(player.pos.clone(), false);
  } else if (ab.id === 'cloak') {
    env.cloak = 5;
    sfx.cloak();
  } else if (ab.id === 'barrier') {
    player.fx.guard = 2.5;
    burst(player.pos, 0x6bc8ff, 30, 4);
    sfx.barrier();
  } else if (ab.id === 'mend') {
    if (player.hp >= 100) return;
    player.hp = Math.min(100, player.hp + 60);
    burst(player.pos, 0x5dff8a, 30, 4);
    sfx.mend();
  } else return;
  buzz(25);
  game.abilityCd = 0.7;
  if (--ab.charges <= 0) game.ability = null;
}

function aim() {
  const origin = camera.getWorldPosition(new THREE.Vector3());
  const dir = camera.getWorldDirection(new THREE.Vector3());
  return { origin, dir };
}
function muzzlePos() {
  return new THREE.Vector3(0.17, -0.14, -0.9).applyMatrix4(camera.matrixWorld);
}
function hitMarker(killed) {
  sfx.hit();
  const ch = $('cross');
  ch.classList.remove('hit', 'kill'); void ch.offsetWidth; ch.classList.add(killed ? 'kill' : 'hit');
}

function fire() {
  if (game.fists) { punch(); return; }
  const i = game.weapon, w = WEAPONS[i];
  if (rl.on) {
    // A half-loaded shotgun can still be fired; that ends the reload.
    if (rl.type === 'shell' && game.ammo[i] > 0 && rl.phase !== 'start') rl.on = false; else return;
  }
  // Holding the trigger keeps every weapon firing, each at its own pace.
  if (game.fireCd > 0) return;
  if (game.ammo[i] <= 0) {
    if (game.reserve[i] > 0) reload();
    else { sfx.empty(); game.fireCd = 0.3; if (i !== 0) { toast(`${w.name} is empty`); setWeapon(0); } }
    return;
  }
  game.ammo[i]--;
  game.fireCd = w.rate;
  game.kick = 1;
  if (w.id === 'shotgun') game.pumpT = 0.45;
  stats.shots++;
  env.cloak = 0; // shooting gives you away
  if (w.id === 'shotgun' || w.rail) game.shake = Math.max(game.shake, 0.22);
  if (!w.grenade && !w.rail && !w.flame) spawnCasing();
  sfx[w.snd]();
  muzzle.color.set(w.color); muzzle.intensity = 40;
  camera.updateMatrixWorld();
  const { origin, dir } = aim();
  if (w.grenade) {
    launchGrenade(origin, dir, 'player');
    if (game.online) net.send({ t: 'nade', o: r2(origin), d: r3(dir) });
  } else {
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    let hitAny = false, killed = false, via = false, total = 0, where = null;
    const seen = [], netAcc = new Map(); // what the other players see of this shot, and who it hurt
    for (let p = 0; p < w.pellets; p++) {
      const d = dir.clone()
        .addScaledVector(right, (Math.random() - 0.5) * 2 * w.spread)
        .addScaledVector(up, (Math.random() - 0.5) * 2 * w.spread).normalize();
      hitFoe = null;
      const r = tracePortals(origin, d, w.range || 200, botHit, w.bounces || 0);
      const tg = hitFoe || bot;
      if (game.online && seen.length < 20) for (const [a, b] of r.segs) seen.push([...r2(a), ...r2(b)]);
      if (w.flame) {
        // fire: a spray of sparks along the jet instead of a tracer
        const end = r.segs[0][1], from = muzzlePos();
        for (let k = 0; k < 3; k++) burst(from.clone().lerp(end, 0.15 + Math.random() * 0.85), k ? 0xff7a2a : 0xffd24b, 2, 2.5);
      } else r.segs.forEach(([a, b], k) => addTracer(k === 0 ? muzzlePos() : a, b, w.color, w.rail ? 0.55 : 0.09));
      if (r.hit) {
        hitAny = true;
        via = via || r.via;
        burst(r.point, 0xff5a4a, w.rail ? 24 : 5, 3);
        if (game.phase === 'fight') {
          const dmg = w.dmg * (player.fx.quad > 0 ? 2 : 1);
          stats.dealt += Math.min(dmg, Math.max(0, tg.hp));
          game.focus = tg;
          total += dmg; where = r.point;
          if (game.online) { tg.flash = 0.12; netAcc.set(tg, (netAcc.get(tg) || 0) + dmg); }
          else if (tg.damage(dmg)) { killed = true; if (game.mode === 'ffa') foeDown(tg, player, w.name); }
        }
      } else if (r.point && r.wall && !w.flame) {
        burst(r.point, w.color, w.rail ? 14 : 3, 2);
      }
    }
    if (hitAny) { stats.hits++; hitMarker(killed); if (w.rail && where) pow(where, 'ZAP!'); }
    if (where) dmgNumber(where, total);
    if (killed && game.mode !== 'ffa') endRound(true, via, w.name);
    if (game.online) {
      net.send({ t: 'f', w: i, s: seen });
      for (const [f, n] of netAcc) sendHit(f, n, w.name, via);
    }
  }
  if (game.ammo[i] <= 0 && game.reserve[i] > 0 && game.phase === 'fight') reload();
}

// Grenades bounce off the level, travel through portals and blow up on a
// timer or when they touch the bot.
const grenades = [];
const G_GEO = new THREE.SphereGeometry(0.15, 10, 8);
const G_MAT = new THREE.MeshBasicMaterial({ color: WEAPONS[weaponIndex('launcher')].color });
const BLAST = 5.5;
function launchGrenade(origin, dir, owner) {
  const mesh = new THREE.Mesh(G_GEO, G_MAT);
  const pos = origin.clone().addScaledVector(dir, 0.5);
  mesh.position.copy(pos);
  scene.add(mesh);
  grenades.push({ pos, vel: dir.clone().multiplyScalar(24).add(new THREE.Vector3(0, 3, 0)), fuse: 1.7, mesh, via: false, owner });
}
function clearGrenades() {
  for (const g of grenades) scene.remove(g.mesh);
  grenades.length = 0;
}
function explode(g) {
  scene.remove(g.mesh);
  grenades.splice(grenades.indexOf(g), 1);
  burst(g.pos, 0x9dff6b, 50, 9);
  pow(g.pos, 'BOOM!', 1.5);
  burst(g.pos, 0xffc66b, 40, 5);
  sfxAt('boom', g.pos);
  const near = Math.max(0, 1 - g.pos.distanceTo(player.pos) / 14);
  game.shake = Math.max(game.shake, near * 1.1);
  if (near > 0.4) buzz(60);
  if (game.phase !== 'fight') return;
  const mine = g.owner === 'player', thrower = g.owner && g.owner.pos ? g.owner : null; // a bot's grenade
  for (const f of rivals) {
    const db = g.pos.distanceTo(f.pos);
    if (!f.alive || db >= BLAST || f === thrower) continue;
    if (mine) {
      const dmg = (WEAPONS[weaponIndex('launcher')].dmg * (1 - db / BLAST) + 12) * (player.fx.quad > 0 ? 2 : 1);
      stats.hits++;
      hitMarker(hurtBot(dmg, 'Grenade launcher', g.via, f));
    } else if (thrower) foeAttack(thrower, f, (70 * (1 - db / BLAST) + 8) * thrower.diff.dmg, 'Grenade launcher');
  }
  if (game.phase !== 'fight') return;
  const dp = g.pos.distanceTo(player.pos);
  if (dp < BLAST) {
    const f = 1 - dp / BLAST;
    // The blast also throws the player, which doubles as a jump boost.
    const push = player.pos.clone().sub(g.pos);
    push.y += 0.6;
    player.vel.addScaledVector(push.normalize(), 13 * f);
    player.onGround = false;
    // A grenade thrown by an online opponent is only shown here; their game decides its damage.
    if (g.owner !== 'ghost') hurtPlayer(mine || !thrower ? 32 * f : (70 * f + 8) * thrower.diff.dmg * (thrower.fx.quad > 0 ? 2 : 1), g.pos, 'Grenade launcher', thrower);
  }
}
const _g1 = new THREE.Vector3(), _g2 = new THREE.Vector3(), _g3 = new THREE.Vector3();
function updateGrenades(dt) {
  for (const g of [...grenades]) {
    g.fuse -= dt;
    g.vel.y -= env.gravity * 0.8 * dt;
    const step = _g1.copy(g.vel).multiplyScalar(dt);
    const len = step.length();
    const np = _g2.copy(g.pos).add(step);
    let warped = false;
    for (const P of LINKED) {
      const z0 = P.local(g.pos, _g3).z;
      const l1 = P.local(np, _g3);
      if (z0 > 0 && l1.z <= 0 && P.inOpening(l1)) {
        np.applyMatrix4(P.toOther).addScaledVector(P.other.normal, 0.06);
        g.vel.applyMatrix4(P.rotOther);
        g.via = true; warped = true;
        sfx.teleport();
        break;
      }
    }
    if (!warped && len > 1e-6) {
      const d = step.multiplyScalar(1 / len);
      const hit = rayBoxes(g.pos, d, len + 0.15);
      if (hit) {
        np.copy(g.pos).addScaledVector(d, Math.max(0, hit.t - 0.16));
        g.vel.addScaledVector(hit.normal, -2 * g.vel.dot(hit.normal)).multiplyScalar(0.5);
        if (g.vel.length() > 2) sfxAt('bounce', g.pos);
      }
    }
    g.pos.copy(np);
    g.mesh.position.copy(np);
    // It goes off on its fuse, or as soon as it touches someone it was meant for.
    let touch = false;
    if (g.owner === 'player') { for (const f of rivals) if (f.alive && g.pos.distanceTo(f.pos) < 1.0) touch = true; }
    else {
      const t = g.owner && g.owner.target ? g.owner.target : player;
      touch = t.alive !== false && g.pos.distanceTo(t.pos) < 1.0;
    }
    if (g.fuse <= 0 || touch) explode(g);
  }
}

// ---------- Portals ----------
const _t1 = new THREE.Vector3();
// How much room the standing body needs along a portal's normal and long side.
function fit(P) {
  return P.horizontal ? { hn: HY, ey: HX } : { hn: HX, ey: HY };
}
function ejectPlayer() {
  const P = player.inPortal;
  if (!P) return;
  const { hn } = fit(P);
  const z = P.local(player.pos, _t1).z;
  if (z < hn + 0.02) player.pos.addScaledVector(P.normal, hn + 0.02 - z);
  player.inPortal = null;
}
// Pressing a portal's own button while it is open closes it (`toggle`).
// The alternate button always places or moves the next one.
function placePortal(index, toggle = true) {
  if (game.phase !== 'fight') return;
  // Closing never waits, so both can be shut one right after the other.
  if (toggle && myPortals.list[index].active) {
    if (player.inPortal && player.inPortal.pair === myPortals) ejectPlayer();
    myPortals.close(index);
    if (game.online) net.send({ t: 'pclose', i: index });
    game.nextPortal = index;
    sfx.portalFail();
    toast(`Portal ${index + 1} closed`, 0.8);
    return;
  }
  if (game.portalCd > 0) return;
  game.portalCd = 0.15;
  camera.updateMatrixWorld();
  const { origin, dir } = aim();
  if (player.inPortal && player.inPortal.pair === myPortals) ejectPlayer();
  const res = myPortals.tryPlace(index, origin, dir);
  const color = PLAYER_COLORS[index];
  if (res.point) addTracer(muzzlePos(), res.point, color, 0.2);
  if (res.ok) {
    if (game.online) net.send({ t: 'portal', i: index, o: r3(origin), d: r3(dir) });
    stats.portals++;
    buzz(10);
    sfx.portal(index);
    burst(res.point, color, 22, 4);
    pow(res.point, 'fwip', 0.7);
    game.nextPortal = 1 - index;
  } else {
    sfx.portalFail();
    toast(res.reason, 0.9);
  }
}

// One portal button: a quick press is portal 1, keeping it down is portal 2.
// Used by the phone's Portal button and by the right mouse button. It always
// places or moves the portal; closing is done with the two small buttons
// above it on a phone, or with Q / E / F on a keyboard.
const HOLD_TIME = 0.26; // seconds
const portalHold = { id: null, t0: 0, fired: false };
function closeMyPortal(index) {
  if (game.phase !== 'fight' || !myPortals.list[index].active) return;
  if (player.inPortal && player.inPortal.pair === myPortals) ejectPlayer();
  myPortals.close(index);
  if (game.online) net.send({ t: 'pclose', i: index });
  sfx.portalFail();
  toast(`Portal ${index + 1} closed`, 0.8);
}
function portalPress(id) {
  portalHold.id = id; portalHold.t0 = game.time; portalHold.fired = false;
}
function portalRelease(id) {
  if (portalHold.id !== id) return;
  if (!portalHold.fired) placePortal(0, false);
  portalHold.id = null;
  if (isTouch) $('b-portal').classList.remove('hold');
}
function updatePortalHold() {
  if (portalHold.id === null || portalHold.fired) return;
  if (game.time - portalHold.t0 < HOLD_TIME) return;
  portalHold.fired = true;
  placePortal(1, false);
  if (isTouch) $('b-portal').classList.add('hold');
}

// ---------- Tutorial ----------
// A short guided practice, shown the first time: the bot stands still as a
// target and each step is ticked off as soon as it is done.
const TUT = [
  { key: 'Move around', pc: '{forward} {left} {back} {right} to move, the mouse to look', touch: 'Drag the left side to move, the right side to look', done: () => tut.moved > 6 },
  { key: 'Use the jetpack', pc: 'Jump with {jump}, then keep it held', touch: 'Tap Jump, then keep it held', done: () => tut.jet },
  { key: 'Open portal 1', pc: 'Aim at a wall and press {portal1} (or tap the right mouse button)', touch: 'Aim at a wall and tap Portal', done: () => myPortals.list[0].active },
  { key: 'Open portal 2', pc: 'Aim at another wall and press {portal2} (or hold the right mouse button)', touch: 'Aim at another wall and hold Portal', done: () => myPortals.list[1].active },
  { key: 'Go through', pc: 'Walk into either portal', touch: 'Walk into either portal', done: () => stats.trips > 0 },
  { key: 'Grab a weapon', pc: 'Go to the glowing pad ahead and press {grab}', touch: 'Go to the glowing pad ahead and tap Grab', done: () => game.owned.some((o, i) => i > 0 && o) },
  { key: 'Hit the bot', pc: 'It will not fight back. Shoot it three times', touch: 'It will not fight back. Hold Fire and hit it three times', done: () => tut.hits >= 3 },
];
const tut = { step: 0, moved: 0, jet: false, hits: 0, hp: 100 };
function showTutStep() {
  const st = TUT[tut.step];
  $('tut-count').textContent = `${tut.step + 1} / ${TUT.length}`;
  $('tut-key').textContent = st.key;
  $('tut-text').textContent = isTouch ? st.touch : st.pc.replace(/\{(\w+)\}/g, (_, id) => keyName(save.binds[id]));
}
function beginTutorial() {
  Object.assign(tut, { step: 0, moved: 0, jet: false, hits: 0, hp: 100 });
  game.phase = 'fight'; game.phaseT = 0;
  // In front of a rifle pad, with the bot standing beyond it.
  const pad = pads.find((p) => p.kind === 'rifle');
  player.pos.set(pad.x, HY + 0.01, pad.z + 12);
  bot.pos.set(pad.x, HY + 0.01, pad.z - 12);
  player.yaw = 0;
  announce('Practice', 'Follow the steps', 1.6);
  showTutStep();
}
function skipTutorial() {
  save.tutorial = true;
  persist();
  refreshProfile();
  startMatch();
}
function updateTutorial(dt) {
  tut.moved += Math.hypot(player.vel.x, player.vel.z) * dt;
  if (player.jet.fuel < 0.75) tut.jet = true;
  if (bot.hp < tut.hp) tut.hits++;
  bot.hp = 100; tut.hp = 100;
  player.hp = 100;
  if (!TUT[tut.step].done()) return;
  sfx.pickup();
  tut.step++;
  if (tut.step < TUT.length) { showTutStep(); return; }
  announce('Nice.', 'Now for real', 1.4);
  skipTutorial();
}

// Aim assist for touch screens: when the bot is close to the crosshair the
// camera turns a little slower and leans gently towards it.
function aimAssist(dt) {
  game.assistSlow = 1;
  if (!isTouch || !save.assist || game.phase !== 'fight') return;
  // The rival closest to the crosshair, if it is inside the cone and in view.
  const CONE = 0.17;
  let best = null, bo = CONE, bYaw = 0, bPitch = 0;
  for (const f of rivals) {
    if (!f.alive) continue;
    const dx = f.pos.x - player.pos.x, dy = f.pos.y - 0.1 - (player.pos.y + EYE), dz = f.pos.z - player.pos.z;
    let dyaw = Math.atan2(-dx, -dz) - player.yaw;
    dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
    const dpitch = Math.atan2(dy, Math.hypot(dx, dz)) - player.pitch;
    const off = Math.hypot(dyaw * Math.cos(player.pitch), dpitch);
    if (off < bo) { bo = off; best = f; bYaw = dyaw; bPitch = dpitch; }
  }
  if (!best) return;
  const eye = _t1.set(player.pos.x, player.pos.y + EYE, player.pos.z);
  const to = best.pos.clone().sub(eye), d = to.length();
  if (rayBoxes(eye, to.normalize(), d, true)) return;
  const s = 1 - bo / CONE;
  game.assistSlow = 1 - 0.5 * s;
  if (!game.firing && !stick.active) return;
  const pull = Math.min(1, dt * (game.firing ? 5 : 2.5) * s);
  player.yaw += bYaw * pull;
  player.pitch += bPitch * pull;
}

// ---------- Player physics ----------
const _l = new THREE.Vector3();
const _q = new THREE.Quaternion(), _qr = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
// Keeps the body inside the opening of portal P. `strict` also limits the
// far end of the long side (used right after coming out of a portal).
function keepInFrame(P, l, strict) {
  const { ey } = fit(P);
  const cx = clampN(l.x, -(PW / 2 - HX), PW / 2 - HX);
  let cy = l.y;
  if (P.horizontal || strict) cy = clampN(l.y, -(PH / 2 - ey), PH / 2 - ey);
  else cy = Math.min(l.y, PH / 2 - HY + 0.1);
  if (cx === l.x && cy === l.y) return;
  if (!P.horizontal && cy < l.y && player.vel.y > 0) player.vel.y = 0;
  l.x = cx; l.y = cy;
  player.pos.copy(l).applyMatrix4(P.obj.matrixWorld);
}
function teleportPlayer(P) {
  const D = P.other, v = player.vel;
  player.pos.applyMatrix4(P.toOther);
  v.applyMatrix4(P.rotOther);
  // Carry the whole view through, then let the leftover roll settle back.
  _q.setFromEuler(_e.set(player.pitch, player.yaw, player.roll, 'YXZ'));
  _q.premultiply(_qr.setFromRotationMatrix(P.rotOther));
  _e.setFromQuaternion(_q, 'YXZ');
  player.yaw = _e.y; player.pitch = clampN(_e.x, -1.5, 1.5); player.roll = _e.z;
  player.inPortal = D;
  keepInFrame(D, D.local(player.pos, _l), true);
  // Speed is carried through exactly, turned to face out of the exit portal.
  // Leaving a floor portal: at least enough upward speed to clear the opening.
  if (D.horizontal && D.normal.y > 0 && v.y < 9) v.y = 9;
  // Leaving a wall portal slowly: a small push so you never hang in the frame.
  if (!D.horizontal) { const out = v.dot(D.normal); if (out < 4) v.addScaledVector(D.normal, 4 - out); }
  if (v.length() > 16) { sfx.dash(); buzz(18); toast('wheee!', 0.8); }
  player.onGround = false;
  stats.trips++;
  sfx.teleport();
}

function updatePlayer(dt) {
  const frozen = game.phase === 'countdown' || player.hp <= 0;
  let f = frozen ? 0 : (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) - stick.y;
  let s = frozen ? 0 : (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) + stick.x;
  if (env.invert) { f = -f; s = -s; }
  const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
  let wx = -sin * f + cos * s, wz = -cos * f - sin * s;
  const wl = Math.hypot(wx, wz);
  if (wl > 1) { wx /= wl; wz /= wl; }
  // Running with the gun put away is a little faster.
  const speed = (keys.ShiftLeft || keys.ShiftRight ? 10.5 : (stick.active ? 9 : 7)) * (player.fx.haste > 0 ? 1.35 : 1) * (game.fists ? 1.12 : 1);
  const v = player.vel;
  const wasGround = player.onGround, fall = v.y;
  player.airT = player.onGround ? 0 : player.airT + dt;
  player.fx.quad = Math.max(0, player.fx.quad - dt); player.fx.haste = Math.max(0, player.fx.haste - dt); player.fx.guard = Math.max(0, player.fx.guard - dt);
  // Health comes back by itself after a few seconds without being hit.
  player.regenWait -= dt;
  if (game.phase === 'fight' && player.regenWait <= 0 && player.hp > 0 && player.hp < 100 && !env.noRegen) player.hp = Math.min(100, player.hp + 9 * dt);
  if (player.onGround) {
    player.dashT -= dt;
    const hs = Math.hypot(v.x, v.z);
    if (hs > speed * 1.15 && player.dashT <= 0 && !env.ice) {
      // Landing faster than you can run: you slide, losing the extra speed
      // little by little instead of stopping dead, and can still steer a bit.
      // Jump again right away and almost nothing is lost.
      const drag = Math.exp(-1.5 * dt), steer = 9 * dt;
      v.x = v.x * drag + wx * steer; v.z = v.z * drag + wz * steer;
      const hs2 = Math.hypot(v.x, v.z), cap = Math.max(speed, hs * drag);
      if (hs2 > cap) { v.x *= cap / hs2; v.z *= cap / hs2; }
    } else {
      const k = player.dashT > 0 ? 0 : 1 - Math.exp(-(env.ice ? 1.3 : 12) * dt);
      v.x += (wx * speed - v.x) * k; v.z += (wz * speed - v.z) * k;
    }
    if (keys.Space && !frozen) { v.y = 8.2; player.onGround = false; sfx.jump(); }
  } else if (wl > 0) {
    // In the air you can only add speed in the direction you push, up to
    // running speed in that direction. It never takes away the momentum you
    // already have, so a fling out of a portal carries you all the way.
    const along = v.x * wx + v.z * wz;
    const add = Math.min(15 * dt, speed - along);
    if (add > 0) { v.x += wx * add; v.z += wz * add; }
  }
  // Jetpack: keep the jump button held once in the air. Fuel comes back by itself.
  if (jetpack(player.jet, keys.Space && !frozen && player.airT > 0.16, dt)) {
    v.y = Math.min(v.y + 34 * dt, 5.5);
    player.jetSnd -= dt;
    if (player.jetSnd <= 0) { player.jetSnd = 0.08; sfx.jet(); }
    burst(_t1.set(player.pos.x, player.pos.y - 0.7, player.pos.z), 0xffc23b, 1, 2);
  }
  v.y = Math.max(-58, v.y - env.gravity * dt);
  if (player.pos.y > 34 && v.y > 0) v.y = 0; // the sky has a lid

  // Is the player inside the opening of a linked portal?
  if (player.inPortal && (!player.inPortal.active || !player.inPortal.pair.linked)) ejectPlayer();
  if (!player.inPortal) {
    for (const P of LINKED) {
      const l = P.local(player.pos, _l);
      const { hn, ey } = fit(P);
      const longOk = P.horizontal
        ? Math.abs(l.y) <= PH / 2 - ey + 0.05
        : l.y - HY >= -PH / 2 - 0.4 && l.y + HY <= PH / 2 + 0.15;
      // Look one step ahead: at fling speeds a body can cross the whole entry
      // zone in a single frame and would hit the surface instead of going in.
      const ahead = Math.max(0, -v.dot(P.normal)) * dt;
      if (l.z < hn + 0.15 + ahead && l.z > -0.2 && Math.abs(l.x) <= PW / 2 - HX + 0.05 && longOk) {
        player.inPortal = P;
        break;
      }
    }
  }
  const exempt = player.inPortal ? player.inPortal.box : null;
  player.onGround = false;
  depenetrate(player, exempt);
  moveAxis(player, 'x', v.x * dt, exempt);
  moveAxis(player, 'z', v.z * dt, exempt);
  moveAxis(player, 'y', v.y * dt, exempt);
  // A fling can carry you above the outer walls; you still cannot leave the arena.
  // (Below the top of the walls the walls themselves do this, portals included.)
  if (player.pos.y - HY > 15.5 && !player.inPortal) {
    const lim = ARENA - HX;
    if (Math.abs(player.pos.x) > lim) { player.pos.x = Math.sign(player.pos.x) * lim; v.x = 0; }
    if (Math.abs(player.pos.z) > lim) { player.pos.z = Math.sign(player.pos.z) * lim; v.z = 0; }
  }

  if (player.inPortal) {
    const P = player.inPortal;
    const l = P.local(player.pos, _l);
    const { hn, ey } = fit(P);
    // On floors and ceilings the body is only boxed in once it is well into
    // the opening, so it can step off the edge on the way out.
    const deep = P.horizontal ? hn - 0.45 : hn;
    const outside = Math.abs(l.x) > PW / 2 - HX + 0.1 || Math.abs(l.y) > PH / 2 - ey + 0.1;
    if (l.z > hn + 0.2 || (P.horizontal && l.z >= deep && outside)) {
      player.inPortal = null;
    } else {
      if (l.z < deep) keepInFrame(P, l, false);
      if (l.z < 0.08 && v.dot(P.normal) < -0.01) teleportPlayer(P);
    }
  }
  player.roll *= Math.exp(-7 * dt);
  // Footsteps and landing.
  if (player.onGround) {
    if (!wasGround && fall < -7) { sfx.land(); game.shake = Math.max(game.shake, Math.min(0.4, -fall / 50)); }
    player.stride += Math.hypot(v.x, v.z) * dt;
    if (player.stride > 2.15) { player.stride = 0; sfx.step(); }
  }
  if (player.pos.y < -20) { player.pos.set(arena.spawn.player[0], HY + 0.01, arena.spawn.player[1]); v.set(0, 0, 0); player.inPortal = null; }
}

function syncCamera() {
  camera.position.set(player.pos.x, player.pos.y + EYE, player.pos.z);
  // Camera shake from blasts, hits and hard landings.
  game.shake = Math.max(0, game.shake - game.shake * 6 * 0.016 - 0.004);
  const sh = game.shake * 0.045, jit = () => (Math.random() - 0.5) * 2 * sh;
  camera.rotation.set(player.pitch + jit(), player.yaw + jit(), player.roll + jit() * 0.6);
  // The view widens with speed, so a fling feels as fast as it is.
  const spd = player.vel.length();
  const fov = save.fov + clampN((spd - 13) * 0.6, 0, 18);
  if (Math.abs(fov - camera.fov) > 0.05) { camera.fov += (fov - camera.fov) * 0.12; camera.updateProjectionMatrix(); }
  avatar.position.set(player.pos.x, player.pos.y + (BODY_Y - HY), player.pos.z);
  avatar.rotation.y = player.yaw;
  animateFighter(avatar, game.time, player.stride * 2.9, player.onGround ? Math.min(1, Math.hypot(player.vel.x, player.vel.z) / 5) : 0);
}

// ---------- Main loop ----------
const clock = new THREE.Clock();
function frame() {
  requestAnimationFrame(frame);
  const raw = clock.getDelta();
  adaptResolution(raw);
  step(Math.min(raw, 0.05));
}
function step(dt) {
  game.time += dt;
  const playing = game.state === 'playing';
  if (playing) {
    game.fireCd -= dt; game.portalCd -= dt;
    game.kick = Math.max(0, game.kick - dt * 9);
    game.hurt = Math.max(0, game.hurt - dt * 1.8);
    updateFlow(dt);
  }
  rec.on = playing && game.phase === 'fight';
  lobbyLight.intensity = 0;
  if (playing && game.phase === 'replay') {
    updateReplay(dt);
  } else if (playing) {
    // Online duels leave out random events and arena shifts for now.
    if (!game.online) { updateEvents(dt); updateShift(dt); }
    updateReload(dt);
    player.punchCd -= dt;
    game.abilityCd -= dt;
    env.cloak = Math.max(0, env.cloak - dt);
    updatePortalHold();
    aimAssist(dt);
    updatePlayer(dt);
    syncCamera();
    if (game.firing && game.phase !== 'countdown' && player.hp > 0) fire();
    poseGun(dt);
    if (game.online) {
      updateFfa(dt);
      for (const f of rivals) {
        if (f.remote) f.puppet(dt, f.net);
        else if (f.alive) { actingBot = f; f.update(dt); actingBot = null; }
      }
      netTick(dt);
    } else if (game.mode === 'ffa') { updateFfa(dt); for (const f of rivals) if (f.alive) f.update(dt); }
    else bot.update(dt);
    updateGrenades(dt);
    updatePads(dt);
    updateDrops(dt);
    updateCasings(dt);
    if (game.tutorial) updateTutorial(dt);
    if (game.phase === 'fight') {
      recordFrame();
      // Low health: heartbeat and a more urgent music layer.
      const low = player.hp <= 30;
      music.set(low ? 'tense' : 'fight');
      game.beat -= dt;
      if (low && game.beat <= 0) { game.beat = 0.85; sfx.heartbeat(); }
    } else music.set('calm');
  } else if (game.state !== 'paused') {
    updateEvents(dt);
    updateLobby(dt);
  }
  if (playing) {
    if (game.annT > 0) {
      game.annT -= dt;
      if (game.annT <= 0) $('announce').classList.remove('show');
    }
    if (toastT > 0) {
      toastT -= dt;
      if (toastT <= 0) $('toast').classList.remove('show');
    }
    updateHud();
  }
  if (game.state !== 'paused') {
    muzzle.intensity = Math.max(0, muzzle.intensity - dt * 500);
    updateParticles(dt);
    updateTracers(dt);
  }
  if (window.__noRender) return; // automated tests can simulate without drawing
  const inGame = playing || game.state === 'paused';
  const inReplay = inGame && game.phase === 'replay';
  // The player's own body shows in portal views, in the lobby, and in the
  // main view of the replay.
  const bodyHere = !inGame || (inReplay && !(replay.done && replay.data && replay.data.victim === 'player'));
  if (inReplay) bot.mesh.visible = !(replay.done && replay.data && replay.data.victim === 'bot');
  updateWorld(game.time, dt);
  // The ears follow the camera, so sounds pan with where you look.
  setListener(camera.position.x, camera.position.y, camera.position.z, playing && game.phase !== 'replay' ? player.yaw : camera.rotation.y);
  renderer.shadowMap.needsUpdate = true;
  portalRenderer.update(game.time);
  // The portals' eyes follow you (and are left out of the views through portals).
  for (const P of ALL_PORTALS) { P.watch(camera.position, game.time); P.eyes.visible = false; }
  portalRenderer.render(renderer, scene, camera,
    () => { avatar.visible = inReplay ? bodyHere : true; gun.visible = false; },
    () => {});
  for (const P of ALL_PORTALS) P.eyes.visible = true;
  avatar.visible = bodyHere;
  gun.visible = inGame && !inReplay;
  // The hand-drawn pass, unless it is switched off in the settings.
  if (save.sketch && !CLASSIC) sketch.render(scene, camera, game.time);
  else renderer.render(scene, camera);
}

// Hooks for automated tests.

// ---------- Online ----------
// Up to eight fighters in one room, everyone against everyone. A small server
// (server/server.js) only gathers the players and passes messages along; the
// game runs in the browsers:
//  - Every player runs their own fighter and reports where it is about 20
//    times a second. The others see it as a puppet.
//  - Empty seats are filled with bots. The host (who created the room) runs
//    them and reports them the same way.
//  - Whoever fires decides that a shot hit and tells the victim's owner (the
//    victim's own game, or the host for a bot). The owner applies the damage
//    and announces a knock-out, which is what everyone counts for the score.
//  - Portals, grenades and pads are replayed from the same inputs everywhere.
// Random events, arena shifts and the kill replay are left out online.
const SERVER = ['localhost', '127.0.0.1'].includes(location.hostname) ? 'ws://localhost:8787' : 'wss://puffgate.onrender.com';
const room = { ids: [], hellos: {}, sendT: 0 };
const botShots = []; // tracers of the host's bots, waiting to be sent
let actingBot = null;
const r2 = (v) => [Math.round(v.x * 100) / 100, Math.round(v.y * 100) / 100, Math.round(v.z * 100) / 100];
const r3 = (v) => [Math.round(v.x * 1e4) / 1e4, Math.round(v.y * 1e4) / 1e4, Math.round(v.z * 1e4) / 1e4];
// Anything from the network is checked before it is used.
const vec = (a, max = 500) => (Array.isArray(a) && a.length >= 3 && a.slice(0, 3).every((n) => Number.isFinite(n) && Math.abs(n) <= max)
  ? new THREE.Vector3(a[0], a[1], a[2]) : null);
const isColor = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
const cleanName = (n) => String(n || 'Player').replace(/[<>&"]/g, '').slice(0, 12) || 'Player';
const foeById = (id) => rivals.find((f) => f.nid === id) || null;
const pairOf = (f) => (f === bot ? botPortals : (f.netPair || (f.netPair = new PortalPair(scene, BOT_COLORS))));
function onlineStatus(text, bad = false) {
  const el = $('on-status');
  el.textContent = text;
  el.classList.toggle('bad', bad);
}
function roomStatus() {
  const n = room.ids.length, seats = Math.max(Math.min(8, save.fighters), n); // a room holds eight
  const who = `${n} ${n === 1 ? 'player' : 'players'}${seats > n ? ` + ${seats - n} ${seats - n === 1 ? 'bot' : 'bots'}` : ''}`;
  onlineStatus(net.host ? `Room ${net.code} · ${who} · share the code, then press Play` : `Room ${net.code} · ${n} ${n === 1 ? 'player' : 'players'} · waiting for the host to start`);
  refreshProfile();
}
function onlineConnect(action) {
  if (action !== 'create' && !/^[A-Z]{4}$/.test(action)) { onlineStatus('Type the four letter room code', true); return; }
  game.online = false;
  onlineStatus('Connecting… a sleeping server can take up to a minute');
  let opened = false;
  net.open(SERVER, {
    open() { opened = true; net.send(action === 'create' ? { t: 'create' } : { t: 'join', code: action }); },
    message: onNet,
    close() { leaveOnline(opened ? 'Connection lost' : 'Could not reach the server', true); },
  });
}
function leaveOnline(why, bad = false) {
  const inMatch = game.online && (game.state === 'playing' || game.state === 'paused' || game.state === 'over');
  net.close();
  net.code = ''; net.id = -1; net.host = false;
  room.ids = [];
  game.online = false;
  onlineStatus(why, bad);
  refreshProfile();
  if (inMatch && game.state !== 'menu') {
    if (document.pointerLockElement) document.exitPointerLock();
    toMenu();
  }
}
// The host starts the match: who sits where, and which seats are bots.
function hostBegin() {
  if (!net.host || !net.connected) return;
  const seats = [];
  for (const id of room.ids) {
    const h = id === net.id ? { name: save.name, suit: save.suit, glow: save.glow } : (room.hellos[id] || {});
    seats.push({ id, bot: false, name: cleanName(h.name), suit: isColor(h.suit) ? h.suit : '#3a6bd8', glow: isColor(h.glow) ? h.glow : '#7de3ff' });
  }
  let next = 0;
  while (seats.length < Math.min(8, save.fighters)) {
    while (seats.some((s) => s.id === 100 + next)) next++;
    const look = FOE_LOOKS[next % FOE_LOOKS.length];
    seats.push({ id: 100 + next, bot: true, name: look.name, suit: look.fur, glow: look.accent });
  }
  if (seats.length < 2) { const look = FOE_LOOKS[0]; seats.push({ id: 100, bot: true, name: look.name, suit: look.fur, glow: look.accent }); }
  const msg = { t: 'begin', seats, arena: Math.floor(Math.random() * ARENA_COUNT), goal: save.target * 3 };
  net.send(msg);
  beginOnline(msg);
}
function beginOnline(m) {
  if (!Array.isArray(m.seats) || m.seats.length < 2 || m.seats.length > 8) return;
  const seats = [];
  for (const s of m.seats) {
    if (!s || !Number.isInteger(s.id)) return;
    seats.push({ id: s.id, bot: !!s.bot, name: cleanName(s.name), suit: isColor(s.suit) ? s.suit : '#3a6bd8', glow: isColor(s.glow) ? s.glow : '#7de3ff' });
  }
  if (!seats.some((s) => s.id === net.id)) return;
  game.seats = seats;
  game.netArena = clampN(Math.floor(Number(m.arena)) || 0, 0, ARENA_COUNT - 1);
  game.netGoal = clampN(Math.floor(Number(m.goal)) || 15, 3, 60);
  game.online = true;
  onlineStatus(`Room ${net.code} · match in progress`);
  startMatch();
}
// Where seat k of n starts: a ring of spots, nudged if something stands there.
function seatSpawn(k, n) {
  for (let tries = 0; tries < 12; tries++) {
    const a = (k + tries / 12) / n * 6.283, r = ARENA * 0.78;
    const x = Math.sin(a) * r, z = Math.cos(a) * r;
    if (bot.h[bot.cellOf(x, z)] <= 0.5) return [x, z];
  }
  return [0, ARENA * 0.6];
}
// A hit of ours on rival f goes to whoever runs f.
function sendHit(f, n, w, via) {
  if (!f.remote) { // one of the host's own bots
    if (f.alive && f.damage(n)) sendDead(f.nid, net.id, w);
    return;
  }
  net.send({ t: 'hit', to: f.isBot ? 0 : f.nid, v: f.nid, n: Math.round(n * 10) / 10, w, via: !!via });
}
function sendPush(f, p) {
  if (!f.remote) return; // local bots were pushed directly
  net.send({ t: 'push', to: f.isBot ? 0 : f.nid, v: f.nid, p });
}
// A knock-out, announced by whoever runs the victim and counted by everyone.
function sendDead(v, by, w) {
  net.send({ t: 'dead', v, by, w });
  applyDead(v, by, w);
}
function applyDead(vid, byid, w) {
  const nameOf = (id) => (id === net.id ? `<b class="you">${esc(save.name)}</b>` : `<b class="bot">${esc((foeById(id) || { name: '?' }).name)}</b>`);
  const victim = foeById(vid), killer = foeById(byid);
  if (victim) {
    if (victim.alive) { burst(victim.pos, 0xff5a4a, 60); sfxAt('kill', victim.pos); }
    victim.alive = false; victim.hp = 0; victim.mesh.visible = false; victim.deadT = 3;
  }
  if (byid === net.id && vid !== net.id) {
    if (victim) pow(victim.pos, 'POP!', 1.3);
    game.you++;
    const cr = save.career;
    cr.kills[w] = (cr.kills[w] || 0) + 1;
    sfx.roundWon(); buzz([40, 40, 90]); hitMarker(true);
  } else if (killer && vid !== byid) killer.kills++;
  feed(`${byid >= 0 && byid !== vid ? `${nameOf(byid)} ` : ''}<i>${esc(w)}</i> ${nameOf(vid)}`, byid === net.id || vid === net.id ? 'kill' : '');
  checkGoal();
}
// Our own state, and the host's bots, about 20 times a second.
function netTick(dt) {
  room.sendT -= dt;
  if (room.sendT > 0) return;
  room.sendT = 0.05;
  net.send({
    t: 's', p: r2(player.pos), yw: Math.round(player.yaw * 1000) / 1000, g: player.onGround ? 1 : 0,
    w: game.fists ? -1 : game.weapon, hp: Math.max(0, Math.round(player.hp)), cl: env.cloak > 0 ? 1 : 0,
  });
  if (!net.host) return;
  const b = [];
  for (const f of rivals) {
    if (f.remote) continue;
    b.push([f.nid, ...r2(f.pos), Math.round(f.yaw * 100) / 100, f.onGround ? 1 : 0, f.inv.weapon, f.alive ? Math.max(1, Math.round(f.hp)) : 0]);
  }
  if (b.length) net.send({ t: 'bs', b });
  if (botShots.length) { net.send({ t: 'bf', s: botShots.splice(0, 30) }); botShots.length = 0; }
}
function puppetState(f, p, yaw, ground, weapon, hp, cloak) {
  f.net.pos.copy(p);
  if (Number.isFinite(yaw)) f.net.yaw = yaw;
  f.net.ground = !!ground; f.net.cloak = !!cloak;
  f.net.weapon = Number.isInteger(weapon) ? weapon : 0;
  if (Number.isFinite(hp)) {
    const up = hp > 0;
    if (up && !f.alive) { f.pos.copy(p); burst(p, 0xffffff, 24, 4); } // back on its feet
    f.alive = up; f.hp = clampN(hp, 0, 100);
  }
}
function onNet(m) {
  const from = Number.isInteger(m.f) ? m.f : -1;
  // --- the room ---
  if (m.t === 'room' || m.t === 'joined') {
    net.host = m.t === 'room'; net.code = String(m.code); net.id = m.id;
    room.ids = Array.isArray(m.ids) ? m.ids : [m.id];
    room.hellos = {};
    net.send({ t: 'hello', name: save.name, suit: save.suit, glow: save.glow });
    roomStatus();
    return;
  }
  if (m.t === 'peer' || m.t === 'left') {
    room.ids = Array.isArray(m.ids) ? m.ids : room.ids;
    if (m.t === 'peer') net.send({ t: 'hello', name: save.name, suit: save.suit, glow: save.glow }); // so the newcomer knows us
    else {
      delete room.hellos[m.id];
      const f = game.online ? foeById(m.id) : null;
      if (f) {
        f.alive = false; f.mesh.visible = false; f.gone = true;
        pairOf(f).clear();
        feed(`<b class="bot">${esc(f.name)}</b> left`);
      }
    }
    if (!game.online) roomStatus();
    return;
  }
  if (m.t === 'error') { onlineStatus(String(m.msg || 'Something went wrong').slice(0, 80), true); net.close(); return; }
  if (m.t === 'closed') { leaveOnline('The host closed the room', true); return; }
  if (m.t === 'hello') { room.hellos[from] = { name: m.name, suit: m.suit, glow: m.glow }; return; }
  if (m.t === 'begin') { if (from === 0) beginOnline(m); return; }
  if (!game.online) return;
  const fighting = game.state !== 'menu' && game.state !== 'over' && game.phase === 'fight';
  const sender = foeById(from);
  // --- the match ---
  if (m.t === 's') {
    const p = vec(m.p);
    if (p && sender && !sender.gone) puppetState(sender, p, m.yw, m.g, m.w, m.hp, m.cl);
  } else if (m.t === 'bs') {
    if (from !== 0 || !Array.isArray(m.b)) return;
    for (const b of m.b.slice(0, 8)) {
      const f = Array.isArray(b) ? foeById(b[0]) : null, p = f ? vec(b.slice(1, 4)) : null;
      if (f && p && f.remote) puppetState(f, p, b[4], b[5], b[6], b[7], 0);
    }
  } else if (m.t === 'bf') {
    if (from !== 0 || !Array.isArray(m.s)) return;
    const heard = new Set();
    for (const seg of m.s.slice(0, 30)) {
      const a = Array.isArray(seg) ? vec(seg.slice(1, 4)) : null, b = a ? vec(seg.slice(4, 7)) : null;
      if (!a || !b) continue;
      addTracer(a, b, 0xff6a5a, 0.14);
      if (!heard.has(seg[0])) { heard.add(seg[0]); sfxAt('botShot', a); const f = foeById(seg[0]); if (f) f.shotT = performance.now(); }
    }
  } else if (m.t === 'hit') {
    if (!fighting || !Number.isFinite(m.n) || m.n <= 0) return;
    const n = Math.min(m.n, 250), w = String(m.w || 'Sidearm').slice(0, 24);
    const attacker = foeById(Number.isInteger(m.a) ? m.a : from);
    if (m.v === net.id) hurtPlayer(n, attacker ? attacker.pos : player.pos, w, attacker);
    else {
      const b = foeById(m.v);
      if (b && !b.remote && b.alive && b.damage(n)) sendDead(b.nid, Number.isInteger(m.a) ? m.a : from, w);
    }
  } else if (m.t === 'dead') {
    // Only whoever runs the victim may announce it.
    const v = foeById(m.v);
    if (!Number.isInteger(m.v) || !Number.isInteger(m.by) || !(m.v === from || (from === 0 && v && v.isBot))) return;
    applyDead(m.v, m.by, String(m.w || 'Sidearm').slice(0, 24));
  } else if (m.t === 'f') {
    // Someone fired: sound and tracers only.
    if (!sender) return;
    if (m.w === -1) { sfxAt('swing', sender.pos); return; }
    const w = WEAPONS[m.w];
    if (!w || !Array.isArray(m.s)) return;
    sfxAt(w.snd, sender.pos);
    sender.shotT = performance.now();
    for (const seg of m.s.slice(0, 20)) {
      const a = vec(seg), b = vec(Array.isArray(seg) ? seg.slice(3) : null);
      if (!a || !b) continue;
      if (w.flame) for (let k = 0; k < 3; k++) burst(a.clone().lerp(b, 0.15 + Math.random() * 0.85), k ? 0xff7a2a : 0xffd24b, 2, 2.5);
      else addTracer(a, b, w.color, w.rail ? 0.55 : 0.14);
    }
  } else if (m.t === 'nade') {
    const o = vec(m.o), d = vec(m.d, 1.01);
    if (!o || !d || d.lengthSq() < 0.5 || !fighting) return;
    launchGrenade(o, d.normalize(), 'ghost');
    sfxAt('launch', o);
  } else if (m.t === 'push') {
    const v = vec(m.p, 40);
    if (!v || !fighting) return;
    const who = m.v === net.id ? player : foeById(m.v);
    if (!who || (who !== player && who.remote)) return;
    who.vel.x += v.x; who.vel.z += v.z;
    if (v.y > 0) { who.vel.y = Math.max(who.vel.y, v.y); who.onGround = false; }
  } else if (m.t === 'fx') {
    const p = vec(m.p);
    if (!p || m.k !== 'shock') return;
    for (let k = 0; k < 28; k++) {
      const a = k / 28 * 6.283;
      burst(_t1.set(p.x + Math.cos(a) * 1.5, p.y - 0.3, p.z + Math.sin(a) * 1.5), 0xff9a3d, 3, 9);
    }
    sfxAt('shockwave', p);
  } else if (m.t === 'portal') {
    const o = vec(m.o), d = vec(m.d, 1.01);
    if (!sender || !o || !d || (m.i !== 0 && m.i !== 1) || d.lengthSq() < 0.5 || game.phase !== 'fight') return;
    const pair = pairOf(sender);
    if (player.inPortal && player.inPortal.pair === pair) ejectPlayer();
    const res = pair.tryPlace(m.i, o, d.normalize());
    if (res.ok) { sfxAt('portal', res.point, m.i); burst(res.point, BOT_COLORS[m.i], 22, 4); }
  } else if (m.t === 'pclose') {
    if (!sender) return;
    const pair = pairOf(sender);
    if (player.inPortal && player.inPortal.pair === pair) ejectPlayer();
    if (m.i === 0 || m.i === 1) pair.close(m.i); else pair.clear();
  } else if (m.t === 'pad') {
    const p = pads[m.i];
    if (p && Number.isFinite(m.wait)) { p.wait = clampN(m.wait, 0, 60); p.power = null; }
  } else if (m.t === 'padc') {
    const p = pads[m.i];
    if (p && from === 0 && typeof m.k === 'string') fillPad(p, m.k);
  }
}
$('on-create').addEventListener('click', () => { setOption('mode', 'online'); onlineConnect('create'); });
$('on-join').addEventListener('click', () => { setOption('mode', 'online'); onlineConnect($('on-code').value.trim().toUpperCase()); });
$('on-code').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4); });

window.__game = {
  renderer, get rivals() { return rivals; }, foes, get isTouch() { return isTouch; }, setInputMode, stick, game, save, env, ev, rl, EVENTS, WEAPONS, replay, player, bot, myPortals, botPortals, camera, grenades, arena, shiftS, strikes,
  get pads() { return pads; }, net, room, onNet, hostBegin, toggleFists, selectSlot, dropWeapon, grab, get drops() { return drops; }, loadArena, buildPads, useAbility, shockwave, portalPress, portalRelease, tut, ABILITIES,
  step, startMatch, placePortal, keys, fire, reload, setWeapon, applyEvent, stats: () => stats,
};

paintAvatar();
enterLobby();
frame();
