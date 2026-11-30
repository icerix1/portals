import * as THREE from 'three';
import { buildWorld, boxes, rayBoxes, pointInBoxes, SUPPLY_POINTS, WEAPON_POINTS } from './world.js';
import { PortalPair, PortalRenderer, LINKED, tracePortals, PW, PH, PLAYER_COLORS, BOT_COLORS } from './portals.js';
import { Bot, DIFFICULTY, makeFighter, rayFighter, BODY_Y } from './bot.js';
import { initAudio, sfx } from './audio.js';

const $ = (id) => document.getElementById(id);
const canvas = $('game');

// ---------- Render ----------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
const isTouch = window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
document.body.classList.toggle('touch', isTouch);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isTouch ? 1.25 : 1.5));
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(78, 1, 0.02, 250);
camera.rotation.order = 'YXZ';
scene.add(camera);
buildWorld(scene);
const myPortals = new PortalPair(scene, PLAYER_COLORS);
const botPortals = new PortalPair(scene, BOT_COLORS);
const portalRenderer = new PortalRenderer();
portalRenderer.maxViews = isTouch ? 2 : 4;

function resize() {
  renderer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  const s = renderer.getDrawingBufferSize(new THREE.Vector2());
  // Portal views render at lower resolution on phones.
  const k = isTouch ? 0.6 : 1;
  portalRenderer.resize(Math.round(s.x * k), Math.round(s.y * k), s.x, s.y);
}
window.addEventListener('resize', resize);
resize();

// ---------- Player ----------
const HX = 0.35, HY = 0.85, EYE = 0.7;
const HALF = { x: HX, y: HY, z: HX };
const player = {
  pos: new THREE.Vector3(), vel: new THREE.Vector3(),
  yaw: 0, pitch: 0, roll: 0, onGround: false, hp: 100, inPortal: null,
};

// Slots 2 and 3 are picked up in the arena and dropped once empty.
const WEAPONS = [
  { name: 'Pulse rifle', mag: 30, rate: 0.095, dmg: 9, pellets: 1, spread: 0.012, reload: 1.3, auto: true, color: 0x9fe8ff, snd: 'rifle', scale: [0.4, 0.4, 0.4] },
  { name: 'Shotgun', mag: 6, rate: 0.75, dmg: 8, pellets: 9, spread: 0.075, reload: 1.8, auto: false, color: 0xffc66b, snd: 'shotgun', scale: [0.6, 0.4, 0.36] },
  { name: 'Grenade launcher', mag: 4, rate: 0.8, dmg: 80, pellets: 1, spread: 0, reload: 0, auto: false, color: 0x9dff6b, snd: 'launch', scale: [0.75, 0.55, 0.34], pickup: true, grenade: true },
  { name: 'Railgun', mag: 3, rate: 1.3, dmg: 70, pellets: 1, spread: 0, reload: 0, auto: false, color: 0xff7de9, snd: 'rail', scale: [0.34, 0.4, 0.62], pickup: true, rail: true },
];
const freshAmmo = () => ({ ammo: [30, 6, 0, 0], reserve: [Infinity, 18, 0, 0], owned: [true, true, false, false] });
const game = {
  state: 'menu', // menu | playing | paused | over
  phase: 'countdown', // countdown | fight | roundEnd | replay
  phaseT: 0, round: 0, you: 0, bot: 0, time: 0, lastCount: 0,
  difficulty: 'normal', target: 5, events: true, // match options
  weapon: 0, ...freshAmmo(), fireCd: 0, reloading: 0,
  firing: false, triggerHeld: false, nextPortal: 0, portalCd: 0, kick: 0,
  hurt: 0, hurtFrom: null, annT: 0,
};
// Things the current event changes; the bot reads it too.
const env = { gravity: 22, invert: false, sight: 80, aimMul: 1 };

// Avatar: seen through portals and in the replay.
const avatar = makeFighter(0x3a6bd8, 0x7de3ff);
avatar.visible = false;
scene.add(avatar);

// First-person weapon.
const gun = new THREE.Group();
const gunMats = WEAPONS.map((w) => new THREE.MeshLambertMaterial({ color: 0x2a3142, emissive: w.color, emissiveIntensity: 0.12 }));
{
  const dark = new THREE.MeshLambertMaterial({ color: 0x11141c });
  const bodyMesh = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.12, 0.5), gunMats[0]);
  const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.3), dark);
  barrel.position.set(0, 0.02, -0.38);
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.16, 0.08), dark);
  grip.position.set(0, -0.12, 0.12);
  gun.add(bodyMesh, barrel, grip);
  gun.userData.body = bodyMesh;
  camera.add(gun);
}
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

