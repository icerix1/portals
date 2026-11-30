import * as THREE from 'three';
import { initWorld, loadArena, updateWorld, setAtmosphere, setShift, moverOffset, arena, lights, ARENA_COUNT, boxes, rayBoxes, pointInBoxes, ARENA } from './world.js';
import { PortalPair, PortalRenderer, LINKED, ALL_PORTALS, tracePortals, PW, PH, PLAYER_COLORS, BOT_COLORS } from './portals.js';
import { Bot, DIFFICULTY, STYLES, makeFighter, animateFighter, holdWeapon, rayFighter, BODY_Y } from './bot.js';
import { WEAPONS, MELEE, weaponIndex, buildWeapon, buildFists, newInventory } from './weapons.js';
import { HX, HY, moveAxis, depenetrate, jetpack } from './physics.js';
import { initAudio, setVolume, sfx, music } from './audio.js';

const $ = (id) => document.getElementById(id);
const canvas = $('game');
const clampN = THREE.MathUtils.clamp;
const smooth = (x) => { const t = clampN(x, 0, 1); return t * t * (3 - 2 * t); };
const bump = (x) => (x <= 0 || x >= 1 ? 0 : Math.sin(Math.PI * x));

// ---------- Saved profile and settings ----------
const save = {
  difficulty: 'normal', style: 'random', target: 5, events: true, invertY: false,
  sens: 1, fov: 78, music: 0.5, sfx: 0.8,
  name: 'Player', suit: '#3a6bd8', glow: '#7de3ff', wins: 0, losses: 0,
};
try { Object.assign(save, JSON.parse(localStorage.getItem('breach-save')) || {}); } catch { /* storage unavailable */ }
function persist() {
  try { localStorage.setItem('breach-save', JSON.stringify(save)); } catch { /* storage unavailable */ }
}

// ---------- Render ----------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
const isTouch = window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
document.body.classList.toggle('touch', isTouch);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isTouch ? 1.25 : 1.5));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
// Shadows on computers only. The map is refreshed once per frame (see step),
// not once per portal view.
renderer.shadowMap.enabled = !isTouch;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(save.fov, 1, 0.02, 250);
camera.rotation.order = 'YXZ';
scene.add(camera);
initWorld(scene, { low: isTouch });
loadArena(0);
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
const EYE = 0.7;
const player = {
  pos: new THREE.Vector3(), vel: new THREE.Vector3(),
  yaw: 0, pitch: 0, roll: 0, onGround: false, hp: 100, inPortal: null, stride: 0, airT: 0,
  fx: { quad: 0, haste: 0, shield: 0 }, // power-ups: seconds left, or shield points
  jet: { fuel: 1, rest: 0 }, jetSnd: 0, punchT: 0, punchCd: 0, punchHand: 0,
};
// Only the sidearm at the start of a round; the rest come from the pads.
const freshAmmo = () => { const { ammo, reserve, owned } = newInventory(); return { ammo, reserve, owned }; };
const game = {
  state: 'gate', // gate | menu | playing | paused | over
  phase: 'countdown', // countdown | fight | roundEnd | replay
  phaseT: 0, round: 0, you: 0, bot: 0, time: 0, lastCount: 0, roundTime: 0,
  weapon: 0, ...freshAmmo(), fireCd: 0, swapT: 0, pumpT: 0,
  firing: false, triggerHeld: false, nextPortal: 0, portalCd: 0, kick: 0,
  hurt: 0, hurtFrom: null, annT: 0, beat: 0, tab: 'play', botStyle: 'trickster', sudden: false, fists: false,
};
const newStats = () => ({ shots: 0, hits: 0, dealt: 0, taken: 0, portals: 0, trips: 0, time: 0 });
let stats = newStats();
// Things the current event changes; the bot reads it too.
const env = { gravity: 22, invert: false, sight: 80, aimMul: 1, ice: false, lava: false };

