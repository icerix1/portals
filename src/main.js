import * as THREE from 'three';
import { buildWorld, boxes, SUPPLY_POINTS } from './world.js';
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
  yaw: 0, pitch: 0, onGround: false, hp: 100, inPortal: null,
};

const WEAPONS = [
  { name: 'Pulse rifle', mag: 30, rate: 0.095, dmg: 9, pellets: 1, spread: 0.012, reload: 1.3, auto: true, reserve: Infinity, color: 0x9fe8ff, snd: 'rifle' },
  { name: 'Shotgun', mag: 6, rate: 0.75, dmg: 8, pellets: 9, spread: 0.075, reload: 1.8, auto: false, reserve: 18, color: 0xffc66b, snd: 'shotgun' },
];
const TARGET = 5; // rounds needed to win the match
const game = {
  state: 'menu', // menu | playing | paused | over
  phase: 'countdown', // countdown | fight | roundEnd
  phaseT: 0, round: 0, you: 0, bot: 0, difficulty: 'normal', time: 0, lastCount: 0,
  weapon: 0, ammo: [30, 6], reserve: [Infinity, 18], fireCd: 0, reloading: 0,
  firing: false, triggerHeld: false, nextPortal: 0, portalCd: 0, kick: 0,
  hurt: 0, hurtFrom: null, annT: 0,
};
try {
  const d = localStorage.getItem('breach-difficulty');
  if (DIFFICULTY[d]) game.difficulty = d;
} catch { /* storage unavailable */ }

// Avatar: only visible through portals.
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
const PMAX = 700;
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
const pickups = [];
const PICK_GEO = new THREE.BoxGeometry(0.5, 0.5, 0.5);
const PICK_MAT = {
  health: new THREE.MeshBasicMaterial({ color: 0x5dff8a }),
  shells: new THREE.MeshBasicMaterial({ color: 0xffc66b }),
};
function addPickup(type, pos, supply) {
  const mesh = new THREE.Mesh(PICK_GEO, PICK_MAT[type]);
  mesh.position.copy(pos);
  scene.add(mesh);
  pickups.push({ type, mesh, supply });
}
const supplyTimers = SUPPLY_POINTS.map(() => 0);
function updatePickups(dt) {
  for (let i = 0; i < SUPPLY_POINTS.length; i++) {
    if (pickups.some((p) => p.supply === i)) continue;
    supplyTimers[i] -= dt;
    if (supplyTimers[i] <= 0) {
      const [x, y, z] = SUPPLY_POINTS[i];
      addPickup(i === 2 ? 'shells' : 'health', new THREE.Vector3(x, y, z), i);
    }
  }
  for (let i = pickups.length - 1; i >= 0; i--) {
    const p = pickups[i];
    p.mesh.rotation.y += dt * 2; p.mesh.rotation.x += dt;
    if (p.mesh.position.distanceTo(player.pos) < 1.4) {
      if (p.type === 'health') {
        if (player.hp >= 100) continue;
        player.hp = Math.min(100, player.hp + 40);
        toast('+40 health');
      } else {
        game.reserve[1] += 6;
        toast('+6 shells');
      }
      sfx.pickup();
      supplyTimers[p.supply] = 18;
      scene.remove(p.mesh);
      pickups.splice(i, 1);
    }
  }
}

// ---------- Bot ----------
const playerHit = (o, d, t) => rayFighter(o, d, t, player.pos);
const bot = new Bot({
  scene, player, pair: botPortals, burst,
  trace: (o, d) => tracePortals(o, d, 200, playerHit),
  tracer: (a, b, color) => addTracer(a, b, color, 0.14),
  canAct: () => game.state === 'playing' && game.phase === 'fight',
  beforePortals() { if (player.inPortal && player.inPortal.pair === botPortals) ejectPlayer(); },
  damagePlayer(n, from) {
    if (game.state !== 'playing' || game.phase !== 'fight') return;
    player.hp -= n;
    game.hurt = 1;
    game.hurtFrom = from.clone();
    sfx.hurt();
    if (player.hp <= 0) endRound(false, false);
  },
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
  if (el.dataset.n === String(n)) return;
  let html = '';
  for (let i = 0; i < TARGET; i++) html += `<i class="${i < n ? 'on' : ''}"></i>`;
  el.innerHTML = html;
  el.dataset.n = String(n);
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
  $('reserve').textContent = game.reloading > 0 ? 'Reloading' : `/ ${res === Infinity ? '∞' : res}`;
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
    const ang = Math.atan2(dx * c - dz * s, -dx * s - dz * c);
    dd.style.transform = `rotate(${ang}rad)`;
  }
  $('cross').style.setProperty('--gap', `${6 + w.spread * 90 + game.kick * 6}px`);
}