// ---------- Pickups ----------
const PICK = {
  health: { geo: new THREE.BoxGeometry(0.5, 0.5, 0.5), mat: new THREE.MeshBasicMaterial({ color: 0x5dff8a }) },
  shells: { geo: new THREE.BoxGeometry(0.5, 0.5, 0.5), mat: new THREE.MeshBasicMaterial({ color: 0xffc66b }) },
  w2: { geo: new THREE.OctahedronGeometry(0.5), mat: new THREE.MeshBasicMaterial({ color: WEAPONS[2].color }) },
  w3: { geo: new THREE.OctahedronGeometry(0.5), mat: new THREE.MeshBasicMaterial({ color: WEAPONS[3].color }) },
};
// Fixed spots; each one respawns a while after it is taken.
const SUPPLIES = [
  ...SUPPLY_POINTS.map((p, i) => ({ p, wait: 18, kind: () => (i === 2 ? 'shells' : 'health') })),
  ...WEAPON_POINTS.map((p) => ({ p, wait: 22, kind: () => (Math.random() < 0.5 ? 'w2' : 'w3') })),
];
const pickups = [];
const supplyTimers = SUPPLIES.map(() => 0);
function clearPickups() {
  for (const p of pickups) scene.remove(p.mesh);
  pickups.length = 0;
  SUPPLIES.forEach((s, i) => { supplyTimers[i] = i < SUPPLY_POINTS.length ? 0 : 6; });
}
function updatePickups(dt) {
  for (let i = 0; i < SUPPLIES.length; i++) {
    if (pickups.some((p) => p.supply === i)) continue;
    supplyTimers[i] -= dt;
    if (supplyTimers[i] <= 0) {
      const type = SUPPLIES[i].kind();
      const mesh = new THREE.Mesh(PICK[type].geo, PICK[type].mat);
      mesh.position.fromArray(SUPPLIES[i].p);
      scene.add(mesh);
      pickups.push({ type, mesh, supply: i });
    }
  }
  for (let i = pickups.length - 1; i >= 0; i--) {
    const p = pickups[i];
    p.mesh.rotation.y += dt * 2; p.mesh.rotation.x += dt;
    if (p.mesh.position.distanceTo(player.pos) > 1.5) continue;
    if (p.type === 'health') {
      if (player.hp >= 100) continue;
      player.hp = Math.min(100, player.hp + 40);
      toast('+40 health');
    } else if (p.type === 'shells') {
      game.reserve[1] += 6;
      toast('+6 shells');
    } else {
      const w = Number(p.type[1]);
      game.owned[w] = true;
      game.ammo[w] = WEAPONS[w].mag;
      setWeapon(w);
      toast(WEAPONS[w].name);
    }
    sfx.pickup();
    supplyTimers[p.supply] = SUPPLIES[p.supply].wait;
    scene.remove(p.mesh);
    pickups.splice(i, 1);
  }
}

// ---------- Bot ----------
function hurtPlayer(n, from) {
  if (game.state !== 'playing' || game.phase !== 'fight') return;
  player.hp -= n;
  game.hurt = 1;
  game.hurtFrom = from.clone();
  sfx.hurt();
  if (player.hp <= 0) endRound(false, false);
}
const playerHit = (o, d, t) => rayFighter(o, d, t, player.pos);
const bot = new Bot({
  scene, player, pair: botPortals, env, burst,
  trace: (o, d) => tracePortals(o, d, 200, playerHit),
  tracer: (a, b, color) => addTracer(a, b, color, 0.14),
  canAct: () => game.state === 'playing' && game.phase === 'fight',
  beforePortals() { if (player.inPortal && player.inPortal.pair === botPortals) ejectPlayer(); },
  damagePlayer: hurtPlayer,
});
bot.mesh.visible = false;
const botHit = (o, d, t) => (bot.alive ? rayFighter(o, d, t, bot.pos) : null);

