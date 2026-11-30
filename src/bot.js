import * as THREE from 'three';
import { boxes, ARENA, rayBoxes } from './world.js';
import { PH, LINKED } from './portals.js';
import { sfx } from './audio.js';
import { WEAPONS, weaponIndex, buildWeapon, newInventory } from './weapons.js';
import { HX, HY, moveAxis, depenetrate, jetpack } from './physics.js';

const N = ARENA * 2; // 1 m cells
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const JUMP = 1.25; // highest step a plain jump clears
const CLIMB = 3.5; // highest step the jetpack is used for
export const BODY_Y = 0.86; // body centre height when standing

// Difficulty: how well it shoots. `dmg` scales the damage of its weapons.
export const DIFFICULTY = {
  easy: { aim: 0.06, react: 0.75, dmg: 0.45, speed: 5.0, burst: 3, portalCd: 16 },
  normal: { aim: 0.036, react: 0.45, dmg: 0.65, speed: 6.2, burst: 4, portalCd: 11 },
  hard: { aim: 0.02, react: 0.25, dmg: 0.85, speed: 7.0, burst: 6, portalCd: 8 },
};
// Style: how it likes to fight. `near`/`far` is the range it tries to keep,
// `likes` the order it goes for weapons, `portal` scales how often it flanks.
export const STYLES = {
  rusher: { name: 'Rusher', near: 3.5, far: 8, speed: 1.12, aim: 1.15, portal: 1.2, hops: 0.5, likes: ['shotgun', 'rifle', 'launcher', 'rail'] },
  sniper: { name: 'Sniper', near: 15, far: 26, speed: 0.95, aim: 0.72, portal: 1.5, hops: 0.1, likes: ['rail', 'rifle', 'launcher', 'shotgun'] },
  trickster: { name: 'Trickster', near: 7, far: 15, speed: 1.0, aim: 1.0, portal: 0.4, hops: 0.3, likes: ['launcher', 'rifle', 'shotgun', 'rail'] },
};

const _a = new THREE.Vector3(), _b = new THREE.Vector3();

// Ray against a fighter (the ball body plus a small sphere for the feet).
// Returns distance or null.
export function rayFighter(o, d, maxT, pos) {
  let best = null;
  for (const [dy, r] of [[-0.1, 0.6], [-0.6, 0.3]]) {
    _a.set(pos.x - o.x, pos.y + dy - o.y, pos.z - o.z);
    const proj = _a.dot(d);
    if (proj < 0) continue;
    const d2 = _a.lengthSq() - proj * proj;
    if (d2 > r * r) continue;
    const t = proj - Math.sqrt(r * r - d2);
    if (t >= 0 && t < maxT && (best === null || t < best)) best = t;
  }
  return best;
}

