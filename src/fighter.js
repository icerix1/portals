import * as THREE from 'three';

// The fighters are not assembled from separate parts. Each one is a single
// continuous skin: the body, cheeks, ears, paws, feet, tail, scarf and
// backpack are described as soft shapes that melt into one another (a signed
// distance field with smooth unions), and one mesh is wrapped around the
// result. Colour is painted per vertex, so the whole creature takes the
// colours picked in the locker. Walking, floppy ears and a wave are morphs of
// that same skin. Only the eyes, nose and mouth sit on top, like a face on a
// plush toy.
//
// Local -Z is forward. The origin is the middle of the standing body.

const C0 = [0, -0.08, 0]; // the skin is sampled along rays from this point
const SEG_W = 112, SEG_H = 72;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// Colour classes of the skin.
const FUR = 0, LIGHT = 1, ACCENT = 2, PINK = 3, DARK = 4;

// The soft shapes that make up a fighter in a given pose.
// pose: { l, r: each foot forward (+) or back (-), ears: 0..1 swept back, wave: 0..1 }
function shapes(grumpy, pose) {
  const P = [];
  const ball = (c, r, cls, k = 0.12, s = null, body = false) => P.push({ t: 0, c, r, s, cls, k, body });
  const cone = (a, b, ra, rb, cls, k = 0.12, tag = '') => P.push({ t: 1, a, b, ra, rb, cls, k, tag });
  ball([0, -0.12, 0], 0.56, FUR, 0.12, [1, 0.95, 0.97], true); // body
  for (const sx of [-1, 1]) {
    ball([sx * 0.3, -0.2, -0.34], 0.2, FUR, 0.2, null, true); // chubby cheeks
    const e = pose.ears;
    if (grumpy) cone([sx * 0.2, 0.28, 0], [sx * 0.45, 0.8 - 0.07 * e, 0.3 * e], 0.17, 0.03, FUR, 0.1, 'ear');
    else cone([sx * 0.17, 0.3, 0.02], [sx * 0.36, 0.9 - 0.1 * e, 0.04 + 0.34 * e], 0.108, 0.095, FUR, 0.1, 'ear');
    // feet, with a toe
    const leg = sx < 0 ? pose.l : pose.r;
    const f = [sx * 0.2, -0.72 + 0.05 * Math.abs(leg), -0.04 - 0.17 * leg];
    cone(f, [f[0], f[1] - 0.02, f[2] - 0.14], 0.15, 0.12, ACCENT, 0.1);
  }
  // paws: the left one swings (and can wave), the right one holds the weapon
  const swing = (pose.r - pose.l) * 0.06;
  cone([-0.44, -0.12, -0.05], lerp3([-0.68, -0.22, -0.1 + swing], [-0.7, 0.2, -0.08], pose.wave), 0.1, 0.108, FUR, 0.1, 'arm');
  cone([0.44, -0.12, -0.05], [0.62, -0.2, -0.3], 0.1, 0.108, FUR, 0.1, 'arm');
  if (grumpy) cone([0, -0.4, 0.48], [0, -0.16, 0.9], 0.11, 0.02, ACCENT, 0.1); // spiky tail
  else ball([0, -0.42, 0.56], 0.165, LIGHT, 0.08); // puff tail
  // scarf: a band round the body with a knot at the front
  P.push({ t: 2, c: [0, -0.37, 0], R: 0.465, r: 0.085, cls: ACCENT, k: 0.04 });
  ball([0.27, -0.4, -0.41], 0.115, ACCENT, 0.04);
  // jetpack on the back
  P.push({ t: 3, c: [0, -0.02, 0.5], h: [0.15, 0.13, 0.07], r: 0.045, cls: ACCENT, k: 0.05 });
  if (!grumpy) {
    // a sprout between the ears
    cone([0, 0.36, -0.02], [0, 0.6, -0.06], 0.05, 0.04, ACCENT, 0.05);
    ball([-0.07, 0.64, -0.07], 0.085, ACCENT, 0.04, [1.2, 0.6, 0.9]);
    ball([0.08, 0.66, -0.07], 0.085, ACCENT, 0.04, [1.2, 0.6, 0.9]);
  }
  return P;
}

