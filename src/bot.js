import * as THREE from 'three';
import { boxes, ARENA, rayBoxes } from './world.js';
import { PH, LINKED } from './portals.js';
import { sfx } from './audio.js';
import { buildWeapon } from './weapons.js';

const N = ARENA * 2; // 1 m cells
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const R = 0.4; // bot collision radius
export const BODY_Y = 0.86; // body centre height when standing

export const DIFFICULTY = {
  easy: { aim: 0.06, react: 0.75, dmg: 6, speed: 5.0, burst: 3, portalCd: 16 },
  normal: { aim: 0.036, react: 0.45, dmg: 8, speed: 6.2, burst: 4, portalCd: 11 },
  hard: { aim: 0.02, react: 0.25, dmg: 10, speed: 7.0, burst: 6, portalCd: 8 },
};

const _a = new THREE.Vector3(), _b = new THREE.Vector3();

// Ray against a fighter (the ball body plus a small sphere for the feet). Returns distance or null.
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

// Round, cute fighter shared by the bot and the player's own body (lobby,
// portal views, replay): a ball with big eyes, tiny arms and tiny legs.
// Local -Z is forward. userData.body / glow / trim are the materials to
// recolour; userData.mount is where the held weapon hangs.
export function makeFighter(bodyColor, glowColor, mood = 'happy') {
  const g = new THREE.Group();
  const body = new THREE.MeshLambertMaterial({ color: bodyColor, emissive: glowColor, emissiveIntensity: 0.08 });
  const trim = new THREE.MeshLambertMaterial({ color: glowColor });
  const glow = new THREE.MeshBasicMaterial({ color: glowColor });
  const cream = new THREE.MeshLambertMaterial({ color: 0xfff3e2 });
  const ink = new THREE.MeshBasicMaterial({ color: 0x14121c });
  const white = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const pink = new THREE.MeshBasicMaterial({ color: 0xff9bb8 });
  const ball = (r, x, y, z, m, sx = 1, sy = 1, sz = 1, parent = g) => {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, 20, 14), m);
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    parent.add(mesh);
    return mesh;
  };
  // Everything that squashes and stretches together lives in `torso`.
  const torso = new THREE.Group();
  g.add(torso);
  ball(0.56, 0, -0.12, 0, body, 1, 0.95, 0.97, torso);
  ball(0.36, 0, -0.26, -0.3, cream, 1, 0.9, 0.62, torso); // tummy
  const eyes = [];
  for (const sx of [-1, 1]) {
    const eye = new THREE.Group();
    eye.position.set(sx * 0.2, -0.02, -0.49);
    eye.rotation.y = sx * -0.36;
    torso.add(eye);
    ball(0.105, 0, 0, 0, ink, 1, 1.4, 0.55, eye);
    ball(0.04, sx * -0.03, 0.06, -0.05, white, 1, 1, 0.6, eye); // sparkle
    ball(0.02, sx * 0.035, -0.06, -0.05, white, 1, 1, 0.6, eye);
    eyes.push(eye);
    ball(0.075, sx * 0.36, -0.2, -0.4, pink, 1, 0.62, 0.4, torso).rotation.y = sx * -0.7; // blush
    if (mood === 'grumpy') {
      const brow = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.045, 0.04), ink);
      brow.position.set(sx * 0.2, 0.15, -0.52);
      brow.rotation.set(0, sx * -0.36, sx * 0.45);
      torso.add(brow);
    }
  }
  ball(0.035, 0, -0.17, -0.545, ink, mood === 'grumpy' ? 1.6 : 1.1, mood === 'grumpy' ? 0.45 : 0.8, 0.5, torso); // mouth
  if (mood === 'grumpy') {
    // little horns
    for (const sx of [-1, 1]) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.2, 10), trim);
      horn.position.set(sx * 0.24, 0.44, 0);
      horn.rotation.z = sx * -0.45;
      torso.add(horn);
    }
  } else {
    // antenna with a glowing bobble
    const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.24, 6), ink);
    stalk.position.set(0, 0.5, 0.02);
    torso.add(stalk);
    ball(0.075, 0, 0.65, 0.02, glow, 1, 1, 1, torso);
  }
  // Legs and arms hang from pivots so they can swing.
  const limb = (x, y, z, len, handR, footShape) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, z);
    g.add(pivot);
    const seg = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, len, 8), body);
    seg.position.y = -len / 2;
    pivot.add(seg);
    if (footShape) ball(handR, 0, -len - 0.03, -0.05, trim, 1, 0.68, 1.4, pivot);
    else ball(handR, 0, -len - 0.04, 0, trim, 1, 1, 1, pivot);
    return pivot;
  };
  const legs = [limb(-0.2, -0.55, 0, 0.16, 0.14, true), limb(0.2, -0.55, 0, 0.16, 0.14, true)];
  const arms = [limb(-0.5, -0.06, -0.02, 0.15, 0.1, false), limb(0.5, -0.06, -0.02, 0.15, 0.1, false)];
  arms[0].rotation.z = -0.5;
  arms[1].rotation.set(-1.25, 0, 0.35); // the right arm reaches forward to hold the weapon
  const mount = new THREE.Group();
  mount.position.set(0.47, -0.2, -0.36);
  mount.scale.setScalar(0.85);
  g.add(mount);
  g.userData = { body, glow, trim, mount, legs, arms, eyes, torso };
  return g;
}
// Idle breathing and blinking, plus swinging limbs while moving.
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
}
// Puts a weapon model in the fighter's hands (replacing the previous one).
export function holdWeapon(fighter, model) {
  const m = fighter.userData.mount;
  while (m.children.length) m.remove(m.children[0]);
  m.add(model);
}