// The fighters: a round little creature with long ears, huge sparkly eyes, a
// cat smile, a scarf and a puff of a tail. The player's has soft bunny ears
// and a glowing sprout on its head; the bot is the grumpy cousin, with
// pointed ears, a fang and a spiky tail.
// Local -Z is forward. userData.body / glow / trim are the materials to
// recolour; userData.mount is where the held weapon hangs.
export function makeFighter(bodyColor, glowColor, mood = 'happy') {
  const grumpy = mood === 'grumpy';
  const g = new THREE.Group();
  const body = new THREE.MeshLambertMaterial({ color: bodyColor, emissive: glowColor, emissiveIntensity: 0.08 });
  const trim = new THREE.MeshLambertMaterial({ color: glowColor });
  const glow = new THREE.MeshBasicMaterial({ color: glowColor });
  const cream = new THREE.MeshLambertMaterial({ color: 0xfff3e2 });
  const ink = new THREE.MeshBasicMaterial({ color: 0x14121c });
  const white = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const pink = new THREE.MeshBasicMaterial({ color: 0xff9bb8 });
  const ball = (r, x, y, z, m, sx = 1, sy = 1, sz = 1, parent = g) => {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, 22, 16), m);
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    parent.add(mesh);
    return mesh;
  };
  // Everything that squashes and stretches together lives in `torso`.
  const torso = new THREE.Group();
  g.add(torso);
  ball(0.56, 0, -0.12, 0, body, 1, 0.95, 0.97, torso);
  ball(0.34, 0, -0.33, -0.3, cream, 1, 0.8, 0.6, torso); // tummy
  // Face
  const eyes = [];
  for (const sx of [-1, 1]) {
    const eye = new THREE.Group();
    eye.position.set(sx * 0.21, 0.02, -0.485);
    eye.rotation.y = sx * -0.38;
    torso.add(eye);
    ball(0.125, 0, 0, 0, ink, 1, 1.32, 0.5, eye);
    ball(0.052, sx * -0.035, 0.07, -0.05, white, 1, 1, 0.5, eye); // big sparkle
    ball(0.024, sx * 0.045, -0.07, -0.055, white, 1, 1, 0.5, eye); // small sparkle
    ball(0.016, sx * -0.05, -0.1, -0.055, white, 1, 1, 0.5, eye);
    eyes.push(eye);
    ball(0.085, sx * 0.37, -0.17, -0.39, pink, 1, 0.6, 0.35, torso).rotation.y = sx * -0.75; // blush
    if (grumpy) {
      const brow = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.05, 0.04), ink);
      brow.position.set(sx * 0.2, 0.2, -0.5);
      brow.rotation.set(0, sx * -0.38, sx * 0.5);
      torso.add(brow);
    }
  }
  ball(0.022, 0, -0.105, -0.555, pink, 1.2, 0.8, 0.6, torso); // nose
  // Mouth: two little arcs side by side make a cat smile; flipped, a pout.
  for (const sx of [-1, 1]) {
    const arc = new THREE.Mesh(new THREE.TorusGeometry(0.036, 0.011, 6, 14, Math.PI), ink);
    arc.position.set(sx * 0.036, grumpy ? -0.2 : -0.145, -0.548);
    arc.rotation.z = grumpy ? 0 : Math.PI;
    torso.add(arc);
  }
  if (grumpy) {
    const fang = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.06, 6), white);
    fang.position.set(0.07, -0.19, -0.54);
    fang.rotation.x = Math.PI;
    torso.add(fang);
  }
  // Ears, on pivots so they can flop about.
  const ears = [];
  for (const sx of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(sx * 0.22, 0.34, 0.03);
    pivot.rotation.z = sx * (grumpy ? -0.5 : -0.24);
    torso.add(pivot);
    if (grumpy) {
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.4, 12), body);
      ear.position.y = 0.2;
      const inner = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.26, 10), ink);
      inner.position.set(0, 0.17, -0.065);
      pivot.add(ear, inner);
    } else {
      const ear = new THREE.Mesh(new THREE.CapsuleGeometry(0.095, 0.36, 6, 12), body);
      ear.position.y = 0.26;
      const inner = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.28, 4, 10), pink);
      inner.position.set(0, 0.26, -0.062);
      pivot.add(ear, inner);
    }
    ears.push(pivot);
  }
  if (!grumpy) {
    // a glowing sprout between the ears
    const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.02, 0.16, 6), ink);
    stalk.position.set(0, 0.47, 0.02);
    torso.add(stalk);
    ball(0.06, -0.055, 0.58, 0.02, glow, 1.3, 0.55, 0.8, torso).rotation.z = 0.5;
    ball(0.06, 0.055, 0.58, 0.02, glow, 1.3, 0.55, 0.8, torso).rotation.z = -0.5;
  }
  // Scarf, with a knot and two tails hanging to one side.
  const scarf = new THREE.Mesh(new THREE.TorusGeometry(0.485, 0.075, 8, 28), trim);
  scarf.rotation.x = Math.PI / 2;
  scarf.position.y = -0.36;
  torso.add(scarf);
  ball(0.09, 0.3, -0.38, -0.4, trim, 1, 1, 1, torso);
  for (const [dx, rz] of [[0.02, 0.25], [0.11, -0.2]]) {
    const end = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.24, 0.035), trim);
    end.position.set(0.3 + dx, -0.52, -0.42);
    end.rotation.z = rz;
    torso.add(end);
  }
  // Tail, and a small jetpack on the back.
  const tail = grumpy
    ? new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.34, 8), trim)
    : new THREE.Mesh(new THREE.SphereGeometry(0.15, 14, 10), cream);
  tail.position.set(0, -0.42, 0.55);
  if (grumpy) tail.rotation.x = -1.9;
  torso.add(tail);
  const pack = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.26, 0.14), trim);
  pack.position.set(0, -0.02, 0.55);
  torso.add(pack);
  // Legs and arms hang from pivots so they can swing.
  const limb = (x, y, z, len, handR, footShape) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, z);
    g.add(pivot);
    const seg = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, len, 8), body);
    seg.position.y = -len / 2;
    pivot.add(seg);
    if (footShape) ball(handR, 0, -len - 0.03, -0.05, trim, 1, 0.68, 1.4, pivot);
    else ball(handR, 0, -len - 0.04, 0, cream, 1, 1, 1, pivot);
    return pivot;
  };
  const legs = [limb(-0.2, -0.55, 0, 0.16, 0.14, true), limb(0.2, -0.55, 0, 0.16, 0.14, true)];
  const arms = [limb(-0.5, -0.06, -0.02, 0.15, 0.105, false), limb(0.5, -0.06, -0.02, 0.15, 0.105, false)];
  arms[0].rotation.z = -0.5;
  arms[1].rotation.set(-1.25, 0, 0.35); // the right arm reaches forward to hold the weapon
  const mount = new THREE.Group();
  mount.position.set(0.47, -0.2, -0.36);
  mount.scale.setScalar(0.85);
  g.add(mount);
  g.userData = { body, glow, trim, mount, legs, arms, eyes, ears, tail, torso, grumpy };
  return g;
}
// Idle breathing and blinking, floppy ears, and swinging limbs while moving.
// `stride` advances with distance walked; `moving` is 0..1.
export function animateFighter(f, time, stride = 0, moving = 0) {
  const u = f.userData;
  const swing = Math.sin(stride) * 0.9 * moving;
  u.legs[0].rotation.x = swing;
  u.legs[1].rotation.x = -swing;
  u.arms[0].rotation.x = -swing * 0.8;
  const breathe = Math.sin(time * 3) * 0.02 + Math.abs(Math.sin(stride)) * 0.04 * moving;
  u.torso.scale.set(1 - breathe * 0.6, 1 + breathe, 1 - breathe * 0.6);
  u.torso.position.y = Math.abs(Math.sin(stride)) * 0.05 * moving;
  const blink = (time % 3.3) < 0.13 ? 0.12 : 1;
  for (const e of u.eyes) e.scale.y = blink;
  // Ears trail behind when running and twitch now and then when still.
  const twitch = Math.max(0, Math.sin(time * 1.3)) ** 12 * 0.25;
  u.ears[0].rotation.x = 0.5 * moving + Math.sin(stride * 2) * 0.12 * moving + twitch;
  u.ears[1].rotation.x = 0.5 * moving + Math.sin(stride * 2 + 1) * 0.12 * moving + Math.sin(time * 0.9) * 0.04;
  if (!u.grumpy) u.tail.scale.setScalar(1 + Math.sin(time * 6) * 0.06);
  else u.tail.rotation.z = Math.sin(time * 5) * 0.3;
}
// Puts a weapon model in the fighter's hands (replacing the previous one).
export function holdWeapon(fighter, model) {
  const m = fighter.userData.mount;
  while (m.children.length) m.remove(m.children[0]);
  m.add(model);
}