// The player's body: shown in the lobby, through portals and in the replay.
const avatar = makeFighter(save.suit, save.glow);
holdWeapon(avatar, buildWeapon('rifle'));
avatar.visible = false;
scene.add(avatar);
const castShadows = (o) => o.traverse((n) => { if (n.isMesh) n.castShadow = true; });
castShadows(avatar);
function paintAvatar() {
  const u = avatar.userData;
  u.body.color.set(save.suit);
  u.body.emissive.set(save.glow);
  u.glow.color.set(save.glow);
  u.trim.color.set(save.glow);
  fists.material.color.set(save.glow);
  fists.arm.color.set(save.suit);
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
const fists = buildFists(save.glow, save.suit);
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
const padGroup = new THREE.Group();
padGroup.visible = false;
scene.add(padGroup);
let pads = [];
// Rebuilds the pads for the arena that was just loaded.
function buildPads() {
  while (padGroup.children.length) padGroup.remove(padGroup.children[0]);
  pads = arena.pads.map((def) => {
    const kind = def.kind;
    const color = new THREE.Color(kind === 'health' ? HEALTH_COLOR : kind === 'power' ? 0xffffff : WEAPONS[weaponIndex(kind)].color);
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
    } else if (kind === 'power') {
      item = new THREE.Mesh(new THREE.IcosahedronGeometry(0.36, 0), new THREE.MeshBasicMaterial({ color }));
    } else {
      item = buildWeapon(kind);
      item.scale.setScalar(1.7);
    }
    item.position.y = 1.0;
    holder.add(base, ring, item);
    holder.position.fromArray(def.p);
    padGroup.add(holder);
    // Power-ups take a while to appear; everything else starts ready.
    return { def, kind, color, ringMat, item, holder, wait: kind === 'power' ? 12 : 0, power: null, ready: false, x: def.p[0], y: def.p[1], z: def.p[2] };
  });
}
const _po = new THREE.Vector3();
function onPad(body, p) {
  const dx = body.pos.x - p.x, dz = body.pos.z - p.z;
  return dx * dx + dz * dz < 1.5 && Math.abs(body.pos.y - HY - p.y) < 1.3;
}
// Gives the pad's contents to the player or the bot. False if they have no use for it.
function takePad(p, isBot) {
  const body = isBot ? bot : player, inv = isBot ? bot.inv : game, fx = body.fx;
  const who = isBot ? '<b class="bot">Bot</b>' : `<b class="you">${esc(save.name)}</b>`;
  if (p.kind === 'health') {
    if (body.hp >= 100) return false;
    body.hp = Math.min(100, body.hp + 40);
    if (!isBot) { feed('<b>+40</b> health'); sfx.pickup(); }
    p.wait = 20;
    return true;
  }
  if (p.kind === 'power') {
    const def = POWERS[p.power];
    if (p.power === 'shield') fx.shield = 50; else fx[p.power] = def.time;
    feed(`${who} took <b>${def.name}</b>`, 'evt');
    sfx.power();
    p.wait = 30; p.power = null;
    return true;
  }
  const i = weaponIndex(p.kind), w = WEAPONS[i];
  if (!inv.owned[i]) {
    inv.owned[i] = true;
    inv.ammo[i] = w.mag;
    inv.reserve[i] = w.give;
    feed(isBot ? `${who} picked up <b>${w.name}</b>` : `Picked up <b>${w.name}</b>`);
    if (!isBot && game.weapon === 0 && !rl.on && !game.fists) setWeapon(i);
  } else if (inv.reserve[i] < w.give * 2) {
    inv.reserve[i] = Math.min(w.give * 2, inv.reserve[i] + w.give);
    if (!isBot) feed(`<b>${w.name}</b> ammo`);
  } else return false;
  if (!isBot) sfx.weaponPickup();
  p.wait = 14;
  return true;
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
    if (p.ready && p.kind === 'power' && !p.power) {
      const keys3 = Object.keys(POWERS);
      p.power = keys3[Math.floor(Math.random() * keys3.length)];
      p.color.set(POWERS[p.power].color);
      p.item.material.color.copy(p.color);
    }
    p.item.visible = p.ready;
    p.ringMat.color.copy(p.color).multiplyScalar(p.ready ? 1 : 0.22);
    if (!p.ready) continue;
    p.item.rotation.y += dt * 1.6;
    p.item.position.y = 1.0 + Math.sin(game.time * 2 + p.x) * 0.08;
    if (game.phase !== 'fight') continue;
    if ((onPad(player, p) && takePad(p, false)) || (bot.alive && onPad(bot, p) && takePad(p, true))) {
      burst(_po.set(p.x, p.y + 1, p.z), p.color.getHex(), 18, 4);
    }
  }
}