export class Bot {
  // ctx: { scene, player, pair, env, trace(origin, dir), tracer(a, b, color), burst(pos, color, n),
  //        damagePlayer(n, fromPos), beforePortals(), canAct() }
  constructor(ctx) {
    this.ctx = ctx;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.yaw = 0;
    this.hp = 100;
    this.alive = true;
    this.diff = DIFFICULTY.normal;
    this.mesh = makeFighter(0xe5503f, 0xffc23b, 'grumpy');
    holdWeapon(this.mesh, buildWeapon('rifle'));
    this.shotT = -99; // time of the last shot, for the radar
    ctx.scene.add(this.mesh);

    this.blocked = new Uint8Array(N * N);
    this.dist = new Int32Array(N * N);
    this.next = new Int32Array(N * N);
    this.via = new Array(N * N).fill(null);
    for (let iz = 0; iz < N; iz++) for (let ix = 0; ix < N; ix++) {
      const cx = ix - ARENA + 0.5, cz = iz - ARENA + 0.5;
      for (const b of boxes) {
        if (b.floor || b.max.y < 0.5 || b.min.y > 1.6) continue;
        if (cx > b.min.x - 0.6 && cx < b.max.x + 0.6 && cz > b.min.z - 0.6 && cz < b.max.z + 0.6) {
          this.blocked[iz * N + ix] = 1;
          break;
        }
      }
    }
    this.reset(0, -22);
  }

  reset(x, z) {
    this.pos.set(x, BODY_Y, z);
    this.vel.set(0, 0, 0);
    this.yaw = Math.PI; // facing +Z
    this.hp = 100; this.alive = true;
    this.mesh.visible = true;
    this.hop = null; this.hopCd = 0;
    this.flowTimer = 0; this.losCd = 0;
    this.aim = null; this.seen = 0; this.los = false;
    this.burstLeft = 0; this.shotCd = 0; this.pause = 0.5;
    this.strafe = Math.random() < 0.5 ? -1 : 1; this.strafeT = 1;
    this.portalCd = 3 + Math.random() * 3;
    this.flash = 0; this.walk = 0;
  }

  eye(out) { return out.set(this.pos.x, this.pos.y + 0.1, this.pos.z); }

  cellOf(x, z) {
    const ix = Math.min(N - 1, Math.max(0, Math.floor(x + ARENA)));
    const iz = Math.min(N - 1, Math.max(0, Math.floor(z + ARENA)));
    return iz * N + ix;
  }