// ---------- HUD ----------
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
function pips(el, n) {
  const key = `${n}/${game.target}`;
  if (el.dataset.n === key) return;
  let html = '';
  for (let i = 0; i < game.target; i++) html += `<i class="${i < n ? 'on' : ''}"></i>`;
  el.innerHTML = html;
  el.dataset.n = key;
}
function updateHud() {
  const hp = Math.max(0, Math.ceil(player.hp));
  $('hp-fill').style.width = `${hp}%`;
  $('hp-num').textContent = hp;
  $('hp').classList.toggle('low', hp <= 30);
  const w = WEAPONS[game.weapon];
  $('weapon').textContent = w.name;
  const res = game.reserve[game.weapon];
  $('ammo').textContent = game.reloading > 0 ? '··' : game.ammo[game.weapon];
  $('reserve').textContent = game.reloading > 0 ? 'Reloading' : (w.pickup ? 'left' : `/ ${res === Infinity ? '∞' : res}`);
  for (let i = 0; i < WEAPONS.length; i++) {
    const el = $(`slot${i}`);
    el.classList.toggle('own', game.owned[i]);
    el.classList.toggle('on', game.weapon === i);
  }
  $('s-you').textContent = game.you;
  $('s-bot').textContent = game.bot;
  pips($('pips-you'), game.you);
  pips($('pips-bot'), game.bot);
  $('round').textContent = `Round ${game.round}`;
  $('bot-fill').style.width = `${Math.max(0, bot.hp)}%`;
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
  $('cross').style.setProperty('--gap', `${6 + w.spread * 90 + game.kick * 6}px`);
  // Event chip
  const chip = $('event');
  // The warning itself is the big announcement; the chip shows while it lasts.
  const e = ev.active;
  chip.classList.toggle('hidden', !e);
  if (e) {
    $('event-name').textContent = e.name;
    $('event-hint').textContent = e.hint;
    $('event-fill').style.width = `${Math.max(0, ev.t / e.dur) * 100}%`;
  }
}