// ---------- Bot ----------
function hurtPlayer(n, from, weaponName = 'Pulse rifle') {
  if (game.state !== 'playing' || game.phase !== 'fight') return;
  if (player.fx.shield > 0) {
    // The shield soaks damage first.
    const soak = Math.min(player.fx.shield, n);
    player.fx.shield -= soak; n -= soak;
  }
  player.hp -= n;
  stats.taken += n;
  game.hurt = 1;
  game.hurtFrom = from.clone();
  sfx.hurt();
  if (player.hp <= 0) endRound(false, false, weaponName);
}
// Damage to the bot from anything that is not a direct shot.
function hurtBot(n, weaponName, via = false) {
  if (game.phase !== 'fight' || !bot.alive) return false;
  stats.dealt += Math.min(n, Math.max(0, bot.hp));
  const killed = bot.damage(n);
  if (killed) endRound(true, via, weaponName);
  return killed;
}
const playerHit = (o, d, t) => rayFighter(o, d, t, player.pos);
const bot = new Bot({
  scene, player, pair: botPortals, env, burst,
  pads: () => pads,
  grenade: (o, d) => launchGrenade(o, d, 'bot'),
  trace: (o, d) => tracePortals(o, d, 200, playerHit),
  tracer: (a, b, color) => addTracer(a, b, color, 0.14),
  canAct: () => game.state === 'playing' && game.phase === 'fight',
  beforePortals() { if (player.inPortal && player.inPortal.pair === botPortals) ejectPlayer(); },
  damagePlayer: hurtPlayer,
});
bot.mesh.visible = false;
castShadows(bot.mesh);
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
function updateHud() {
  const hp = Math.max(0, Math.ceil(player.hp));
  $('hp-num').textContent = hp;
  $('vitals').classList.toggle('low', hp <= 30);
  const segs = $('hp-segs').children;
  for (let i = 0; i < segs.length; i++) segs[i].classList.toggle('on', hp > i * 10);
  const w = WEAPONS[game.weapon];
  $('weapon').textContent = game.fists ? MELEE.name : w.name;
  const res = game.reserve[game.weapon];
  $('ammo').textContent = game.fists ? '–' : game.ammo[game.weapon];
  $('ammo').classList.toggle('dry', !game.fists && game.ammo[game.weapon] === 0);
  $('reserve').textContent = game.fists || res === Infinity ? '∞' : res;
  $('st-gun').classList.toggle('on', !game.fists);
  $('st-fist').classList.toggle('on', game.fists);
  $('st-gun-name').textContent = w.name;
  for (let i = 0; i < WEAPONS.length; i++) {
    const el = $(`slot${i}`);
    el.classList.toggle('own', game.owned[i]);
    el.classList.toggle('on', game.weapon === i && !game.fists);
    el.lastElementChild.textContent = !game.owned[i] ? '' : (game.reserve[i] === Infinity ? game.ammo[i] : game.ammo[i] + game.reserve[i]);
  }
  $('reload-ui').classList.toggle('hidden', !rl.on);
  if (rl.on) $('reload-fill').style.width = `${reloadProgress() * 100}%`;
  $('jet-fill').style.width = `${player.jet.fuel * 100}%`;
  $('jet').classList.toggle('low', player.jet.fuel < 0.2);
  const fx = player.fx;
  const buffs = [fx.shield > 0 ? `Shield ${Math.ceil(fx.shield)}` : '', fx.quad > 0 ? `Damage ×2 · ${Math.ceil(fx.quad)}s` : '', fx.haste > 0 ? `Haste · ${Math.ceil(fx.haste)}s` : ''].filter(Boolean).join('   ');
  if ($('buffs').textContent !== buffs) $('buffs').textContent = buffs;
  $('s-you').textContent = game.you;
  $('s-bot').textContent = game.bot;
  pips($('pips-you'), game.you);
  pips($('pips-bot'), game.bot);
  $('round').textContent = `Round ${game.round}`;
  $('timer').textContent = mmss(game.roundTime);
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
  $('cross').style.setProperty('--gap', `${5 + w.spread * 90 + game.kick * 6}px`);
  // The warning itself is the big announcement; the chip shows while it lasts.
  const e = ev.active;
  $('event').classList.toggle('hidden', !e);
  if (e) {
    $('event-name').textContent = e.name;
    $('event-hint').textContent = e.hint;
    $('event-fill').style.width = `${Math.max(0, ev.t / e.dur) * 100}%`;
  }
  drawRadar();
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
  if (bot.alive && (bot.los || performance.now() - bot.shotT < 1500)) {
    g.fillStyle = '#ff5a4a';
    g.beginPath(); g.arc(bot.pos.x, bot.pos.z, 1.3, 0, 6.283); g.fill();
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
  env.sight = id === 'fog' ? 15 : (id === 'dark' ? 20 : 80);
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
    sfx.thunder();
    const hit = (b) => Math.hypot(b.pos.x - s.x, b.pos.z - s.z) < 2.7 && b.pos.y - HY > s.y - 1.5;
    if (hit(player)) hurtPlayer(28, ground, 'Lightning');
    if (hit(bot)) hurtBot(28, 'Lightning');
  }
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
  scene.fog.color.copy(arena.fogColor).lerp(FOG_THICK, ev.fog);
  // So do the blackout (every light dims) and the glow of a lava floor.
  const kf = 1 - Math.exp(-3 * dt);
  ev.dark += ((ev.active && ev.active.id === 'dark' ? 1 : 0) - ev.dark) * kf;
  for (const l of lights) l.light.intensity = l.base * (1 - 0.92 * ev.dark);
  ev.lava += ((ev.active && ev.active.id === 'lava' ? 1 : 0) - ev.lava) * kf;
  setAtmosphere(ev.fog, ev.dark, ev.lava);
  updateStrikes(dt);
  if (!save.events || game.state !== 'playing' || game.phase !== 'fight') return;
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
        if (bot.onGround && bot.feet < 0.3) hurtBot(6, 'The floor');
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
  if (game.phase !== 'fight' || !arena.movers.length) return;
  if (!shiftS.moving) {
    shiftS.next -= dt;
    if (shiftS.next > 0) return;
    shiftS.moving = true;
    const onMover = (b) => b.mover;
    if (player.inPortal && player.inPortal.box && player.inPortal.box.mover) ejectPlayer();
    myPortals.closeOn(onMover); botPortals.closeOn(onMover);
    announce('Arena shift', arena.name, 1.6);
    feed('The arena is <b>shifting</b>', 'evt');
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
  loadArena((game.round - 1) % ARENA_COUNT);
  buildPads();
  bot.rebuild();
  resetShift();
  rl.on = false;
  rec.frames.length = 0; rec.fx.length = 0;
  player.pos.set(arena.spawn.player[0], HY + 0.01, arena.spawn.player[1]);
  player.vel.set(0, 0, 0);
  player.yaw = 0; player.pitch = 0; player.roll = 0; player.hp = 100; player.inPortal = null;
  player.fx.quad = player.fx.haste = player.fx.shield = 0;
  player.jet.fuel = 1; player.punchT = 0;
  bot.diff = DIFFICULTY[save.difficulty];
  bot.reset(arena.spawn.bot[0], arena.spawn.bot[1], STYLES[game.botStyle]);
  Object.assign(game, { ...freshAmmo(), fireCd: 0, firing: false, nextPortal: 0, hurt: 0, hurtFrom: null });
  setWeapon(0, true);
  announce(`Round ${game.round}`, `${arena.name} · first to ${save.target}`, 1.2);
}
function showScreen(name) {
  for (const id of ['gate', 'menu', 'over', 'pause']) $(id).classList.toggle('hidden', id !== name);
  $('hud').classList.toggle('hidden', name !== 'hud' && name !== 'pause');
}
function startMatch() {
  initAudio();
  sfx.uiStart();
  stats = newStats();
  Object.assign(game, { you: 0, bot: 0, round: 0, state: 'playing' });
  $('feed').innerHTML = '';
  $('n-you').textContent = save.name;
  const styles = Object.keys(STYLES);
  game.botStyle = save.style === 'random' ? styles[Math.floor(Math.random() * styles.length)] : save.style;
  $('diff-tag').textContent = `${STYLES[game.botStyle].name} · ${save.difficulty}`;
  myPortals.clear();
  padGroup.visible = true;
  music.set('fight');
  showScreen('hud');
  startRound();
  lock();
}
function endRound(won, viaPortal, weaponName) {
  if (game.phase !== 'fight') return;
  game.phase = 'roundEnd'; game.phaseT = 1.3;
  game.firing = false;
  rl.on = false;
  // Keep the last seconds for the replay.
  rec.frames.push(snapshot());
  replay.data = { frames: rec.frames.slice(), fx: rec.fx.slice(), victim: won ? 'bot' : 'player', tEnd: game.time };
  resetEvents();
  const me = `<b class="you">${esc(save.name)}</b>`, them = '<b class="bot">Bot</b>';
  feed(`${won ? me : them} <i>${esc(weaponName)}${viaPortal ? ' · portal' : ''}</i> ${won ? them : me}`, 'kill');
  if (won) {
    game.you++;
    sfx.roundWon();
    announce('Round won', viaPortal ? 'Portal kill' : `${game.you} – ${game.bot}`, 1.3);
  } else {
    game.bot++;
    sfx.death();
    announce('Round lost', `${game.you} – ${game.bot}`, 1.3);
  }
}
function afterRound() {
  if (game.you >= save.target || game.bot >= save.target) endMatch();
  else startRound();
}
function endMatch() {
  const won = game.you > game.bot;
  game.state = 'over';
  if (won) { sfx.win(); save.wins++; } else save.losses++;
  persist();
  refreshProfile();
  $('over').classList.toggle('won', won);
  $('over-title').textContent = won ? 'Victory' : 'Defeat';
  $('final').innerHTML = `<span class="you">${game.you}</span><i>:</i><span class="bot">${game.bot}</span>`;
  $('final-sub').textContent = `Portal Duel · ${save.difficulty} bot · ${game.round} ${game.round === 1 ? 'round' : 'rounds'}`;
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
  game.state = 'menu';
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
      announce('Fight', '', 0.9);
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
    if (!game.sudden && game.roundTime > 80) {
      game.sudden = true;
      player.hp = Math.min(player.hp, 1); bot.hp = Math.min(bot.hp, 1);
      player.fx.shield = 0; bot.fx.shield = 0;
      announce('Sudden death', 'The next hit wins', 2);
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
  bot.mesh.visible = false;
  padGroup.visible = false;
  clearGrenades();
  clearStrikes();
  resetEvents();
  botPortals.clear();
  myPortals.clear();
  if (arena.index !== 0 || arena.shift !== 0) { loadArena(0); buildPads(); bot.rebuild(); }
  // Two portals on the pillars behind the character, as a backdrop.
  myPortals.clear();
  myPortals.tryPlace(0, new THREE.Vector3(-9, 1.6, 0), new THREE.Vector3(0, 0, -1));
  myPortals.tryPlace(1, new THREE.Vector3(9, 1.6, 0), new THREE.Vector3(0, 0, -1));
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
  // A little hop every few seconds.
  const hop = Math.max(0, Math.sin(game.time * 2.2)) ** 6 * 0.16;
  avatar.position.set(LOBBY.x, LOBBY.y + hop, LOBBY.z);
  animateFighter(avatar, game.time, game.time * 4, hop > 0.01 ? 0.5 : 0);
  avatar.userData.arms[0].rotation.z = -0.5 - Math.max(0, Math.sin(game.time * 0.7)) ** 8 * 1.9; // a wave now and then
  avatar.rotation.y = Math.PI + (locker ? game.time * 0.6 : -0.3 * side + Math.sin(game.time * 0.5) * 0.22);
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
const OPTION_VALUES = { difficulty: Object.keys(DIFFICULTY), style: ['random', ...Object.keys(STYLES)], target: [3, 5, 7], events: [true, false], invertY: [true, false] };
function refreshProfile() {
  $('prof-name').textContent = save.name;
  $('plate-name').textContent = save.name;
  $('prof-rec').textContent = `${save.wins} W · ${save.losses} L`;
  $('play-sub').textContent = `Portal Duel · ${save.difficulty} · first to ${save.target}`;
}
function setOption(key, raw) {
  const v = OPTION_VALUES[key].find((x) => String(x) === String(raw));
  if (v === undefined) return;
  save[key] = v;
  document.querySelectorAll(`.opt[data-k="${key}"]`).forEach((b) => b.classList.toggle('on', b.dataset.v === String(v)));
  persist();
  refreshProfile();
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
$('start').addEventListener('click', startMatch);
$('retry').addEventListener('click', startMatch);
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
window.addEventListener('keydown', (e) => {
  if (e.target === $('name')) return;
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
  else if (e.code === 'KeyV') toggleFists();
  else if (/^Digit[1-5]$/.test(e.code)) setWeapon(Number(e.code[5]) - 1);
  if (e.code === 'Space' || e.code === 'Tab') e.preventDefault();
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });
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
  if (e.button === 2) placePortal(game.nextPortal, false);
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
  showScreen('pause');
}
if (isTouch) {
  const layer = $('touch');
  const opts = { passive: false };
  layer.addEventListener('touchstart', (e) => {
    if (e.cancelable) e.preventDefault();
    if (game.state !== 'playing') return;
    if (game.phase === 'replay') { finishReplay(); return; }
    for (const t of e.changedTouches) {
      // The gun / fists selector can be tapped directly.
      const inside = (id) => { const r = $(id).getBoundingClientRect(); return t.clientX >= r.left && t.clientX <= r.right && t.clientY >= r.top - 6 && t.clientY <= r.bottom + 6; };
      if (inside('st-fist')) { if (!game.fists) toggleFists(); continue; }
      if (inside('st-gun')) { if (game.fists) toggleFists(); continue; }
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
        const k = 0.006 * save.sens;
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
// Puts the gun away and the fists up, or back. While the fists are up the
// fire button punches; picking any weapon brings the gun back.
function toggleFists() {
  if (game.state !== 'playing' || game.phase === 'replay') return;
  if (game.fists) { setWeapon(game.weapon); return; }
  rl.on = false;
  game.fists = true;
  game.swapT = 0.3;
  game.fireCd = Math.max(game.fireCd, 0.25);
  views.forEach((m) => { m.visible = false; });
  fists.group.visible = true;
  sfx.swap();
}
function cycleWeapon(step) {
  if (game.fists) { setWeapon(game.weapon); return; }
  let i = game.weapon;
  do { i = (i + step + WEAPONS.length) % WEAPONS.length; } while (!game.owned[i]);
  if (i !== game.weapon) setWeapon(i);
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
    // Guard pose: hands up and turned inwards. The punching one drives forward and to the middle.
    // The forearms come up from below the screen, so the hands tilt back.
    hand.position.set(-0.17 + side * 0.2 - side * j * 0.13, 0.02 + j * 0.05, -0.16 - j * 0.42);
    hand.rotation.set(0.75 - j * 0.6, side * -0.22 + side * j * 0.2, side * -0.25);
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
  stats.shots++;
  camera.updateMatrixWorld();
  const { origin, dir } = aim();
  const to = bot.pos.clone().sub(origin);
  const d = to.length();
  to.normalize();
  if (!bot.alive || d > MELEE.range || to.dot(dir) < 0.5 || rayBoxes(origin, to, d, true)) return;
  stats.hits++;
  sfx.punch();
  burst(bot.pos.clone().addScaledVector(to, -0.5), 0xffffff, 16, 5);
  bot.vel.addScaledVector(to, 7);
  hitMarker(hurtBot(MELEE.dmg * (player.fx.quad > 0 ? 2 : 1), MELEE.name));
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
  sfx[w.snd]();
  muzzle.color.set(w.color); muzzle.intensity = 40;
  camera.updateMatrixWorld();
  const { origin, dir } = aim();
  if (w.grenade) {
    launchGrenade(origin, dir, 'player');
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
        burst(r.point, 0xff5a4a, w.rail ? 24 : 5, 3);
        if (game.phase === 'fight') {
          const dmg = w.dmg * (player.fx.quad > 0 ? 2 : 1);
          stats.dealt += Math.min(dmg, Math.max(0, bot.hp));
          if (bot.damage(dmg)) killed = true;
        }
      } else if (r.point && r.wall) {
        burst(r.point, w.color, w.rail ? 14 : 3, 2);
      }
    }
    if (hitAny) { stats.hits++; hitMarker(killed); }
    if (killed) endRound(true, via, w.name);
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
  burst(g.pos, 0xffc66b, 40, 5);
  sfx.boom();
  if (game.phase !== 'fight') return;
  const mine = g.owner === 'player';
  const db = g.pos.distanceTo(bot.pos);
  if (mine && bot.alive && db < BLAST) {
    const dmg = (WEAPONS[weaponIndex('launcher')].dmg * (1 - db / BLAST) + 12) * (player.fx.quad > 0 ? 2 : 1);
    stats.hits++;
    const killed = hurtBot(dmg, 'Grenade launcher', g.via);
    hitMarker(killed);
    if (killed) return;
  }
  const dp = g.pos.distanceTo(player.pos);
  if (dp < BLAST) {
    const f = 1 - dp / BLAST;
    // The blast also throws the player, which doubles as a jump boost.
    const push = player.pos.clone().sub(g.pos);
    push.y += 0.6;
    player.vel.addScaledVector(push.normalize(), 13 * f);
    player.onGround = false;
    hurtPlayer(mine ? 32 * f : (70 * f + 8) * bot.diff.dmg * (bot.fx.quad > 0 ? 2 : 1), g.pos, 'Grenade launcher');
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
    const target = g.owner === 'player' ? (bot.alive ? bot.pos : null) : player.pos;
    if (g.fuse <= 0 || (target && g.pos.distanceTo(target) < 1.0)) explode(g);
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
    stats.portals++;
    sfx.portal(index);
    burst(res.point, color, 22, 4);
    game.nextPortal = 1 - index;
  } else {
    sfx.portalFail();
    toast(res.reason, 0.9);
  }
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
  // Leaving a floor portal: enough upward speed to clear the opening.
  if (D.horizontal && D.normal.y > 0 && v.y < 9) v.y = 9;
  player.onGround = false;
  stats.trips++;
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
  // Running with the gun put away is a little faster.
  const speed = (keys.ShiftLeft || keys.ShiftRight ? 10.5 : (stick.active ? 9 : 7)) * (player.fx.haste > 0 ? 1.35 : 1) * (game.fists ? 1.12 : 1);
  const v = player.vel;
  const wasGround = player.onGround, fall = v.y;
  player.airT = player.onGround ? 0 : player.airT + dt;
  player.fx.quad = Math.max(0, player.fx.quad - dt); player.fx.haste = Math.max(0, player.fx.haste - dt);
  if (player.onGround) {
    const k = 1 - Math.exp(-(env.ice ? 1.3 : 12) * dt);
    v.x += (wx * speed - v.x) * k; v.z += (wz * speed - v.z) * k;
    if (keys.Space && !frozen) { v.y = 8.2; player.onGround = false; sfx.jump(); }
  } else if (wl > 0) {
    // Momentum is kept in the air (useful when leaving a portal).
    const k = 1 - Math.exp(-2.2 * dt);
    v.x += (wx * speed - v.x) * k; v.z += (wz * speed - v.z) * k;
  }
  // Jetpack: keep the jump button held once in the air. Fuel comes back by itself.
  if (jetpack(player.jet, keys.Space && !frozen && player.airT > 0.16, dt)) {
    v.y = Math.min(v.y + 34 * dt, 5.5);
    player.jetSnd -= dt;
    if (player.jetSnd <= 0) { player.jetSnd = 0.08; sfx.jet(); }
    burst(_t1.set(player.pos.x, player.pos.y - 0.7, player.pos.z), 0xffc23b, 1, 2);
  }
  v.y = Math.max(-40, v.y - env.gravity * dt);
  if (player.pos.y > 8 && v.y > 0) v.y = 0; // nobody flies over the outer walls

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
  player.onGround = false;
  depenetrate(player, exempt);
  moveAxis(player, 'x', v.x * dt, exempt);
  moveAxis(player, 'z', v.z * dt, exempt);
  moveAxis(player, 'y', v.y * dt, exempt);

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
    if (!wasGround && fall < -7) sfx.land();
    player.stride += Math.hypot(v.x, v.z) * dt;
    if (player.stride > 2.15) { player.stride = 0; sfx.step(); }
  }
  if (player.pos.y < -20) { player.pos.set(arena.spawn.player[0], HY + 0.01, arena.spawn.player[1]); v.set(0, 0, 0); player.inPortal = null; }
}

function syncCamera() {
  camera.position.set(player.pos.x, player.pos.y + EYE, player.pos.z);
  camera.rotation.set(player.pitch, player.yaw, player.roll);
  avatar.position.set(player.pos.x, player.pos.y + (BODY_Y - HY), player.pos.z);
  avatar.rotation.y = player.yaw;
  avatar.userData.arms[0].rotation.z = -0.5;
  animateFighter(avatar, game.time, player.stride * 2.9, player.onGround ? Math.min(1, Math.hypot(player.vel.x, player.vel.z) / 5) : 0);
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
    updateFlow(dt);
  }
  rec.on = playing && game.phase === 'fight';
  lobbyLight.intensity = 0;
  if (playing && game.phase === 'replay') {
    updateReplay(dt);
  } else if (playing) {
    updateEvents(dt);
    updateShift(dt);
    updateReload(dt);
    player.punchCd -= dt;
    updatePlayer(dt);
    syncCamera();
    if (game.firing && game.phase !== 'countdown' && player.hp > 0) fire();
    poseGun(dt);
    bot.update(dt);
    updateGrenades(dt);
    updatePads(dt);
    if (game.phase === 'fight') {
      recordFrame();
      // Low health: heartbeat and a more urgent music layer.
      const low = player.hp <= 30;
      music.set(low ? 'tense' : 'fight');
      game.beat -= dt;
      if (low && game.beat <= 0) { game.beat = 0.85; sfx.heartbeat(); }
    }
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
  renderer.shadowMap.needsUpdate = true;
  portalRenderer.update(game.time);
  portalRenderer.render(renderer, scene, camera,
    () => { avatar.visible = inReplay ? bodyHere : true; gun.visible = false; },
    () => {});
  avatar.visible = bodyHere;
  gun.visible = inGame && !inReplay;
  renderer.render(scene, camera);
}

// Hooks for automated tests.
window.__game = {
  renderer, isTouch, stick, game, save, env, ev, rl, EVENTS, WEAPONS, replay, player, bot, myPortals, botPortals, camera, grenades, arena, shiftS, strikes,
  get pads() { return pads; }, toggleFists, loadArena, buildPads,
  step, startMatch, placePortal, keys, fire, reload, setWeapon, applyEvent, stats: () => stats,
};

paintAvatar();
enterLobby();
frame();