  nearestFree(x, z) {
    const c = this.cellOf(x, z);
    if (!this.blocked[c]) return c;
    const ix = c % N, iz = (c / N) | 0;
    for (let r = 1; r < 8; r++) {
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        const nx = ix + dx, nz = iz + dz;
        if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
        if (!this.blocked[nz * N + nx]) return nz * N + nx;
      }
    }
    return c;
  }

  // Flow field (BFS) from the player. Every linked pair of floor-level portals,
  // whoever owns it, counts as a shortcut.
  computeFlow() {
    const { dist, next, via, blocked } = this;
    dist.fill(-1); next.fill(-1); via.fill(null);
    const links = [];
    for (const P of LINKED) {
      if (P.index !== 0) continue;
      const D = P.other;
      if (P.horizontal || D.horizontal) continue; // the bot only walks through wall portals
      if (P.center.y - PH / 2 > 0.5 || D.center.y - PH / 2 > 0.5) continue;
      const a = this.cellOf(P.center.x + P.normal.x * 1.6, P.center.z + P.normal.z * 1.6);
      const b = this.cellOf(D.center.x + D.normal.x * 1.6, D.center.z + D.normal.z * 1.6);
      if (!blocked[a] && !blocked[b]) links.push([a, b, P, D]);
    }
    const p = this.ctx.player.pos;
    const start = this.nearestFree(p.x, p.z);
    const queue = [start];
    dist[start] = 0; next[start] = start;
    for (let qi = 0; qi < queue.length; qi++) {
      const c = queue[qi], ix = c % N, iz = (c / N) | 0;
      for (const [dx, dz] of DIRS) {
        const nx = ix + dx, nz = iz + dz;
        if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
        const n = nz * N + nx;
        if (blocked[n] || dist[n] >= 0) continue;
        if (dx && dz && (blocked[iz * N + nx] || blocked[nz * N + ix])) continue;
        dist[n] = dist[c] + 1; next[n] = c; queue.push(n);
      }
      for (const [a, b, A, B] of links) {
        if (c === a && dist[b] < 0) { dist[b] = dist[c] + 1; next[b] = c; via[b] = B; queue.push(b); }
        if (c === b && dist[a] < 0) { dist[a] = dist[c] + 1; next[a] = c; via[a] = A; queue.push(a); }
      }
    }
  }

  _collide() {
    const p = this.pos;
    for (const b of boxes) {
      if (b.floor || b.max.y < 0.5 || b.min.y > 1.6) continue;
      const cx = Math.min(b.max.x, Math.max(b.min.x, p.x));
      const cz = Math.min(b.max.z, Math.max(b.min.z, p.z));
      const dx = p.x - cx, dz = p.z - cz, d2 = dx * dx + dz * dz;
      if (d2 >= R * R) continue;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        p.x += dx / d * (R - d); p.z += dz / d * (R - d);
      } else {
        const l = p.x - b.min.x, rr = b.max.x - p.x, n = p.z - b.min.z, f = b.max.z - p.z;
        const m = Math.min(l, rr, n, f);
        if (m === l) p.x = b.min.x - R; else if (m === rr) p.x = b.max.x + R;
        else if (m === n) p.z = b.min.z - R; else p.z = b.max.z + R;
      }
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
    if (A.center.y - PH / 2 < 0.5) this._startHop(A);
    return true;
  }

  _shoot() {
    const player = this.ctx.player;
    const eye = this.eye(new THREE.Vector3());
    const dir = this.aim.clone().sub(eye).normalize();
    const speed = Math.hypot(player.vel.x, player.vel.z);
    const sigma = this.diff.aim * (1 + speed / 8) * this.ctx.env.aimMul;
    const g = () => (Math.random() + Math.random() + Math.random() - 1.5) * 1.15;
    dir.x += g() * sigma; dir.y += g() * sigma; dir.z += g() * sigma;
    dir.normalize();
    const r = this.ctx.trace(eye, dir);
    const muzzle = eye.clone().addScaledVector(dir, 0.6);
    r.segs.forEach(([a, b], k) => this.ctx.tracer(k === 0 ? muzzle : a, b, 0xff6a5a));
    sfx.botShot();
    this.shotT = performance.now();
    if (r.hit) this.ctx.damagePlayer(this.diff.dmg, this.pos);
    else if (r.point) this.ctx.burst(r.point, 0xff6a5a, 2);
  }

  damage(n) {
    if (!this.alive) return false;
    this.hp -= n;
    this.flash = 0.12;
    // Getting hit makes it react: break line of fire.
    if (Math.random() < 0.3) { this.strafe *= -1; this.strafeT = 0.8; }
    if (this.hp <= 0) {
      this.alive = false;
      this.mesh.visible = false;
      this.ctx.burst(this.pos, 0xff5a6e, 60);
      sfx.kill();
      return true;
    }
    return false;
  }

  update(dt) {
    const m = this.mesh;
    if (!this.alive) return;
    const { player } = this.ctx;
    const active = this.ctx.canAct();
    this.hopCd -= dt; this.shotCd -= dt; this.pause -= dt; this.portalCd -= dt;
    this.flowTimer -= dt; this.losCd -= dt; this.strafeT -= dt;
    if (this.flowTimer <= 0) { this.flowTimer = 0.25; this.computeFlow(); }
    if (this.losCd <= 0) { this.losCd = 0.12; this._perceive(); }
    this.seen = this.aim ? this.seen + dt : 0;

    // ----- movement -----
    let tx = this.pos.x, tz = this.pos.z, collide = true, speed = this.diff.speed;
    if (this.hop && (this.hop.ver !== this.hop.P.pair.version || !this.hop.P.pair.linked)) {
      if (this.hop.phase === 1) {
        const z = _a.subVectors(this.pos, this.hop.c0).dot(this.hop.n0);
        if (z < R + 0.1) this.pos.addScaledVector(this.hop.n0, R + 0.1 - z);
      }
      this.hop = null;
    }
    const dx0 = player.pos.x - this.pos.x, dz0 = player.pos.z - this.pos.z;
    const dist = Math.hypot(dx0, dz0) || 1;
    if (active && !this.hop) {
      const c = this.cellOf(this.pos.x, this.pos.z);
      const v = this.via[c];
      if (v && this.hopCd <= 0 && v.pair.linked) {
        this._startHop(v);
      } else if (this.los && dist < 26) {
        // Fight: circle the player and hold a comfortable range.
        if (this.strafeT <= 0) { this.strafe *= -1; this.strafeT = 0.8 + Math.random() * 1.6; }
        const rad = dist > 15 ? 1 : dist < 7 ? -1 : 0;
        const nx = dx0 / dist, nz = dz0 / dist;
        tx = this.pos.x + (-nz * this.strafe + nx * rad) * 3;
        tz = this.pos.z + (nx * this.strafe + nz * rad) * 3;
        speed *= 0.8;
      } else if (this.next[c] >= 0 && this.next[c] !== c) {
        const n = this.next[c];
        tx = (n % N) - ARENA + 0.5; tz = ((n / N) | 0) - ARENA + 0.5;
      } else {
        tx = player.pos.x; tz = player.pos.z;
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
        collide = false;
      }
    }
    const dx = tx - this.pos.x, dz = tz - this.pos.z, d = Math.hypot(dx, dz);
    const k = 1 - Math.exp(-9 * dt);
    const want = d > 0.05 && (active || this.hop) ? speed : 0;
    this.vel.x += ((d ? dx / d : 0) * want - this.vel.x) * k;
    this.vel.z += ((d ? dz / d : 0) * want - this.vel.z) * k;
    this.pos.x += this.vel.x * dt; this.pos.z += this.vel.z * dt;
    if (collide) this._collide();
    const lim = ARENA - R;
    if (collide) {
      this.pos.x = Math.max(-lim, Math.min(lim, this.pos.x));
      this.pos.z = Math.max(-lim, Math.min(lim, this.pos.z));
    }
    this.pos.y = BODY_Y;

    if (this.hop && this.hop.phase === 1) {
      const P = this.hop.P;
      if (P.local(this.pos, _a).z < 0) {
        const D = P.other;
        this.pos.applyMatrix4(P.toOther).addScaledVector(D.normal, R + 0.15);
        this.pos.y = BODY_Y;
        this.vel.applyMatrix4(P.rotOther);
        this.hop = null; this.hopCd = 2;
        this.losCd = 0;
        this.ctx.burst(this.pos, D.color.getHex(), 12);
        sfx.teleport();
      }
    }

    // Stepping on a linked floor portal drops the bot out of the other end.
    if (active && !this.hop && this.hopCd <= 0) {
      for (const P of LINKED) {
        if (!P.horizontal || P.normal.y < 0 || P.center.y > 0.4) continue;
        const l = P.local(this.pos, _a);
        if (Math.abs(l.x) > 0.75 || Math.abs(l.y) > 1.2) continue;
        const D = P.other;
        this.pos.copy(D.center).addScaledVector(D.normal, D.horizontal ? 0 : R + 0.2);
        this.pos.y = BODY_Y;
        this.vel.set(0, 0, 0);
        this._collide();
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

    // ----- shooting -----
    if (active && this.aim && this.seen > this.diff.react && Math.abs(dy) < 0.5) {
      if (this.burstLeft <= 0 && this.pause <= 0) this.burstLeft = this.diff.burst;
      if (this.burstLeft > 0 && this.shotCd <= 0) {
        this.shotCd = 0.13;
        this.burstLeft--;
        if (this.burstLeft === 0) this.pause = 0.55 + Math.random() * 0.5;
        this._shoot();
      }
    }

    // ----- portals -----
    if (active && this.portalCd <= 0 && !this.hop) {
      if (dist > 13 || !this.los) {
        this.portalCd = this._tryFlank() ? this.diff.portalCd * (0.8 + Math.random() * 0.5) : 2.5;
      } else {
        this.portalCd = 1.5;
      }
    }

    // ----- visuals -----
    this.walk += Math.hypot(this.vel.x, this.vel.z) * dt * 2.2;
    m.position.copy(this.pos);
    m.rotation.y = this.yaw;
    animateFighter(m, performance.now() / 1000, this.walk * 1.6, Math.min(1, Math.hypot(this.vel.x, this.vel.z) / 4));
    if (this.flash > 0) {
      this.flash -= dt;
      m.userData.body.emissiveIntensity = this.flash > 0 ? 1.6 : 0.08;
    }
  }
}
