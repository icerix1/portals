import * as THREE from 'three';
import { boxes, ARENA, rayBoxes } from './world.js';
import { PH } from './portals.js';
import { sfx } from './audio.js';

const N = ARENA * 2; // celdas de 1 m
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

const TYPES = {
  chaser: { hp: 40, speed: 5.4, r: 0.55, dmg: 10, atk: 0.8, score: 100, color: 0xff3b5c },
  tank: { hp: 240, speed: 2.9, r: 1.0, dmg: 25, atk: 1.2, score: 300, color: 0xff8a1f },
  drone: { hp: 30, speed: 6.5, r: 0.55, score: 150, color: 0x3bd1ff },
};

const GEO = {
  chaser: new THREE.IcosahedronGeometry(0.55, 0),
  tank: new THREE.DodecahedronGeometry(1.0, 0),
  drone: new THREE.OctahedronGeometry(0.55, 0),
  eye: new THREE.SphereGeometry(0.16, 8, 6),
  ring: new THREE.TorusGeometry(0.8, 0.06, 6, 20),
  shot: new THREE.SphereGeometry(0.2, 8, 6),
};
const EYE_MAT = new THREE.MeshBasicMaterial({ color: 0xffffff });
const SHOT_MAT = new THREE.MeshBasicMaterial({ color: 0xff5ad1 });
const SHOT_MAT_FRIENDLY = new THREE.MeshBasicMaterial({ color: 0x7dff4b });

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();

export class Enemies {
  // ctx: { scene, portals, player, damagePlayer(n), onKill(enemy, viaPortal), burst(pos, color, n) }
  constructor(ctx) {
    this.ctx = ctx;
    this.list = [];
    this.shots = [];
    this.blocked = new Uint8Array(N * N);
    this.dist = new Int32Array(N * N);
    this.next = new Int32Array(N * N);
    this.via = new Array(N * N).fill(null);
    this.flowTimer = 0;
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
  }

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