// ---------- Random events ----------
const EVENTS = [
  { id: 'invert', name: 'Scrambled controls', hint: 'Movement is reversed', dur: 10 },
  { id: 'lowgrav', name: 'Low gravity', hint: 'Jump high, fall slow', dur: 13 },
  { id: 'fog', name: 'Fog bank', hint: 'Nobody can see far', dur: 13 },
  { id: 'storm', name: 'Portal storm', hint: 'Every portal keeps moving', dur: 11 },
];
const ev = { next: 0, warn: 0, active: null, pending: null, last: null, t: 0, tick: 0, fog: 0 };
const FOG_CLEAR = new THREE.Color(0x05070d), FOG_THICK = new THREE.Color(0x1b2533);
function applyEvent(e) {
  const id = e ? e.id : null;
  env.invert = id === 'invert';
  env.gravity = id === 'lowgrav' ? 6.5 : 22;
  env.sight = id === 'fog' ? 15 : 80;
  env.aimMul = id === 'invert' ? 1.9 : 1;
}
function resetEvents() {
  ev.active = ev.pending = null;
  ev.next = 9 + Math.random() * 6;
  applyEvent(null);
}
// Portal storm: every placed portal jumps to a random wall.
function shufflePortals() {
  if (player.inPortal) ejectPlayer();
  for (const pair of [myPortals, botPortals]) {
    for (let i = 0; i < 2; i++) {
      if (!pair.list[i].active) continue;
      for (let k = 0; k < 10; k++) {
        const origin = new THREE.Vector3(Math.random() * 44 - 22, 1.2 + Math.random() * 1.5, Math.random() * 44 - 22);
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
  scene.fog.near = 40 - 39 * ev.fog;
  scene.fog.far = 110 - 92 * ev.fog;
  scene.fog.color.copy(FOG_CLEAR).lerp(FOG_THICK, ev.fog);
  scene.background.copy(scene.fog.color);
  if (!game.events || game.state !== 'playing' || game.phase !== 'fight') return;
  if (ev.active) {
    ev.t -= dt;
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
      ev.t = ev.active.dur; ev.tick = 0.4;
      applyEvent(ev.active);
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

// ---------- Game flow ----------
function startRound() {
  game.round++;
  game.phase = 'countdown'; game.phaseT = 3; game.lastCount = 4;
  myPortals.clear(); botPortals.clear();
  clearGrenades();
  resetEvents();
  rec.frames.length = 0; rec.fx.length = 0;
  player.pos.set(0, HY + 0.01, 22);
  player.vel.set(0, 0, 0);
  player.yaw = 0; player.pitch = 0; player.roll = 0; player.hp = 100; player.inPortal = null;
  bot.diff = DIFFICULTY[game.difficulty];
  bot.reset(0, -22);
  Object.assign(game, {
    weapon: 0, ...freshAmmo(), fireCd: 0, reloading: 0,
    firing: false, nextPortal: 0, hurt: 0, hurtFrom: null,
  });
  setWeapon(0);
  announce(`Round ${game.round}`, `First to ${game.target}`, 1.2);
}
function startMatch() {
  initAudio();
  clearPickups();
  Object.assign(game, { you: 0, bot: 0, round: 0, state: 'playing' });
  for (const id of ['menu', 'over', 'pause', 'help']) $(id).classList.add('hidden');
  $('hud').classList.remove('hidden');
  startRound();
  lock();
}
function endRound(won, viaPortal) {
  if (game.phase !== 'fight') return;
  game.phase = 'roundEnd'; game.phaseT = 1.3;
  game.firing = false;
  // Keep the last seconds for the replay.
  rec.frames.push(snapshot());
  replay.data = { frames: rec.frames.slice(), fx: rec.fx.slice(), victim: won ? 'bot' : 'player', tEnd: game.time };
  resetEvents();
  if (won) {
    game.you++;
    announce('Round won', viaPortal ? 'Portal kill' : `${game.you} – ${game.bot}`, 1.3);
  } else {
    game.bot++;
    sfx.death();
    announce('Round lost', `${game.you} – ${game.bot}`, 1.3);
  }
}
function afterRound() {
  if (game.you >= game.target || game.bot >= game.target) endMatch();
  else startRound();
}
function endMatch() {
  const won = game.you > game.bot;
  game.state = 'over';
  if (won) sfx.win();
  $('over').classList.toggle('won', won);
  $('over-title').textContent = won ? 'Victory' : 'Defeat';
  $('final').textContent = `${game.you} – ${game.bot}`;
  $('final-sub').textContent = `${game.difficulty[0].toUpperCase()}${game.difficulty.slice(1)} bot · ${game.round} ${game.round === 1 ? 'round' : 'rounds'}`;
  $('over').classList.remove('hidden');
  $('hud').classList.add('hidden');
  bot.mesh.visible = false;
  clearGrenades();
  if (document.pointerLockElement) document.exitPointerLock();
}
function toMenu() {
  game.state = 'menu';
  bot.mesh.visible = false;
  myPortals.clear(); botPortals.clear();
  clearGrenades();
  resetEvents();
  replay.active = false;
  $('hud').classList.remove('replaying');
  for (const id of ['over', 'pause', 'hud', 'help']) $(id).classList.add('hidden');
  $('menu').classList.remove('hidden');
}
function updateFlow(dt) {
  game.phaseT -= dt;
  if (game.phase === 'countdown') {
    const n = Math.ceil(game.phaseT - 0.0001);
    if (game.phaseT <= 0) {
      game.phase = 'fight';
      announce('Fight', '', 0.9);
      sfx.go();
    } else if (n < game.lastCount && n <= 2) {
      game.lastCount = n;
      announce(String(n), '', 0.8);
      sfx.count();
    }
  } else if (game.phase === 'roundEnd' && game.phaseT <= 0) {
    if (!startReplay()) afterRound();
  }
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
  $('replay-who').textContent = d.victim === 'bot' ? 'You scored' : 'Bot scored';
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
  const k = b.t > a.t ? THREE.MathUtils.clamp((replay.t - a.t) / (b.t - a.t), 0, 1) : 0;
  const mix = (u, v, i) => u[i] + (v[i] - u[i]) * k;
  avatar.position.set(mix(a.p, b.p, 0), mix(a.p, b.p, 1) + (BODY_Y - HY), mix(a.p, b.p, 2));
  avatar.rotation.y = a.py;
  bot.mesh.position.set(mix(a.b, b.b, 0), mix(a.b, b.b, 1), mix(a.b, b.b, 2));
  bot.mesh.rotation.y = a.by;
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
    burst(victimMesh.position, d.victim === 'bot' ? 0xff5a6e : 0x7de3ff, 70);
    sfx.kill();
  }
  if (replay.done) {
    replay.hold -= dt;
    if (replay.hold <= 0) finishReplay();
  }
}

function lock() {
  if (isTouch) {
    // Phones have no pointer lock: go fullscreen landscape instead (best effort).
    try {
      const el = document.documentElement;
      const r = el.requestFullscreen ? el.requestFullscreen() : null;
      const land = () => { try { const o = screen.orientation.lock('landscape'); if (o && o.catch) o.catch(() => {}); } catch { /* unsupported */ } };
      if (r && r.then) r.then(land).catch(() => {}); else land();
    } catch { /* unsupported */ }
    return;
  }
  try {
    const r = canvas.requestPointerLock();
    if (r && r.catch) r.catch(() => {});
  } catch { /* not allowed by the browser */ }
}
document.addEventListener('pointerlockchange', () => {
  if (!document.pointerLockElement && !isTouch) pauseGame();
});

// ---------- Menu ----------
const OPTION_VALUES = { difficulty: Object.keys(DIFFICULTY), target: [3, 5, 7], events: [true, false] };
function setOption(key, raw, save = true) {
  const v = OPTION_VALUES[key].find((x) => String(x) === String(raw));
  if (v === undefined) return;
  game[key] = v;
  document.querySelectorAll(`.opt[data-k="${key}"]`).forEach((b) => b.classList.toggle('on', b.dataset.v === String(v)));
  if (!save) return;
  try {
    localStorage.setItem('breach-options', JSON.stringify({ difficulty: game.difficulty, target: game.target, events: game.events }));
  } catch { /* storage unavailable */ }
}
{
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('breach-options')) || {}; } catch { /* storage unavailable */ }
  for (const key of Object.keys(OPTION_VALUES)) setOption(key, saved[key] !== undefined ? saved[key] : game[key], false);
}
document.querySelectorAll('.opt').forEach((b) => b.addEventListener('click', () => setOption(b.dataset.k, b.dataset.v)));
$('start').addEventListener('click', startMatch);
$('retry').addEventListener('click', startMatch);
$('to-menu').addEventListener('click', toMenu);
$('quit').addEventListener('click', toMenu);
$('howto').addEventListener('click', () => $('help').classList.remove('hidden'));
$('help-close').addEventListener('click', () => $('help').classList.add('hidden'));
$('resume').addEventListener('click', () => {
  initAudio();
  game.state = 'playing';
  $('pause').classList.add('hidden');
  lock();
});

// ---------- Input ----------
const keys = {};
window.addEventListener('keydown', (e) => {
  if (game.state !== 'playing') return;
  if (game.phase === 'replay') { if (e.code === 'Space' || e.code === 'Enter') finishReplay(); return; }
  keys[e.code] = true;
  if (e.code === 'KeyQ') placePortal(0);
  else if (e.code === 'KeyE') placePortal(1);
  else if (e.code === 'KeyF') {
    if (player.inPortal && player.inPortal.pair === myPortals) ejectPlayer();
    myPortals.clear();
    sfx.portalFail();
  } else if (e.code === 'KeyR') reload();
  else if (/^Digit[1-4]$/.test(e.code)) setWeapon(Number(e.code[5]) - 1);
  if (e.code === 'Space' || e.code === 'Tab') e.preventDefault();
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });
window.addEventListener('mousemove', (e) => {
  if (game.state !== 'playing' || document.pointerLockElement !== canvas) return;
  player.yaw -= e.movementX * 0.0022;
  player.pitch = THREE.MathUtils.clamp(player.pitch - e.movementY * 0.0022, -1.5, 1.5);
});
canvas.addEventListener('mousedown', (e) => {
  if (game.state !== 'playing') return;
  if (document.pointerLockElement !== canvas) lock();
  if (game.phase === 'replay') { finishReplay(); return; }
  if (e.button === 0) { game.firing = true; game.triggerHeld = false; }
  if (e.button === 2) placePortal(game.nextPortal);
});
window.addEventListener('mouseup', (e) => { if (e.button === 0) game.firing = false; });
window.addEventListener('contextmenu', (e) => e.preventDefault());
window.addEventListener('wheel', (e) => { if (game.state === 'playing') cycleWeapon(e.deltaY > 0 ? 1 : -1); });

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
  $('pause').classList.remove('hidden');
}
if (isTouch) {
  const layer = $('touch');
  const opts = { passive: false };
  layer.addEventListener('touchstart', (e) => {
    if (e.cancelable) e.preventDefault();
    if (game.state !== 'playing') return;
    if (game.phase === 'replay') { finishReplay(); return; }
    for (const t of e.changedTouches) {
      const btn = t.target.closest ? t.target.closest('[data-act]') : null;
      const act = btn ? btn.dataset.act : null;
      if (act === 'fire') {
        game.firing = true; game.triggerHeld = false;
        touches.set(t.identifier, { type: 'look', fire: true, x: t.clientX, y: t.clientY });
      } else if (act === 'jump') {
        keys.Space = true;
        touches.set(t.identifier, { type: 'jump' });
      } else if (act === 'p0') placePortal(0);
      else if (act === 'p1') placePortal(1);
      else if (act === 'reload') reload();
      else if (act === 'swap') cycleWeapon(1);
      else if (act === 'pause') pauseGame();
      else if (t.clientX < window.innerWidth / 2 && !stick.active) {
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
        player.yaw -= (t.clientX - s.x) * 0.006;
        player.pitch = THREE.MathUtils.clamp(player.pitch - (t.clientY - s.y) * 0.006, -1.5, 1.5);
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
      if (s.type === 'stick') {
        stick.x = stick.y = 0; stick.active = false;
        $('stick').classList.add('hidden');
      } else if (s.type === 'jump') keys.Space = false;
      else if (s.fire) game.firing = false;
    }
  };
  layer.addEventListener('touchend', end, opts);
  layer.addEventListener('touchcancel', end, opts);
  document.addEventListener('visibilitychange', () => { if (document.hidden) pauseGame(); });
}

// ---------- Weapons ----------
function setWeapon(i) {
  if (!game.owned[i]) return;
  game.weapon = i; game.reloading = 0; game.fireCd = Math.max(game.fireCd, 0.25);
  gun.userData.body.material = gunMats[i];
  gun.scale.fromArray(WEAPONS[i].scale);
}
function cycleWeapon(step) {
  let i = game.weapon;
  do { i = (i + step + WEAPONS.length) % WEAPONS.length; } while (!game.owned[i]);
  if (i !== game.weapon) setWeapon(i);
}
function reload() {
  const i = game.weapon, w = WEAPONS[i];
  if (w.pickup || game.reloading > 0 || game.ammo[i] >= w.mag || game.reserve[i] <= 0) return;
  game.reloading = w.reload;
  sfx.reload();
}
function finishReload() {
  const i = game.weapon, w = WEAPONS[i];
  const need = Math.min(w.mag - game.ammo[i], game.reserve[i]);
  game.ammo[i] += need;
  if (game.reserve[i] !== Infinity) game.reserve[i] -= need;
}
function aim() {
  const origin = camera.getWorldPosition(new THREE.Vector3());
  const dir = camera.getWorldDirection(new THREE.Vector3());
  return { origin, dir };
}
function muzzlePos() {
  return new THREE.Vector3(0.13, -0.11, -0.6).applyMatrix4(camera.matrixWorld);
}
function hitMarker(killed) {
  sfx.hit();
  const ch = $('cross');
  ch.classList.remove('hit', 'kill'); void ch.offsetWidth; ch.classList.add(killed ? 'kill' : 'hit');
}

function fire() {
  const i = game.weapon, w = WEAPONS[i];
  if (game.reloading > 0 || game.fireCd > 0) return;
  if (!w.auto && game.triggerHeld) return;
  game.triggerHeld = true;
  if (game.ammo[i] <= 0) {
    if (game.reserve[i] > 0) reload(); else { sfx.empty(); game.fireCd = 0.25; }
    return;
  }
  game.ammo[i]--;
  game.fireCd = w.rate;
  game.kick = 1;
  sfx[w.snd]();
  muzzle.color.set(w.color); muzzle.intensity = 40;
  camera.updateMatrixWorld();
  const { origin, dir } = aim();
  if (w.grenade) {
    launchGrenade(origin, dir);
  } else {
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    let hitAny = false, killed = false, via = false;
    for (let p = 0; p < w.pellets; p++) {
      const d = dir.clone()
        .addScaledVector(right, (Math.random() - 0.5) * 2 * w.spread)
        .addScaledVector(up, (Math.random() - 0.5) * 2 * w.spread).normalize();
      const r = tracePortals(origin, d, 200, botHit);
      r.segs.forEach(([a, b], k) => addTracer(k === 0 ? muzzlePos() : a, b, w.color, w.rail ? 0.55 : 0.09));
      if (r.hit) {
        hitAny = true;
        via = via || r.via;
        burst(r.point, 0xff5a6e, w.rail ? 24 : 5, 3);
        if (game.phase === 'fight' && bot.damage(w.dmg)) killed = true;
      } else if (r.point && r.wall) {
        burst(r.point, w.color, w.rail ? 14 : 3, 2);
      }
    }
    if (hitAny) hitMarker(killed);
    if (killed) endRound(true, via);
  }
  if (w.pickup) {
    if (game.ammo[i] <= 0) { game.owned[i] = false; setWeapon(0); }
  } else if (game.ammo[i] <= 0 && game.reserve[i] > 0) reload();
}

// Grenades bounce off the level, travel through portals and blow up on a
// timer or when they touch the bot.
const grenades = [];
const G_GEO = new THREE.SphereGeometry(0.15, 10, 8);
const G_MAT = new THREE.MeshBasicMaterial({ color: WEAPONS[2].color });
const BLAST = 5.5;
function launchGrenade(origin, dir) {
  const mesh = new THREE.Mesh(G_GEO, G_MAT);
  const pos = origin.clone().addScaledVector(dir, 0.5);
  mesh.position.copy(pos);
  scene.add(mesh);
  grenades.push({ pos, vel: dir.clone().multiplyScalar(24).add(new THREE.Vector3(0, 3, 0)), fuse: 1.7, mesh, via: false });
}
function clearGrenades() {
  for (const g of grenades) scene.remove(g.mesh);
  grenades.length = 0;
}
function explode(g) {
  scene.remove(g.mesh);
  grenades.splice(grenades.indexOf(g), 1);
  burst(g.pos, 0x9dff6b, 50, 9);
  burst(g.pos, 0xffc66b, 40, 5);
  sfx.boom();
  if (game.phase !== 'fight') return;
  const db = g.pos.distanceTo(bot.pos);
  if (bot.alive && db < BLAST) {
    const killed = bot.damage(WEAPONS[2].dmg * (1 - db / BLAST) + 12);
    hitMarker(killed);
    if (killed) { endRound(true, g.via); return; }
  }
  const dp = g.pos.distanceTo(player.pos);
  if (dp < BLAST) {
    const f = 1 - dp / BLAST;
    // The blast also throws the player, which doubles as a jump boost.
    const push = player.pos.clone().sub(g.pos);
    push.y += 0.6;
    player.vel.addScaledVector(push.normalize(), 13 * f);
    player.onGround = false;
    hurtPlayer(32 * f, g.pos);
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
        if (g.vel.length() > 2) sfx.bounce();
      }
    }
    g.pos.copy(np);
    g.mesh.position.copy(np);
    if (g.fuse <= 0 || (bot.alive && g.pos.distanceTo(bot.pos) < 1.0)) explode(g);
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
function placePortal(index) {
  if (game.portalCd > 0 || game.phase !== 'fight') return;
  game.portalCd = 0.2;
  camera.updateMatrixWorld();
  const { origin, dir } = aim();
  if (player.inPortal && player.inPortal.pair === myPortals) ejectPlayer();
  const res = myPortals.tryPlace(index, origin, dir);
  const color = PLAYER_COLORS[index];
  if (res.point) addTracer(muzzlePos(), res.point, color, 0.2);
  if (res.ok) {
    sfx.portal(index);
    burst(res.point, color, 22, 4);
    game.nextPortal = 1 - index;
  } else {
    sfx.portalFail();
    toast(res.reason, 0.9);
  }
}

// ---------- Player physics ----------
function moveAxis(ax, delta, exempt) {
  if (!delta) return;
  const p = player.pos;
  p[ax] += delta;
  for (const b of boxes) {
    if (b === exempt) continue;
    if (p.x + HX > b.min.x && p.x - HX < b.max.x && p.y + HY > b.min.y && p.y - HY < b.max.y
      && p.z + HX > b.min.z && p.z - HX < b.max.z) {
      if (delta > 0) p[ax] = b.min[ax] - HALF[ax] - 1e-4;
      else {
        p[ax] = b.max[ax] + HALF[ax] + 1e-4;
        if (ax === 'y') player.onGround = true;
      }
      player.vel[ax] = 0;
    }
  }
}
// Pushes the body out of anything it ended up inside (after a portal exit,
// an explosion, a portal that moved...). Moves along the shallowest axis.
function depenetrate(exempt) {
  const p = player.pos;
  for (const b of boxes) {
    if (b === exempt) continue;
    const ox = Math.min(p.x + HX - b.min.x, b.max.x - p.x + HX);
    const oy = Math.min(p.y + HY - b.min.y, b.max.y - p.y + HY);
    const oz = Math.min(p.z + HX - b.min.z, b.max.z - p.z + HX);
    if (ox <= 0.002 || oy <= 0.002 || oz <= 0.002) continue;
    if (oy <= ox && oy <= oz) p.y += p.y > (b.min.y + b.max.y) / 2 ? oy : -oy;
    else if (ox <= oz) p.x += p.x > (b.min.x + b.max.x) / 2 ? ox : -ox;
    else p.z += p.z > (b.min.z + b.max.z) / 2 ? oz : -oz;
  }
}

const _l = new THREE.Vector3();
const _q = new THREE.Quaternion(), _qr = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
const clampN = THREE.MathUtils.clamp;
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
  // Leaving a floor portal: enough upward speed to clear the opening.
  if (D.horizontal && D.normal.y > 0 && v.y < 9) v.y = 9;
  player.onGround = false;
  sfx.teleport();
}

function updatePlayer(dt) {
  const frozen = game.phase === 'countdown' || player.hp <= 0;
  let f = frozen ? 0 : (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0) - stick.y;
  let s = frozen ? 0 : (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0) + stick.x;
  if (env.invert) { f = -f; s = -s; }
  const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
  let wx = -sin * f + cos * s, wz = -cos * f - sin * s;
  const wl = Math.hypot(wx, wz);
  if (wl > 1) { wx /= wl; wz /= wl; }
  const speed = keys.ShiftLeft || keys.ShiftRight ? 10.5 : (stick.active ? 9 : 7);
  const v = player.vel;
  if (player.onGround) {
    const k = 1 - Math.exp(-12 * dt);
    v.x += (wx * speed - v.x) * k; v.z += (wz * speed - v.z) * k;
    if (keys.Space && !frozen) { v.y = 8.2; player.onGround = false; }
  } else if (wl > 0) {
    // Momentum is kept in the air (useful when leaving a portal).
    const k = 1 - Math.exp(-2.2 * dt);
    v.x += (wx * speed - v.x) * k; v.z += (wz * speed - v.z) * k;
  }
  v.y = Math.max(-40, v.y - env.gravity * dt);

  // Is the player inside the opening of a linked portal?
  if (player.inPortal && (!player.inPortal.active || !player.inPortal.pair.linked)) ejectPlayer();
  if (!player.inPortal) {
    for (const P of LINKED) {
      const l = P.local(player.pos, _l);
      const { hn, ey } = fit(P);
      const longOk = P.horizontal
        ? Math.abs(l.y) <= PH / 2 - ey + 0.05
        : l.y - HY >= -PH / 2 - 0.4 && l.y + HY <= PH / 2 + 0.15;
      if (l.z < hn + 0.15 && l.z > -0.2 && Math.abs(l.x) <= PW / 2 - HX + 0.05 && longOk) {
        player.inPortal = P;
        break;
      }
    }
  }
  const exempt = player.inPortal ? player.inPortal.box : null;
  depenetrate(exempt);
  moveAxis('x', v.x * dt, exempt);
  moveAxis('z', v.z * dt, exempt);
  player.onGround = false;
  moveAxis('y', v.y * dt, exempt);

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
  if (player.pos.y < -20) { player.pos.set(0, HY + 0.01, 22); v.set(0, 0, 0); player.inPortal = null; }
}

function syncCamera() {
  camera.position.set(player.pos.x, player.pos.y + EYE, player.pos.z);
  camera.rotation.set(player.pitch, player.yaw, player.roll);
  avatar.position.set(player.pos.x, player.pos.y + (BODY_Y - HY), player.pos.z);
  avatar.rotation.y = player.yaw;
  gun.position.set(0.13, -0.12 - game.kick * 0.01, -0.36 + game.kick * 0.04);
  gun.rotation.x = game.kick * 0.12 - (game.reloading > 0 ? 0.6 : 0);
}

// ---------- Main loop ----------
const clock = new THREE.Clock();
function frame() {
  requestAnimationFrame(frame);
  step(Math.min(clock.getDelta(), 0.05));
}
function step(dt) {
  game.time += dt;
  const playing = game.state === 'playing';
  if (playing) {
    game.fireCd -= dt; game.portalCd -= dt;
    game.kick = Math.max(0, game.kick - dt * 9);
    game.hurt = Math.max(0, game.hurt - dt * 1.8);
    if (game.reloading > 0) {
      game.reloading -= dt;
      if (game.reloading <= 0) finishReload();
    }
    updateFlow(dt);
  }
  rec.on = playing && game.phase === 'fight';
  if (playing && game.phase === 'replay') {
    updateReplay(dt);
  } else if (playing) {
    updateEvents(dt);
    updatePlayer(dt);
    syncCamera();
    if (game.firing && game.phase !== 'countdown' && player.hp > 0) fire();
    bot.update(dt);
    updateGrenades(dt);
    updatePickups(dt);
    if (game.phase === 'fight') recordFrame();
  } else if (game.state === 'menu' || game.state === 'over') {
    updateEvents(dt);
    const a = game.time * 0.12;
    camera.position.set(Math.cos(a) * 20, 7, Math.sin(a) * 20);
    camera.lookAt(0, 2, 0);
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
  const inGame = playing || game.state === 'paused';
  const inReplay = inGame && game.phase === 'replay';
  // The player's own body shows in portal views, and in the main view only during the replay.
  const bodyHere = inReplay && !(replay.done && replay.data && replay.data.victim === 'player');
  if (inReplay) bot.mesh.visible = !(replay.done && replay.data && replay.data.victim === 'bot');
  portalRenderer.update(game.time);
  portalRenderer.render(renderer, scene, camera,
    () => { avatar.visible = inReplay ? bodyHere : inGame; gun.visible = false; },
    () => {});
  avatar.visible = bodyHere;
  gun.visible = inGame && !inReplay;
  renderer.render(scene, camera);
}

// Hooks for automated tests.
window.__game = {
  renderer, isTouch, stick, game, env, ev, EVENTS, replay, player, bot, myPortals, botPortals, camera, grenades,
  step, startMatch, placePortal, keys, fire, setWeapon, applyEvent,
};

frame();