// The opponent. It has the same body, physics, jetpack, inventory and buffs
// as the player and has to collect its weapons from the pads too.
export class Bot {
  // ctx: { scene, player, pair, env, pads(), trace(o, d), tracer(a, b, color), burst(pos, color, n),
  //        damagePlayer(n, from, weaponName), grenade(origin, dir), beforePortals(), canAct() }
  constructor(ctx) {
    this.ctx = ctx;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.onGround = false;
    this.yaw = 0;
    this.hp = 100;
    this.alive = true;
    this.diff = DIFFICULTY.normal;
    this.style = STYLES.trickster;
    this.mesh = makeFighter(0xe5503f, 0xffc23b, 'grumpy');
    this.models = {};
    this.shotT = -99; // time of the last shot, for the radar
    ctx.scene.add(this.mesh);
    this.h = new Float32Array(N * N); // height of the ground in each cell
    this.dist = new Int32Array(N * N);
    this.next = new Int32Array(N * N);
    this.via = new Array(N * N).fill(null);
    this.rebuild();
    this.reset(0, -22);
  }

  // Height map of the arena: for each cell, the top of whatever stands on the
  // floor there (walls are just very tall steps). Call after the level changes.
  rebuild() {
    const h = this.h;
    for (let iz = 0; iz < N; iz++) for (let ix = 0; ix < N; ix++) {
      const cx = ix - ARENA + 0.5, cz = iz - ARENA + 0.5;
      let top = 0;
      for (const b of boxes) {
        if (b.floor || b.min.y > 0.05 || b.max.y <= top) continue;
        // Walls get a margin so the body keeps clear of them; anything it can
        // stand on keeps its true outline, so a step up really leads onto it.
        const m = b.max.y > 4.2 ? 0.45 : 0;
        if (cx > b.min.x - m && cx < b.max.x + m && cz > b.min.z - m && cz < b.max.z + m) top = b.max.y;
      }
      h[iz * N + ix] = top;
    }
  }

  reset(x, z, style = this.style) {
    this.style = style;
    this.pos.set(x, HY + 0.01, z);
    this.vel.set(0, 0, 0);
    this.onGround = false;
    this.yaw = Math.PI; // facing +Z
    this.hp = 100; this.alive = true;
    this.mesh.visible = true;
    this.inv = newInventory();
    this.fx = { quad: 0, haste: 0, shield: 0 };
    this.jet = { fuel: 1, rest: 0 };
    this.goal = { type: 'player', x, z };
    this.hop = null; this.hopCd = 0;
    this.flowTimer = 0; this.losCd = 0;
    this.aim = null; this.seen = 0; this.los = false;
    this.burstLeft = 0; this.shotCd = 0; this.pause = 0.5; this.reloadT = 0; this.swapCd = 0; this.meleeCd = 0;
    this.strafe = Math.random() < 0.5 ? -1 : 1; this.strafeT = 1;
    this.portalCd = 3 + Math.random() * 3;
    this.flash = 0; this.walk = 0; this.stuck = 0; this.hopT = 1;
    this.climbing = false; this.jetGo = true;
    this.lastPos = this.pos.clone();
    this._hold(0);
  }