  // Campo de flujo (BFS) desde el jugador. Los portales enlazados a ras del
  // suelo cuentan como atajos, así que los enemigos también los usan.
  computeFlow() {
    const { portals, player } = this.ctx;
    const { dist, next, via, blocked } = this;
    dist.fill(-1); next.fill(-1); via.fill(null);
    let pa = -1, pb = -1;
    if (portals.linked) {
      const [A, B] = portals.list;
      const low = (p) => p.center.y - PH / 2 < 0.5;
      if (low(A) && low(B)) {
        pa = this.cellOf(A.center.x + A.normal.x * 1.6, A.center.z + A.normal.z * 1.6);
        pb = this.cellOf(B.center.x + B.normal.x * 1.6, B.center.z + B.normal.z * 1.6);
        if (blocked[pa] || blocked[pb]) pa = pb = -1;
      }
    }
    const start = this.nearestFree(player.pos.x, player.pos.z);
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
      if (pa >= 0) {
        const [A, B] = portals.list;
        if (c === pa && dist[pb] < 0) { dist[pb] = dist[c] + 1; next[pb] = c; via[pb] = B; queue.push(pb); }
        if (c === pb && dist[pa] < 0) { dist[pa] = dist[c] + 1; next[pa] = c; via[pa] = A; queue.push(pa); }
      }
    }
  }

  spawn(type, x, z, wave) {
    const t = TYPES[type];
    const mat = new THREE.MeshLambertMaterial({ color: t.color, emissive: t.color, emissiveIntensity: 0.25, flatShading: true });
    const mesh = new THREE.Group();
    const body = new THREE.Mesh(GEO[type], mat);
    mesh.add(body);
    const eye = new THREE.Mesh(GEO.eye, EYE_MAT);
    eye.position.set(0, 0.1 * t.r, t.r * 0.85);
    eye.scale.setScalar(t.r / 0.55);
    mesh.add(eye);
    if (type === 'drone') {
      const ring = new THREE.Mesh(GEO.ring, mat);
      ring.rotation.x = Math.PI / 2;
      mesh.add(ring);
    }
    const flying = type === 'drone';
    const e = {
      type, def: t, mesh, body, mat, flying, r: t.r,
      hp: t.hp * (1 + 0.06 * (wave - 1)), alive: true,
      pos: new THREE.Vector3(x, flying ? 6 + Math.random() * 1.5 : t.r + 0.1, z),
      vel: new THREE.Vector3(),
      atkCd: 1 + Math.random(), losCd: Math.random() * 0.3, los: false,
      hop: null, hopCd: 0, flash: 0, bob: Math.random() * 6,
      ang: Math.random() * 6.28, orbit: Math.random() < 0.5 ? -1 : 1, rad: 9 + Math.random() * 5,
    };
    mesh.position.copy(e.pos);
    this.ctx.scene.add(mesh);
    this.list.push(e);
    this.ctx.burst(e.pos, t.color, 14);
    return e;
  }

  get aliveCount() { return this.list.length; }

  clear() {
    for (const e of this.list) this.ctx.scene.remove(e.mesh);
    for (const s of this.shots) this.ctx.scene.remove(s.mesh);
    this.list.length = 0; this.shots.length = 0;
  }

  // Rayo contra las esferas de los enemigos.
  raycast(o, d, maxT) {
    let best = null, bt = maxT;
    for (const e of this.list) {
      _a.subVectors(e.pos, o);
      const proj = _a.dot(d);
      if (proj < 0) continue;
      const d2 = _a.lengthSq() - proj * proj;
      const rr = (e.r + 0.1) * (e.r + 0.1);
      if (d2 > rr) continue;
      const t = proj - Math.sqrt(rr - d2);
      if (t < bt && t >= 0) { bt = t; best = e; }
    }
    return best ? { enemy: best, t: bt } : null;
  }

  damage(e, amount, viaPortal) {
    if (!e.alive) return;
    e.hp -= amount;
    e.flash = 0.1;
    if (e.hp <= 0) {
      e.alive = false;
      this.ctx.scene.remove(e.mesh);
      this.list.splice(this.list.indexOf(e), 1);
      this.ctx.burst(e.pos, e.def.color, e.type === 'tank' ? 50 : 26);
      sfx.kill();
      this.ctx.onKill(e, viaPortal);
    }
  }

  _collide(e) {
    const p = e.pos, r = e.r;
    for (const b of boxes) {
      if (b.floor || b.max.y < 0.5 || b.min.y > 1.6) continue;
      const cx = Math.min(b.max.x, Math.max(b.min.x, p.x));
      const cz = Math.min(b.max.z, Math.max(b.min.z, p.z));
      const dx = p.x - cx, dz = p.z - cz, d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        p.x += dx / d * (r - d); p.z += dz / d * (r - d);
      } else {
        const l = p.x - b.min.x, rr = b.max.x - p.x, n = p.z - b.min.z, f = b.max.z - p.z;
        const m = Math.min(l, rr, n, f);
        if (m === l) p.x = b.min.x - r; else if (m === rr) p.x = b.max.x + r;
        else if (m === n) p.z = b.min.z - r; else p.z = b.max.z + r;
      }
    }
  }

  _updateGround(e, dt) {
    const { portals, player } = this.ctx;
    let tx = player.pos.x, tz = player.pos.z, collide = true;

    if (e.hop && (e.hop.ver !== portals.version || !portals.linked)) {
      // El portal cambió a mitad de camino: lo saca de la pared.
      if (e.hop.phase === 1) {
        const z = _a.subVectors(e.pos, e.hop.c0).dot(e.hop.n0);
        if (z < e.r + 0.1) e.pos.addScaledVector(e.hop.n0, e.r + 0.1 - z);
      }
      e.hop = null;
    }
    if (!e.hop) {
      const c = this.cellOf(e.pos.x, e.pos.z);
      const v = this.via[c];
      if (v && e.hopCd <= 0 && portals.linked) {
        e.hop = { P: v, ver: portals.version, phase: 0, n0: v.normal.clone(), c0: v.center.clone() };
      } else if (!e.los && this.next[c] >= 0 && this.next[c] !== c) {
        const n = this.next[c];
        tx = (n % N) - ARENA + 0.5; tz = ((n / N) | 0) - ARENA + 0.5;
      }
    }
    if (e.hop) {
      const P = e.hop.P;
      if (e.hop.phase === 0) {
        tx = P.center.x + P.normal.x * 1.3; tz = P.center.z + P.normal.z * 1.3;
        if (Math.hypot(tx - e.pos.x, tz - e.pos.z) < 0.35) e.hop.phase = 1;
      }
      if (e.hop.phase === 1) {
        tx = P.center.x - P.normal.x; tz = P.center.z - P.normal.z;
        collide = false;
      }
    }
    const dx = tx - e.pos.x, dz = tz - e.pos.z, d = Math.hypot(dx, dz) || 1;
    const sp = e.def.speed;
    const k = 1 - Math.exp(-8 * dt);
    e.vel.x += (dx / d * sp - e.vel.x) * k;
    e.vel.z += (dz / d * sp - e.vel.z) * k;
    e.pos.x += e.vel.x * dt; e.pos.z += e.vel.z * dt;
    if (collide) this._collide(e);
    e.pos.y = e.r + 0.1 + Math.sin(e.bob) * 0.06;

    if (e.hop && e.hop.phase === 1) {
      const P = e.hop.P;
      if (P.local(e.pos, _a).z < 0) {
        const D = portals.other(P);
        e.pos.applyMatrix4(P.toOther).addScaledVector(D.normal, e.r + 0.15);
        e.vel.applyMatrix4(P.rotOther);
        e.hop = null; e.hopCd = 1.5;
        this.ctx.burst(e.pos, D.color.getHex(), 8);
        sfx.teleport();
      }
    }
    // Cuerpo a cuerpo
    if (e.atkCd <= 0 && e.pos.distanceTo(player.pos) < e.r + 1.15) {
      e.atkCd = e.def.atk;
      this.ctx.damagePlayer(e.def.dmg);
    }
  }

  _updateDrone(e, dt) {
    const { player } = this.ctx;
    e.ang += dt * 0.35 * e.orbit;
    const lim = ARENA - 2;
    _a.set(
      THREE.MathUtils.clamp(player.pos.x + Math.cos(e.ang) * e.rad, -lim, lim),
      6.2 + Math.sin(e.bob * 0.5) * 0.7,
      THREE.MathUtils.clamp(player.pos.z + Math.sin(e.ang) * e.rad, -lim, lim));
    _b.subVectors(_a, e.pos);
    const d = _b.length() || 1;
    _b.multiplyScalar(Math.min(e.def.speed, d * 2) / d);
    e.vel.lerp(_b, 1 - Math.exp(-3 * dt));
    e.pos.addScaledVector(e.vel, dt);
    if (e.atkCd <= 0 && e.los) {
      e.atkCd = 2.0 + Math.random() * 0.8;
      const dir = _b.subVectors(player.pos, e.pos).normalize();
      this._shoot(e.pos, dir);
    }
  }

  _shoot(pos, dir) {
    const mesh = new THREE.Mesh(GEO.shot, SHOT_MAT);
    mesh.position.copy(pos);
    this.ctx.scene.add(mesh);
    this.shots.push({ pos: pos.clone(), vel: dir.clone().multiplyScalar(17), life: 6, mesh, friendly: false });
    sfx.enemyShot();
  }

  _updateShots(dt) {
    const { portals, player } = this.ctx;
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const s = this.shots[i];
      let dead = false;
      const step = _a.copy(s.vel).multiplyScalar(dt);
      const len = step.length();
      const np = _b.copy(s.pos).add(step);
      let warped = false;
      if (portals.linked) {
        for (const P of portals.list) {
          const z0 = P.local(s.pos, _c).z;
          const l1 = P.local(np, _c);
          if (z0 > 0 && l1.z <= 0 && P.inOpening(l1)) {
            const D = portals.other(P);
            np.applyMatrix4(P.toOther).addScaledVector(D.normal, 0.05);
            s.vel.applyMatrix4(P.rotOther);
            // Un disparo enemigo desviado por un portal pasa a dañar enemigos.
            s.friendly = true; s.mesh.material = SHOT_MAT_FRIENDLY;
            warped = true;
            break;
          }
        }
      }
      if (!warped) {
        const hit = rayBoxes(s.pos, step.multiplyScalar(1 / (len || 1)), len);
        if (hit) dead = true;
      }
      s.pos.copy(np);
      s.mesh.position.copy(np);
      s.life -= dt;
      if (!dead && !s.friendly) {
        const dy = (np.y - player.pos.y) * 0.6;
        if (Math.hypot(np.x - player.pos.x, dy, np.z - player.pos.z) < 0.65) {
          this.ctx.damagePlayer(8);
          dead = true;
        }
      }
      if (!dead && s.friendly) {
        for (const e of this.list) {
          if (e.pos.distanceTo(np) < e.r + 0.3) { this.damage(e, 60, true); dead = true; break; }
        }
      }
      if (dead || s.life <= 0) {
        this.ctx.burst(s.pos, s.friendly ? 0x7dff4b : 0xff5ad1, 8);
        this.ctx.scene.remove(s.mesh);
        this.shots.splice(i, 1);
      }
    }
  }

  update(dt) {
    const { player } = this.ctx;
    this.flowTimer -= dt;
    if (this.flowTimer <= 0) { this.flowTimer = 0.25; this.computeFlow(); }

    for (const e of [...this.list]) {
      e.atkCd -= dt; e.hopCd -= dt; e.bob += dt * 5;
      e.losCd -= dt;
      if (e.losCd <= 0) {
        e.losCd = 0.3;
        const dir = _a.subVectors(player.pos, e.pos);
        const d = dir.length();
        dir.multiplyScalar(1 / (d || 1));
        e.los = d < 45 && !rayBoxes(e.pos, dir, d, true);
      }
      if (e.flying) this._updateDrone(e, dt); else this._updateGround(e, dt);
      if (e.flash > 0) {
        e.flash -= dt;
        e.mat.emissiveIntensity = e.flash > 0 ? 2.5 : 0.25;
      }
    }
    // Separación entre enemigos
    const L = this.list;
    for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
      const a = L[i], b = L[j];
      if (a.flying !== b.flying) continue;
      if ((a.hop && a.hop.phase === 1) || (b.hop && b.hop.phase === 1)) continue;
      const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
      const d = Math.hypot(dx, dz), min = a.r + b.r;
      if (d < min && d > 1e-4) {
        const push = (min - d) / 2;
        a.pos.x -= dx / d * push; a.pos.z -= dz / d * push;
        b.pos.x += dx / d * push; b.pos.z += dz / d * push;
      }
    }
    for (const e of L) {
      e.mesh.position.copy(e.pos);
      e.mesh.rotation.y = Math.atan2(player.pos.x - e.pos.x, player.pos.z - e.pos.z);
      e.body.rotation.x += dt * (e.flying ? 0 : 2);
      if (e.flying) e.body.rotation.y += dt * 3;
    }
    this._updateShots(dt);
  }
}