// Distance from a point to one shape; also leaves how far along a cone it is in `along`.
let along = 0;
function dist(p, x, y, z) {
  if (p.t === 0) {
    const dx = x - p.c[0], dy = y - p.c[1], dz = z - p.c[2];
    if (!p.s) return Math.hypot(dx, dy, dz) - p.r;
    return (Math.hypot(dx / p.s[0], dy / p.s[1], dz / p.s[2]) - p.r) * Math.min(p.s[0], p.s[1], p.s[2]);
  }
  if (p.t === 1) {
    const ax = p.a[0], ay = p.a[1], az = p.a[2];
    const bx = p.b[0] - ax, by = p.b[1] - ay, bz = p.b[2] - az;
    const px = x - ax, py = y - ay, pz = z - az;
    const t = Math.min(1, Math.max(0, (px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz)));
    along = t;
    return Math.hypot(px - bx * t, py - by * t, pz - bz * t) - (p.ra + (p.rb - p.ra) * t);
  }
  if (p.t === 2) {
    const dx = x - p.c[0], dy = y - p.c[1], dz = z - p.c[2];
    return Math.hypot(Math.hypot(dx, dz) - p.R, dy) - p.r;
  }
  const qx = Math.abs(x - p.c[0]) - p.h[0], qy = Math.abs(y - p.c[1]) - p.h[1], qz = Math.abs(z - p.c[2]) - p.h[2];
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - p.r;
}
// All the shapes melted together.
function field(P, x, y, z) {
  let d = dist(P[0], x, y, z);
  for (let i = 1; i < P.length; i++) {
    const b = dist(P[i], x, y, z), k = P[i].k;
    const h = Math.max(k - Math.abs(d - b), 0) / k;
    d = Math.min(d, b) - h * h * k * 0.25;
  }
  return d;
}
// Where the skin is along a direction from C0: the outermost surface.
function reach(P, dx, dy, dz) {
  let hi = 1.32, lo = 0;
  for (let r = 1.28; r > 0; r -= 0.05) {
    if (field(P, C0[0] + dx * r, C0[1] + dy * r, C0[2] + dz * r) < 0) { lo = r; break; }
    hi = r;
  }
  for (let i = 0; i < 11; i++) {
    const mid = (lo + hi) / 2;
    if (field(P, C0[0] + dx * mid, C0[1] + dy * mid, C0[2] + dz * mid) < 0) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}
// Wraps the unit directions `dirs` around the shapes: positions and normals.
// `like` is an earlier wrap of a similar pose: wherever the skin has not
// moved, its result is reused instead of being searched for again.
function wrap(P, dirs, like = null) {
  const n = dirs.length / 3, pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), E = 0.004;
  for (let i = 0; i < n; i++) {
    if (like && Math.abs(field(P, like.pos[i * 3], like.pos[i * 3 + 1], like.pos[i * 3 + 2])) < 2e-4) {
      for (let k = 0; k < 3; k++) { pos[i * 3 + k] = like.pos[i * 3 + k]; nor[i * 3 + k] = like.nor[i * 3 + k]; }
      continue;
    }
    const dx = dirs[i * 3], dy = dirs[i * 3 + 1], dz = dirs[i * 3 + 2];
    const r = reach(P, dx, dy, dz);
    const x = C0[0] + dx * r, y = C0[1] + dy * r, z = C0[2] + dz * r;
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
    let nx = field(P, x + E, y, z) - field(P, x - E, y, z);
    let ny = field(P, x, y + E, z) - field(P, x, y - E, z);
    let nz = field(P, x, y, z + E) - field(P, x, y, z - E);
    const l = Math.hypot(nx, ny, nz) || 1;
    nor[i * 3] = nx / l; nor[i * 3 + 1] = ny / l; nor[i * 3 + 2] = nz / l;
  }
  return { pos, nor };
}
// How much of each colour class every vertex of the skin gets.
function paintWeights(P, pos, nor, grumpy) {
  const n = pos.length / 3, w = new Float32Array(n * 5), acc = [0, 0, 0, 0, 0];
  const dd = new Float32Array(P.length), tt = new Float32Array(P.length);
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2], nz = nor[i * 3 + 2];
    let dmin = 1e9;
    for (let k = 0; k < P.length; k++) { dd[k] = dist(P[k], x, y, z); tt[k] = along; if (dd[k] < dmin) dmin = dd[k]; }
    acc.fill(0);
    let onBody = 0;
    for (let k = 0; k < P.length; k++) {
      const p = P[k], wt = Math.exp(-(dd[k] - dmin) / 0.012);
      if (p.tag === 'arm') {
        const m = smooth(0.4, 0.72, tt[k]); // paler paws
        acc[FUR] += wt * (1 - m); acc[LIGHT] += wt * m;
      } else if (p.tag === 'ear') {
        const m = smooth(-0.25, -0.7, nz) * smooth(0.12, 0.3, tt[k]) * smooth(1.0, 0.86, tt[k]); // inside of the ear
        acc[FUR] += wt * (1 - m); acc[grumpy ? DARK : PINK] += wt * m;
      } else acc[p.cls] += wt;
      if (p.body) onBody += wt;
    }
    let sum = acc[0] + acc[1] + acc[2] + acc[3] + acc[4];
    for (let c = 0; c < 5; c++) acc[c] /= sum;
    onBody /= sum;
    // a pale tummy and two patches of blush, painted on the body itself
    const tummy = smooth(0.3, 0.22, Math.hypot(x, (y + 0.4) * 1.3, (z + 0.42) * 0.55)) * onBody * (z < 0 ? 1 : 0);
    const blush = Math.max(...[-1, 1].map((sx) => smooth(0.105, 0.06, Math.hypot(x - sx * 0.37, (y + 0.16) * 1.5, (z + 0.42) * 0.6)))) * onBody;
    for (let c = 0; c < 5; c++) {
      let v = acc[c] * (1 - tummy) + (c === LIGHT ? tummy : 0);
      v = v * (1 - blush) + (c === PINK ? blush : 0);
      w[i * 5 + c] = v;
    }
  }
  return w;
}