  _hold(i) {
    const id = WEAPONS[i].id;
    if (!this.models[id]) this.models[id] = buildWeapon(id);
    holdWeapon(this.mesh, this.models[id]);
    this.inv.weapon = i;
  }

  eye(out) { return out.set(this.pos.x, this.pos.y + 0.1, this.pos.z); }
  get feet() { return this.pos.y - HY; }

  cellOf(x, z) {
    const ix = Math.min(N - 1, Math.max(0, Math.floor(x + ARENA)));
    const iz = Math.min(N - 1, Math.max(0, Math.floor(z + ARENA)));
    return iz * N + ix;
  }

  // Nearest cell that is not a wall.
  nearestFree(x, z) {
    const c = this.cellOf(x, z);
    if (this.h[c] < 6.5) return c;
    const ix = c % N, iz = (c / N) | 0;
    for (let r = 1; r < 8; r++) {
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        const nx = ix + dx, nz = iz + dz;
        if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
        if (this.h[nz * N + nx] < 6.5) return nz * N + nx;
      }
    }
    return c;
  }

  // Flow field (BFS) towards a point. A step up is allowed if a jump or the
  // jetpack can make it; any drop is fine. Linked wall portals at floor
  // level, whoever owns them, count as shortcuts.
  computeFlow(gx, gz) {
    const { dist, next, via, h } = this;
    dist.fill(-1); next.fill(-1); via.fill(null);
    const links = [];
    for (const P of LINKED) {
      if (P.index !== 0) continue;
      const D = P.other;
      if (P.horizontal || D.horizontal) continue; // it only walks through wall portals
      const a = this.cellOf(P.center.x + P.normal.x * 1.6, P.center.z + P.normal.z * 1.6);
      const b = this.cellOf(D.center.x + D.normal.x * 1.6, D.center.z + D.normal.z * 1.6);
      if (Math.abs(P.center.y - PH / 2 - h[a]) > 0.5 || Math.abs(D.center.y - PH / 2 - h[b]) > 0.5) continue;
      links.push([a, b, P, D]);
    }
    const start = this.nearestFree(gx, gz);
    const queue = [start];
    dist[start] = 0; next[start] = start;
    for (let qi = 0; qi < queue.length; qi++) {
      const c = queue[qi], ix = c % N, iz = (c / N) | 0;
      for (const [dx, dz] of DIRS) {
        const nx = ix + dx, nz = iz + dz;
        if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
        const n = nz * N + nx;
        if (dist[n] >= 0 || h[c] - h[n] > CLIMB) continue; // stepping n -> c
        if (dx && dz && (h[iz * N + nx] - h[n] > CLIMB || h[nz * N + ix] - h[n] > CLIMB)) continue;
        dist[n] = dist[c] + 1; next[n] = c; queue.push(n);
      }
      for (const [a, b, A, B] of links) {
        if (c === a && dist[b] < 0) { dist[b] = dist[c] + 1; next[b] = c; via[b] = B; queue.push(b); }
        if (c === b && dist[a] < 0) { dist[a] = dist[c] + 1; next[a] = c; via[a] = A; queue.push(a); }
      }
    }
  }

  // Weapons that are worth firing right now.
  _armed(i) { return i === 0 || this.inv.ammo[i] + this.inv.reserve[i] > 0; }

  // Decides where to go: fight the player, or first fetch health, a power-up
  // or a weapon from a pad, or get off the floor while it burns.
  _chooseGoal() {
    const { player, env } = this.ctx;
    const me = this.pos;
    let goal = { type: 'player', x: player.pos.x, z: player.pos.z };
    const pads = this.ctx.pads().filter((p) => p.ready);
    const nearest = (test, max = 99) => {
      let best = null, bd = max;
      for (const p of pads) {
        if (!test(p)) continue;
        const d = Math.hypot(p.x - me.x, p.z - me.z);
        if (d < bd) { bd = d; best = p; }
      }
      return best;
    };
    const good = WEAPONS.filter((w, i) => i > 0 && this.inv.owned[i] && this._armed(i)).length;
    let pad = null;
    if (env.lava) {
      // Anywhere a step above the floor will do.
      if (this.feet > 0.6 && this.onGround) return { type: 'hold', x: me.x, z: me.z };
      let best = -1, bd = 1e9;
      for (let c = 0; c < N * N; c++) {
        if (this.h[c] < 1 || this.h[c] > CLIMB) continue;
        const d = Math.hypot((c % N) - ARENA + 0.5 - me.x, ((c / N) | 0) - ARENA + 0.5 - me.z);
        if (d < bd) { bd = d; best = c; }
      }
      if (best >= 0) return { type: 'safe', x: (best % N) - ARENA + 0.5, z: ((best / N) | 0) - ARENA + 0.5, y: this.h[best] };
    }
    if (this.hp <= 45) pad = nearest((p) => p.kind === 'health');
    if (!pad) pad = nearest((p) => p.kind === 'power', 22);
    if (!pad) {
      const wanted = (p) => {
        const i = weaponIndex(p.kind);
        return i > 0 && (!this.inv.owned[i] || this.inv.ammo[i] + this.inv.reserve[i] < WEAPONS[i].mag);
      };
      if (good === 0) {
        // Unarmed: the favourite weapon if it is not much farther than the closest one.
        const close = nearest(wanted);
        const fav = nearest((p) => wanted(p) && p.kind === this.style.likes[0]);
        if (close && fav) pad = Math.hypot(fav.x - me.x, fav.z - me.z) < Math.hypot(close.x - me.x, close.z - me.z) + 14 ? fav : close;
        else pad = close;
      } else if (good < 3) pad = nearest(wanted, this.los ? 9 : 16);
    }
    if (pad) goal = { type: 'pad', x: pad.x, z: pad.z, y: pad.y };
    return goal;
  }

  // Picks the best weapon it carries for the current range.
  _pickWeapon(dist) {
    if (this.swapCd > 0 || this.reloadT > 0) return;
    let best = 0, bs = -1;
    for (let i = 0; i < WEAPONS.length; i++) {
      if (!this.inv.owned[i] || !this._armed(i)) continue;
      const id = WEAPONS[i].id;
      let s = 1;
      if (id === 'rifle') s = 3;
      else if (id === 'shotgun') s = dist < 8 ? 5 : 0.4;
      else if (id === 'launcher') s = dist > 6 && dist < 20 ? 3.4 : 0.3;
      else if (id === 'rail') s = dist > 11 ? 5 : 1.8;
      const like = this.style.likes.indexOf(id);
      if (like >= 0) s += (3 - like) * 0.5;
      if (s > bs) { bs = s; best = i; }
    }
    if (best !== this.inv.weapon) {
      this._hold(best);
      this.swapCd = 1.2; this.shotCd = 0.45; this.burstLeft = 0;
    }
  }

  _startHop(P) {
    this.hop = { P, ver: P.pair.version, phase: 0, n0: P.normal.clone(), c0: P.center.clone() };
  }

  // Looks for the player directly, then through each linked portal.
  _perceive() {
    const player = this.ctx.player;
    const eye = this.eye(_a).clone();
    const to = _b.subVectors(player.pos, eye);
    const d = to.length();
    to.multiplyScalar(1 / (d || 1));
    const sight = this.ctx.env.sight;
    this.los = d < sight && !rayBoxes(eye, to, d, true);
    if (this.los) { this.aim = player.pos.clone(); return; }
    this.aim = null;
    for (const P of LINKED) {
      // Where the player appears to be when seen through portal P.
      const image = player.pos.clone().applyMatrix4(P.other.toOther);
      const dir = image.clone().sub(eye).normalize();
      const r = this.ctx.trace(eye, dir);
      if (r.hit && r.via && image.distanceTo(eye) < sight * 1.5) { this.aim = image; return; }
    }
  }

  // Opens a portal near the player and one next to itself, then walks through.
  _tryFlank() {
    const { player, pair } = this.ctx;
    const eye = this.eye(new THREE.Vector3());
    const base = Math.atan2(player.pos.x - eye.x, player.pos.z - eye.z);
    this.ctx.beforePortals();
    let far = null;
    for (let k = 0; k < 12 && !far; k++) {
      const a = base + (Math.random() - 0.5) * 1.7;
      const dir = new THREE.Vector3(Math.sin(a), Math.random() * 0.12, Math.cos(a)).normalize();
      const hit = rayBoxes(eye, dir, 200);
      if (!hit || hit.axis === 1) continue;
      const pt = eye.clone().addScaledVector(dir, hit.t);
      if (pt.distanceTo(player.pos) > 15 || pt.distanceTo(this.pos) < 10) continue;
      const res = pair.tryPlace(1, eye, dir);
      if (res.ok) far = res.point;
    }
    if (!far) return false;
    let near = null;
    const off = Math.random() * 6.28;
    for (let k = 0; k < 12 && !near; k++) {
      const a = off + k * Math.PI / 6;
      const dir = new THREE.Vector3(Math.sin(a), 0, Math.cos(a));
      const hit = rayBoxes(eye, dir, 14);
      if (!hit || hit.axis === 1) continue;
      const res = pair.tryPlace(0, eye, dir);
      if (res.ok) near = res.point;
    }
    const [A, B] = pair.list;
    this.ctx.tracer(eye, far, B.color.getHex());
    this.ctx.burst(far, B.color.getHex(), 20);
    if (!near) return false;
    this.ctx.tracer(eye, near, A.color.getHex());
    this.ctx.burst(near, A.color.getHex(), 20);
    sfx.portal(1);
    if (Math.abs(A.center.y - PH / 2 - this.feet) < 0.5) this._startHop(A);
    return true;
  }

  _shoot(w) {
    const player = this.ctx.player;
    const i = this.inv.weapon;
    this.inv.ammo[i]--;
    this.shotT = performance.now();
    const eye = this.eye(new THREE.Vector3());
    const base = this.aim.clone().sub(eye);
    const range = base.length();
    base.normalize();
    if (w.grenade) {
      base.y += range * 0.013; // lob it
      this.ctx.grenade(eye.addScaledVector(base, 0.7), base.normalize());
      sfx.launch();
      return;
    }
    const speed = Math.hypot(player.vel.x, player.vel.z);
    const sigma = this.diff.aim * this.style.aim * (1 + speed / 8) * this.ctx.env.aimMul;
    const g = () => (Math.random() + Math.random() + Math.random() - 1.5) * 1.15;
    const muzzle = eye.clone().addScaledVector(base, 0.7);
    const dmg = w.dmg * this.diff.dmg * (this.fx.quad > 0 ? 2 : 1);
    for (let p = 0; p < w.pellets; p++) {
      const dir = base.clone();
      const e = sigma + w.spread;
      dir.x += g() * e; dir.y += g() * e; dir.z += g() * e;
      dir.normalize();
      const r = this.ctx.trace(eye, dir);
      r.segs.forEach(([a, b], k) => this.ctx.tracer(k === 0 ? muzzle : a, b, w.rail ? 0xff7de9 : 0xff6a5a, w.rail ? 0.5 : 0.14));
      if (r.hit) this.ctx.damagePlayer(dmg, this.pos, w.name);
      else if (r.point) this.ctx.burst(r.point, 0xff6a5a, 2);
    }
    if (w.id === 'shotgun') sfx.shotgun(); else if (w.rail) sfx.rail(); else sfx.botShot();
  }

  _reloadTime(i) {
    const w = WEAPONS[i];
    if (w.reload.type === 'mag') return w.reload.tEmpty;
    return w.reload.start + w.reload.each * Math.min(w.mag, this.inv.reserve[i]) + w.reload.end;
  }

  // Returns true if this hit knocked it out. A shield soaks damage first.
  damage(n) {
    if (!this.alive) return false;
    if (this.fx.shield > 0) {
      const soak = Math.min(this.fx.shield, n);
      this.fx.shield -= soak; n -= soak;
    }
    this.hp -= n;
    this.flash = 0.12;
    // Getting hit makes it react: break line of fire.
    if (Math.random() < 0.3) { this.strafe *= -1; this.strafeT = 0.8; }
    if (Math.random() < this.style.hops && this.onGround) { this.vel.y = 8.2; this.onGround = false; }
    if (this.hp <= 0) {
      this.alive = false;
      this.mesh.visible = false;
      this.ctx.burst(this.pos, 0xff5a4a, 60);
      sfx.kill();
      return true;
    }
    return false;
  }

  update(dt) {
    const m = this.mesh;
    if (!this.alive) return;
    const { player, env } = this.ctx;
    const active = this.ctx.canAct();
    const inv = this.inv;
    this.hopCd -= dt; this.shotCd -= dt; this.pause -= dt; this.portalCd -= dt; this.swapCd -= dt; this.meleeCd -= dt;
    this.flowTimer -= dt; this.losCd -= dt; this.strafeT -= dt; this.hopT -= dt;
    this.fx.quad = Math.max(0, this.fx.quad - dt); this.fx.haste = Math.max(0, this.fx.haste - dt);
    if (this.flowTimer <= 0) {
      this.flowTimer = 0.25;
      this.goal = this._chooseGoal();
      this.computeFlow(this.goal.x, this.goal.z);
    }
    if (this.losCd <= 0) { this.losCd = 0.12; this._perceive(); }
    this.seen = this.aim ? this.seen + dt : 0;

    // ----- where to go -----
    const feet = this.feet;
    let tx = this.pos.x, tz = this.pos.z, physics = true, needUp = 0;
    let speed = this.diff.speed * this.style.speed * (this.fx.haste > 0 ? 1.35 : 1);
    if (this.hop && (this.hop.ver !== this.hop.P.pair.version || !this.hop.P.pair.linked)) {
      if (this.hop.phase === 1) {
        const z = _a.subVectors(this.pos, this.hop.c0).dot(this.hop.n0);
        if (z < HX + 0.1) this.pos.addScaledVector(this.hop.n0, HX + 0.1 - z);
      }
      this.hop = null;
    }
    const dx0 = player.pos.x - this.pos.x, dz0 = player.pos.z - this.pos.z;
    const dist = Math.hypot(dx0, dz0) || 1;
    const fighting = this.goal.type === 'player' || this.goal.type === 'hold';
    if (active && !this.hop) {
      const c = this.cellOf(this.pos.x, this.pos.z);
      const v = this.via[c];
      if (v && this.hopCd <= 0 && v.pair.linked) {
        this._startHop(v);
      } else if (this.goal.type === 'hold') {
        // staying put on high ground
      } else if (fighting && !this.climbing && this.los && dist < 30 && Math.abs(player.pos.y - this.pos.y) < 2.6) {
        // Fight: circle the player and hold the range this style likes.
        if (this.strafeT <= 0) { this.strafe *= -1; this.strafeT = 0.8 + Math.random() * 1.6; }
        const rad = dist > this.style.far ? 1 : dist < this.style.near ? -1 : 0;
        const nx = dx0 / dist, nz = dz0 / dist;
        let sxm = (-nz * this.strafe + nx * rad * 1.4), szm = (nx * this.strafe + nz * rad * 1.4);
        // Do not circle off the edge of a platform, or into a wall: turn round instead.
        const ahead = this.h[this.cellOf(this.pos.x + sxm * 1.3, this.pos.z + szm * 1.3)];
        if (ahead < feet - 1 || ahead > feet + JUMP) {
          this.strafe *= -1; this.strafeT = 0.6 + Math.random();
          sxm = -nz * this.strafe; szm = nx * this.strafe;
          const side = this.h[this.cellOf(this.pos.x + sxm * 1.3, this.pos.z + szm * 1.3)];
          if (side < feet - 1 || side > feet + JUMP) { sxm = 0; szm = 0; }
        }
        tx = this.pos.x + sxm * 3;
        tz = this.pos.z + szm * 3;
        // Boxed in while it still wants to close the distance: take the route instead.
        if (!sxm && !szm && rad === 1 && this.next[c] >= 0 && this.next[c] !== c) {
          const n = this.next[c];
          tx = (n % N) - ARENA + 0.5; tz = ((n / N) | 0) - ARENA + 0.5;
          needUp = this.h[n] - feet;
        }
        speed *= 0.82;
        if (this.hopT <= 0 && this.onGround && Math.random() < this.style.hops) { this.vel.y = 8.2; this.onGround = false; }
        if (this.hopT <= 0) this.hopT = 0.9 + Math.random();
      } else if (this.next[c] >= 0 && this.next[c] !== c) {
        const n = this.next[c];
        tx = (n % N) - ARENA + 0.5; tz = ((n / N) | 0) - ARENA + 0.5;
        needUp = this.h[n] - feet;
      } else {
        // In the goal's own cell: walk onto the exact spot.
        tx = this.goal.x; tz = this.goal.z;
        if (this.goal.y !== undefined) needUp = this.goal.y - feet;
      }
    }
    if (this.hop) {
      const P = this.hop.P;
      if (this.hop.phase === 0) {
        tx = P.center.x + P.normal.x * 1.3; tz = P.center.z + P.normal.z * 1.3;
        if (Math.hypot(tx - this.pos.x, tz - this.pos.z) < 0.35) this.hop.phase = 1;
      }
      if (this.hop.phase === 1) {
        tx = P.center.x - P.normal.x; tz = P.center.z - P.normal.z;
        physics = false;
      }
    }

    // ----- moving there -----
    const dx = tx - this.pos.x, dz = tz - this.pos.z, d = Math.hypot(dx, dz);
    let thrust = false;
    if (active && physics) {
      if (needUp > 0.25) {
        if (needUp <= JUMP) {
          if (this.onGround) { this.vel.y = 8.2; this.onGround = false; }
        } else this.climbing = true;
      } else if (this.onGround) this.climbing = false;
      // Once a jetpack climb starts, keep the thrust on until the feet are
      // clearly above the ledge, and do not shove into it while still below.
      // It waits on the ground for a full tank rather than taking off half empty.
      if (this.onGround) this.jetGo = this.jet.fuel > 0.92;
      if (this.climbing && this.jetGo && needUp > -0.35) thrust = true;
      if (needUp > 0.02) speed *= this.climbing ? 0.25 : 0.6;
    }
    // Stuck against something: hop.
    this.stuck += dt;
    if (this.stuck > 1.1) {
      if (active && d > 0.6 && this.pos.distanceTo(this.lastPos) < 0.35 && this.onGround && physics) { this.vel.y = 8.2; this.onGround = false; this.strafe *= -1; }
      this.stuck = 0; this.lastPos.copy(this.pos);
    }
    const want = d > 0.05 && (active || this.hop) ? speed : 0;
    const grip = env.ice && this.onGround ? 1.3 : (this.onGround || !physics ? 9 : 3);
    const k = 1 - Math.exp(-grip * dt);
    this.vel.x += ((d ? dx / d : 0) * want - this.vel.x) * k;
    this.vel.z += ((d ? dz / d : 0) * want - this.vel.z) * k;
    if (physics) {
      if (jetpack(this.jet, thrust, dt)) {
        this.vel.y = Math.min(this.vel.y + 34 * dt, 5.5);
        if (Math.random() < 0.5) this.ctx.burst(_a.set(this.pos.x, this.pos.y - 0.5, this.pos.z), 0xffc23b, 1, 2);
      }
      this.vel.y = Math.max(-40, this.vel.y - env.gravity * dt);
      depenetrate(this, null);
      moveAxis(this, 'x', this.vel.x * dt, null);
      moveAxis(this, 'z', this.vel.z * dt, null);
      this.onGround = false;
      moveAxis(this, 'y', this.vel.y * dt, null);
      const lim = ARENA - HX;
      this.pos.x = Math.max(-lim, Math.min(lim, this.pos.x));
      this.pos.z = Math.max(-lim, Math.min(lim, this.pos.z));
      if (this.pos.y < -10) this.pos.y = HY + 0.01;
    } else {
      this.pos.x += this.vel.x * dt; this.pos.z += this.vel.z * dt;
      this.vel.y = 0;
    }

    if (this.hop && this.hop.phase === 1) {
      const P = this.hop.P;
      if (P.local(this.pos, _a).z < 0) {
        const D = P.other;
        this.pos.applyMatrix4(P.toOther).addScaledVector(D.normal, HX + 0.2);
        this.vel.applyMatrix4(P.rotOther);
        this.hop = null; this.hopCd = 2;
        this.losCd = 0;
        this.ctx.burst(this.pos, D.color.getHex(), 12);
        sfx.teleport();
      }
    }
    // Stepping on a linked floor portal drops it out of the other end.
    if (active && !this.hop && this.hopCd <= 0 && this.onGround) {
      for (const P of LINKED) {
        if (!P.horizontal || P.normal.y < 0 || Math.abs(P.center.y - this.feet) > 0.4) continue;
        const l = P.local(this.pos, _a);
        if (Math.abs(l.x) > 0.75 || Math.abs(l.y) > 1.2) continue;
        const D = P.other;
        this.pos.copy(D.center).addScaledVector(D.normal, D.horizontal ? HY + 0.1 : HX + 0.25);
        this.vel.set(0, 0, 0);
        this.hopCd = 2.5; this.losCd = 0;
        this.ctx.burst(this.pos, D.color.getHex(), 14);
        sfx.teleport();
        break;
      }
    }

    // ----- facing -----
    let face = this.yaw;
    if (this.aim) face = Math.atan2(-(this.aim.x - this.pos.x), -(this.aim.z - this.pos.z));
    else if (Math.hypot(this.vel.x, this.vel.z) > 0.5) face = Math.atan2(-this.vel.x, -this.vel.z);
    let dy = face - this.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    this.yaw += dy * (1 - Math.exp(-10 * dt));

    // ----- weapons -----
    if (this.reloadT > 0) {
      this.reloadT -= dt;
      if (this.reloadT <= 0) {
        const i = inv.weapon, w = WEAPONS[i];
        const need = Math.min(w.mag - inv.ammo[i], inv.reserve[i]);
        inv.ammo[i] += need;
        if (inv.reserve[i] !== Infinity) inv.reserve[i] -= need;
      }
    }
    if (active) {
      this._pickWeapon(this.aim ? this.aim.distanceTo(this.pos) : dist);
      const i = inv.weapon, w = WEAPONS[i];
      if (this.reloadT <= 0 && inv.ammo[i] <= 0 && inv.reserve[i] > 0) {
        this.reloadT = this._reloadTime(i);
        this.burstLeft = 0;
      } else if (this.reloadT <= 0 && this.aim && this.seen > this.diff.react && Math.abs(dy) < 0.5 && inv.ammo[i] > 0) {
        if (this.burstLeft <= 0 && this.pause <= 0) this.burstLeft = w.auto ? this.diff.burst : 1;
        if (this.burstLeft > 0 && this.shotCd <= 0) {
          this.shotCd = w.auto ? Math.max(w.rate, 0.12) : w.rate * 1.25;
          this.burstLeft--;
          if (this.burstLeft === 0) this.pause = w.auto ? 0.55 + Math.random() * 0.5 : 0.1 + Math.random() * 0.35;
          this._shoot(w);
        }
      }
      // A punch when the player is right on top of it.
      if (this.meleeCd <= 0 && this.pos.distanceTo(player.pos) < 2.0 && this.los) {
        this.meleeCd = 1.1;
        this.ctx.burst(_a.copy(this.pos).lerp(player.pos, 0.6), 0xffffff, 14, 4);
        sfx.punch();
        this.ctx.damagePlayer(30 * this.diff.dmg * (this.fx.quad > 0 ? 2 : 1), this.pos, 'Fists');
      }
    }

    // ----- portals -----
    if (active && this.portalCd <= 0 && !this.hop && this.onGround) {
      if (fighting && (dist > 13 || !this.los)) {
        this.portalCd = this._tryFlank() ? this.diff.portalCd * this.style.portal * (0.8 + Math.random() * 0.5) : 2.5;
      } else {
        this.portalCd = 1.5;
      }
    }

    // ----- visuals -----
    const hs = Math.hypot(this.vel.x, this.vel.z);
    this.walk += hs * dt * 2.2;
    m.position.copy(this.pos);
    m.rotation.y = this.yaw;
    animateFighter(m, performance.now() / 1000, this.walk * 1.6, this.onGround ? Math.min(1, hs / 4) : 0);
    if (this.flash > 0) {
      this.flash -= dt;
      m.userData.body.emissiveIntensity = this.flash > 0 ? 1.6 : 0.08;
    }
  }
}