// ---------- Game flow ----------
function startRound() {
  game.round++;
  game.phase = 'countdown'; game.phaseT = 3; game.lastCount = 4;
  myPortals.clear(); botPortals.clear();
  player.pos.set(0, HY + 0.01, 22);
  player.vel.set(0, 0, 0);
  player.yaw = 0; player.pitch = 0; player.hp = 100; player.inPortal = null;
  bot.diff = DIFFICULTY[game.difficulty];
  bot.reset(0, -22);
  Object.assign(game, {
    weapon: 0, ammo: [30, 6], reserve: [Infinity, 18], fireCd: 0, reloading: 0,
    firing: false, nextPortal: 0, hurt: 0, hurtFrom: null,
  });
  setWeapon(0);
  announce(`Round ${game.round}`, `First to ${TARGET}`, 1.2);
}
function startMatch() {
  initAudio();
  for (const p of pickups) scene.remove(p.mesh);
  pickups.length = 0;
  supplyTimers.fill(0);
  Object.assign(game, { you: 0, bot: 0, round: 0, state: 'playing' });
  $('menu').classList.add('hidden');
  $('over').classList.add('hidden');
  $('pause').classList.add('hidden');
  $('hud').classList.remove('hidden');
  startRound();
  lock();
}
function endRound(won, viaPortal) {
  if (game.phase !== 'fight') return;
  game.phase = 'roundEnd'; game.phaseT = 2.6;
  game.firing = false;
  if (won) {
    game.you++;
    announce('Round won', viaPortal ? 'Portal kill' : `${game.you} – ${game.bot}`, 2.2);
  } else {
    game.bot++;
    sfx.death();
    announce('Round lost', `${game.you} – ${game.bot}`, 2.2);
  }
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
  if (document.pointerLockElement) document.exitPointerLock();
}
function toMenu() {
  game.state = 'menu';
  bot.mesh.visible = false;
  myPortals.clear(); botPortals.clear();
  $('over').classList.add('hidden');
  $('pause').classList.add('hidden');
  $('hud').classList.add('hidden');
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
    if (game.you >= TARGET || game.bot >= TARGET) endMatch();
    else startRound();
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
function setDifficulty(d) {
  game.difficulty = d;
  document.querySelectorAll('.diff').forEach((b) => b.classList.toggle('on', b.dataset.d === d));
  try { localStorage.setItem('breach-difficulty', d); } catch { /* storage unavailable */ }
}
document.querySelectorAll('.diff').forEach((b) => b.addEventListener('click', () => setDifficulty(b.dataset.d)));
setDifficulty(game.difficulty);
$('start').addEventListener('click', startMatch);
$('retry').addEventListener('click', startMatch);
$('to-menu').addEventListener('click', toMenu);
$('quit').addEventListener('click', toMenu);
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
  keys[e.code] = true;
  if (e.code === 'KeyQ') placePortal(0);
  else if (e.code === 'KeyE') placePortal(1);
  else if (e.code === 'KeyF') {
    if (player.inPortal && player.inPortal.pair === myPortals) ejectPlayer();
    myPortals.clear();
    sfx.portalFail();
  } else if (e.code === 'KeyR') reload();
  else if (e.code === 'Digit1') setWeapon(0);
  else if (e.code === 'Digit2') setWeapon(1);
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
  if (e.button === 0) { game.firing = true; game.triggerHeld = false; }
  if (e.button === 2) placePortal(game.nextPortal);
});
window.addEventListener('mouseup', (e) => { if (e.button === 0) game.firing = false; });
window.addEventListener('contextmenu', (e) => e.preventDefault());
window.addEventListener('wheel', () => { if (game.state === 'playing') setWeapon(1 - game.weapon); });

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
      else if (act === 'swap') setWeapon(1 - game.weapon);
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
  game.weapon = i; game.reloading = 0; game.fireCd = Math.max(game.fireCd, 0.25);
  gun.userData.body.material = gunMats[i];
  gun.scale.set(i ? 0.6 : 0.4, 0.4, i ? 0.36 : 0.4);
}
function reload() {
  const i = game.weapon, w = WEAPONS[i];
  if (game.reloading > 0 || game.ammo[i] >= w.mag || game.reserve[i] <= 0) return;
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
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
  let hitAny = false, killed = false, via = false;
  for (let p = 0; p < w.pellets; p++) {
    const d = dir.clone()
      .addScaledVector(right, (Math.random() - 0.5) * 2 * w.spread)
      .addScaledVector(up, (Math.random() - 0.5) * 2 * w.spread).normalize();
    const r = tracePortals(origin, d, 200, botHit);
    r.segs.forEach(([a, b], k) => addTracer(k === 0 ? muzzlePos() : a, b, w.color));
    if (r.hit) {
      hitAny = true;
      via = via || r.via;
      burst(r.point, 0xff5a6e, 5, 3);
      if (game.phase === 'fight' && bot.damage(w.dmg)) killed = true;
    } else if (r.point && r.wall) {
      burst(r.point, w.color, 3, 2);
    }
  }
  if (hitAny) {
    sfx.hit();
    const ch = $('cross');
    ch.classList.remove('hit', 'kill'); void ch.offsetWidth; ch.classList.add(killed ? 'kill' : 'hit');
  }
  if (killed) endRound(true, via);
  if (game.ammo[i] <= 0 && game.reserve[i] > 0) reload();
}