const REST = { l: 0, r: 0, ears: 0, wave: 0 };
const POSES = [
  { l: 1, r: -1, ears: 0, wave: 0 }, // left foot forward
  { l: -1, r: 1, ears: 0, wave: 0 }, // right foot forward
  { l: 0, r: 0, ears: 1, wave: 0 }, // ears swept back
  { l: 0, r: 0, ears: 0, wave: 1 }, // left paw up
];
const skins = {};
// Builds (once per kind) the skin geometry with its morphs and paint weights.
function skin(grumpy) {
  const key = grumpy ? 'g' : 'h';
  if (skins[key]) return skins[key];
  const geo = new THREE.SphereGeometry(1, SEG_W, SEG_H);
  const dirs = geo.attributes.position.array.slice();
  const rest = shapes(grumpy, REST);
  const base = wrap(rest, dirs);
  geo.setAttribute('position', new THREE.BufferAttribute(base.pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(base.nor, 3));
  geo.morphAttributes.position = [];
  geo.morphAttributes.normal = [];
  for (const pose of POSES) {
    const m = wrap(shapes(grumpy, pose), dirs, base);
    geo.morphAttributes.position.push(new THREE.BufferAttribute(m.pos, 3));
    geo.morphAttributes.normal.push(new THREE.BufferAttribute(m.nor, 3));
  }
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(base.pos.length), 3));
  geo.computeBoundingSphere();
  geo.boundingSphere.radius = 1.4;
  // Where to pin the face: a point on the skin and the way it faces.
  const pin = (x, y, z) => {
    const l = Math.hypot(x - C0[0], y - C0[1], z - C0[2]);
    const d = [(x - C0[0]) / l, (y - C0[1]) / l, (z - C0[2]) / l];
    const o = wrap(rest, d);
    return { p: new THREE.Vector3().fromArray(o.pos), n: new THREE.Vector3().fromArray(o.nor) };
  };
  skins[key] = { geo, weights: paintWeights(rest, base.pos, base.nor, grumpy), pin };
  return skins[key];
}

const WHITE = new THREE.Color(0xffffff), BLUSH = new THREE.Color(0xff8fb0);
// Colours the whole fighter from two picks: its fur and its accent.
export function paintFighter(f, fur, accent) {
  const u = f.userData;
  const pal = [new THREE.Color(fur), null, new THREE.Color(accent), null, null];
  pal[LIGHT] = pal[FUR].clone().lerp(WHITE, 0.72);
  pal[PINK] = pal[LIGHT].clone().lerp(BLUSH, 0.8);
  pal[DARK] = pal[FUR].clone().multiplyScalar(0.3);
  // vertex colours are stored linear
  const col = u.geo.attributes.color, w = u.weights;
  for (let i = 0; i < col.count; i++) {
    let r = 0, g = 0, b = 0;
    for (let c = 0; c < 5; c++) { const k = w[i * 5 + c]; r += pal[c].r * k; g += pal[c].g * k; b += pal[c].b * k; }
    col.setXYZ(i, r, g, b);
  }
  col.needsUpdate = true;
  u.body.emissive.set(accent);
}