// ---------- Portals ----------
const _t1 = new THREE.Vector3();
function ejectPlayer() {
  const P = player.inPortal;
  if (!P) return;
  const z = P.local(player.pos, _t1).z;
  if (z < HX + 0.02) player.pos.addScaledVector(P.normal, HX + 0.02 - z);
  player.inPortal = null;
}
function placePortal(index) {
  if (game.portalCd > 0 || game.phase === 'countdown') return;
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

const _l = new THREE.Vector3(), _f = new THREE.Vector3();
function updatePlayer(dt) {
  const frozen = game.phase === 'countdown' || player.hp <= 0;
  const f = frozen ? 0 : (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0) - stick.y;
  const s = frozen ? 0 : (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0) + stick.x;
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
  v.y = Math.max(-40, v.y - 22 * dt);

  // Is the player inside the opening of a linked portal?
  if (player.inPortal && (!player.inPortal.active || !player.inPortal.pair.linked)) ejectPlayer();
  if (!player.inPortal) {
    for (const P of LINKED) {
      const l = P.local(player.pos, _l);
      if (l.z < HX + 0.15 && l.z > -0.2 && Math.abs(l.x) <= PW / 2 - HX + 0.05
        && l.y - HY >= -PH / 2 - 0.4 && l.y + HY <= PH / 2 + 0.15) {
        player.inPortal = P;
        break;
      }
    }
  }
  const exempt = player.inPortal ? player.inPortal.box : null;
  moveAxis('x', v.x * dt, exempt);
  moveAxis('z', v.z * dt, exempt);
  player.onGround = false;
  moveAxis('y', v.y * dt, exempt);

  if (player.inPortal) {
    const P = player.inPortal;
    const l = P.local(player.pos, _l);
    if (l.z > HX + 0.2) {
      player.inPortal = null;
    } else {
      if (l.z < HX) {
        // The portal frame acts as a wall.
        const mx = PW / 2 - HX, yMax = PH / 2 - HY + 0.1;
        const cx = THREE.MathUtils.clamp(l.x, -mx, mx);
        const cy = Math.min(l.y, yMax);
        if (cx !== l.x || cy !== l.y) {
          if (cy !== l.y && v.y > 0) v.y = 0;
          l.x = cx; l.y = cy;
          player.pos.copy(l).applyMatrix4(P.obj.matrixWorld);
        }
      }
      if (l.z < 0.08 && v.dot(P.normal) < -0.01) {
        player.pos.applyMatrix4(P.toOther);
        v.applyMatrix4(P.rotOther);
        _f.set(-Math.sin(player.yaw), 0, -Math.cos(player.yaw)).applyMatrix4(P.rotOther);
        player.yaw = Math.atan2(-_f.x, -_f.z);
        player.inPortal = P.other;
        sfx.teleport();
      }
    }
  }
  if (player.pos.y < -20) { player.pos.set(0, HY + 0.01, 22); v.set(0, 0, 0); player.inPortal = null; }
}

function syncCamera() {
  camera.position.set(player.pos.x, player.pos.y + EYE, player.pos.z);
  camera.rotation.set(player.pitch, player.yaw, 0);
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
  if (game.state === 'playing') {
    game.fireCd -= dt; game.portalCd -= dt;
    game.kick = Math.max(0, game.kick - dt * 9);
    game.hurt = Math.max(0, game.hurt - dt * 1.8);
    if (game.reloading > 0) {
      game.reloading -= dt;
      if (game.reloading <= 0) finishReload();
    }
    updateFlow(dt);
  }
  if (game.state === 'playing') {
    updatePlayer(dt);
    syncCamera();
    if (game.firing && game.phase !== 'countdown' && player.hp > 0) fire();
    bot.update(dt);
    updatePickups(dt);
    if (game.annT > 0) {
      game.annT -= dt;
      if (game.annT <= 0) $('announce').classList.remove('show');
    }
    if (toastT > 0) {
      toastT -= dt;
      if (toastT <= 0) $('toast').classList.remove('show');
    }
    updateHud();
  } else if (game.state === 'menu' || game.state === 'over') {
    const a = game.time * 0.12;
    camera.position.set(Math.cos(a) * 20, 7, Math.sin(a) * 20);
    camera.lookAt(0, 2, 0);
  }
  if (game.state !== 'paused') {
    muzzle.intensity = Math.max(0, muzzle.intensity - dt * 500);
    updateParticles(dt);
    updateTracers(dt);
  }
  const inGame = game.state === 'playing' || game.state === 'paused';
  portalRenderer.update(game.time);
  portalRenderer.render(renderer, scene, camera,
    () => { avatar.visible = inGame; gun.visible = false; },
    () => { avatar.visible = false; gun.visible = inGame; });
  gun.visible = inGame;
  renderer.render(scene, camera);
}

// Hooks for automated tests.
window.__game = { renderer, isTouch, stick, game, player, bot, myPortals, botPortals, camera, step, startMatch, placePortal, keys, fire };

frame();