// mood: 'happy' is the bunny-eared one; 'grumpy' its pointy-eared cousin.
export function makeFighter(fur, accent, mood = 'happy') {
  const grumpy = mood === 'grumpy';
  const g = new THREE.Group();
  const base = skin(grumpy);
  // Every fighter gets its own copy of the colours, and shares everything else.
  const geo = base.geo.clone();
  const body = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0, emissive: accent, emissiveIntensity: 0.06 });
  const mesh = new THREE.Mesh(geo, body);
  // Everything that squashes and stretches together lives in `torso`.
  const torso = new THREE.Group();
  torso.add(mesh);
  g.add(torso);

  // The face.
  const ink = new THREE.MeshBasicMaterial({ color: 0x14121c });
  const white = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const nosePink = new THREE.MeshBasicMaterial({ color: 0xff7fa8 });
  const blob = (r, x, y, z, m, sx, sy, sz, parent) => {
    const o = new THREE.Mesh(new THREE.SphereGeometry(r, 18, 12), m);
    o.position.set(x, y, z);
    o.scale.set(sx, sy, sz);
    parent.add(o);
    return o;
  };
  const FWD = new THREE.Vector3(0, 0, -1);
  const stick = (obj, x, y, z, sink = 0) => { // puts obj on the skin, facing out
    const at = base.pin(x, y, z);
    obj.position.copy(at.p).addScaledVector(at.n, -sink);
    obj.quaternion.setFromUnitVectors(FWD, at.n);
    torso.add(obj);
    return obj;
  };
  const eyes = [];
  for (const sx of [-1, 1]) {
    const eye = stick(new THREE.Group(), sx * 0.215, 0.03, -0.5, 0.035);
    blob(0.13, 0, 0, 0, ink, 1, 1.3, 0.45, eye);
    blob(0.055, sx * -0.035, 0.075, -0.045, white, 1, 1, 0.5, eye); // big sparkle
    blob(0.026, sx * 0.05, -0.07, -0.05, white, 1, 1, 0.5, eye);
    blob(0.016, sx * -0.05, -0.105, -0.05, white, 1, 1, 0.5, eye);
    eyes.push(eye);
    if (grumpy) {
      const brow = stick(new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.055, 0.05), ink), sx * 0.2, 0.23, -0.5, 0.005);
      brow.rotateZ(sx * 0.5);
    }
  }
  stick(blob(0.024, 0, 0, 0, nosePink, 1.25, 0.8, 0.6, torso), 0, -0.1, -0.6, 0.004);
  // Mouth: two little arcs side by side make a cat smile; flipped, a pout.
  for (const sx of [-1, 1]) {
    const arc = stick(new THREE.Mesh(new THREE.TorusGeometry(0.037, 0.011, 6, 14, Math.PI), ink), sx * 0.037, grumpy ? -0.2 : -0.148, -0.6, 0.002);
    arc.rotateZ(grumpy ? 0 : Math.PI);
  }
  if (grumpy) {
    const fang = stick(new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.06, 6), white), 0.075, -0.2, -0.6, 0.01);
    fang.rotateX(Math.PI);
  }
  const mount = new THREE.Group();
  mount.position.set(0.56, -0.2, -0.44);
  mount.scale.setScalar(0.85);
  g.add(mount);
  g.userData = { body, mesh, geo, weights: base.weights, mount, eyes, torso, grumpy };
  paintFighter(g, fur, accent);
  return g;
}

// Idle breathing and blinking, floppy ears, and a walk cycle.
// `stride` advances with distance walked; `moving` is 0..1; `wave` 0..1 lifts a paw.
export function animateFighter(f, time, stride = 0, moving = 0, wave = 0) {
  const u = f.userData, inf = u.mesh.morphTargetInfluences;
  const s = Math.sin(stride) * moving;
  inf[0] = Math.max(0, s);
  inf[1] = Math.max(0, -s);
  // Ears trail behind when running and twitch now and then when still.
  inf[2] = Math.min(1, 0.75 * moving + Math.max(0, Math.sin(time * 1.3)) ** 12 * 0.45);
  inf[3] = wave;
  const breathe = Math.sin(time * 3) * 0.02 + Math.abs(Math.sin(stride)) * 0.05 * moving;
  u.torso.scale.set(1 - breathe * 0.6, 1 + breathe, 1 - breathe * 0.6);
  u.torso.position.y = Math.abs(Math.sin(stride)) * 0.06 * moving;
  u.torso.rotation.z = Math.sin(stride) * 0.05 * moving;
  const blink = (time % 3.3) < 0.13 ? 0.1 : 1;
  for (const e of u.eyes) e.scale.y = blink;
}

// Puts a weapon model in the fighter's paw (replacing the previous one).
export function holdWeapon(fighter, model) {
  const m = fighter.userData.mount;
  while (m.children.length) m.remove(m.children[0]);
  m.add(model);
}
