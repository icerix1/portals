import * as THREE from 'three';

// Half the arena side (playable area: -ARENA..ARENA on X and Z).
export const ARENA = 28;

// All level collision is axis-aligned boxes: { min, max, mesh, floor, mover }.
// The array is refilled in place whenever an arena is loaded.
export const boxes = [];

// The arena being played. `movers` are the boxes that slide or rise when the
// arena shifts; `pads` are the pick-up spots (see buildArena below).
export const arena = { index: -1, name: '', pads: [], movers: [], spawn: { player: [0, 22], bot: [0, -22] }, shift: 0 };

// Lights and the floor material, so events can dim or tint them.
export const lights = [];
export let floorMat = null;

let group = null;

function gridTexture(base, line, accent) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = base;
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = accent;
  g.fillRect(8, 8, 112, 112);
  g.fillStyle = base;
  g.fillRect(11, 11, 106, 106);
  g.strokeStyle = line;
  g.lineWidth = 4;
  g.strokeRect(2, 2, 124, 124);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const mats = {};
function material(kind) {
  if (mats[kind]) return mats[kind];
  const defs = {
    floor: ['#141a26', '#2b3a55', '#182030'],
    wall: ['#1b2233', '#3fd6c8', '#222b40'],
    block: ['#2a2440', '#b48cff', '#332c4d'],
    cover: ['#3a2a22', '#ffb347', '#463328'],
    deck: ['#1d3036', '#6dffb0', '#243b42'],
    shift: ['#3a2f14', '#f2c230', '#4a3c1a'], // the parts that move
  };
  const [base, line, accent] = defs[kind];
  mats[kind] = new THREE.MeshLambertMaterial({ map: gridTexture(base, line, accent), emissive: 0x000000 });
  return mats[kind];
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
  const mesh = new THREE.Mesh(geo, material(kind));
  mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  group.add(mesh);
  const b = { min: new THREE.Vector3(x0, y0, z0), max: new THREE.Vector3(x1, y1, z1), mesh, ...extra };
  boxes.push(b);
  return b;
}
// A box that travels by (dx, dy, dz) when the arena shifts. Rising pieces
// are built sunk into the floor so nothing is left hanging. Returns its index.
function addMover(x0, y0, z0, x1, y1, z1, dx, dy, dz) {
  const box = addBox(x0, y0, z0, x1, y1, z1, 'shift', { mover: true });
  arena.movers.push({ box, from: box.min.clone(), size: box.max.clone().sub(box.min), d: new THREE.Vector3(dx, dy, dz) });
  return arena.movers.length - 1;
}

function shell() {
  const A = ARENA, T = 2, H = 9;
  addBox(-A - T, -1, -A - T, A + T, 0, A + T, 'floor', { floor: true });
  addBox(-A - T, 0, -A - T, A + T, H, -A, 'wall');
  addBox(-A - T, 0, A, A + T, H, A + T, 'wall');
  addBox(-A - T, 0, -A, -A, H, A, 'wall');
  addBox(A, 0, -A, A + T, H, A, 'wall');
}

// Pads: { kind, p: [x, y, z], on } where y is the surface height and `on` is
// the mover the pad rides, if any. Kinds: a weapon id, 'health' or 'power'.
const ARENAS = [
  {
    name: 'Grid',
    build() {
      shell();
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) addBox(sx * 9 - 1.5, 0, sz * 9 - 1.5, sx * 9 + 1.5, 5, sz * 9 + 1.5, 'block');
      // Two long walls slide, two stay.
      addMover(-21, 0, -15, -10, 4.5, -14, 6, 0, 0);
      addMover(10, 0, 14, 21, 4.5, 15, -6, 0, 0);
      addBox(-15, 0, 8, -14, 4.5, 19, 'block');
      addBox(14, 0, -19, 15, 4.5, -8, 'block');
      // Four covers grow into walls tall enough for portals; four stay low.
      for (const [x, z] of [[0, -15], [0, 15], [-17, 0], [17, 0]]) addMover(x - 1.2, -2, z - 1.2, x + 1.2, 1.2, z + 1.2, 0, 2, 0);
      for (const [x, z] of [[-6, 20], [6, -20], [20, 6], [-20, -6]]) addBox(x - 1.2, 0, z - 1.2, x + 1.2, 1.2, z + 1.2, 'cover');
      // The central platform rises, taking its weapon with it.
      const centre = addMover(-3, -2, -3, 3, 1, 3, 0, 2, 0);
      // Overhead slabs between the pillars: their undersides are the ceilings.
      addBox(-7.5, 5, -10.5, 7.5, 5.6, -7.5, 'deck');
      addBox(-7.5, 5, 7.5, 7.5, 5.6, 10.5, 'deck');
      // High platforms in two corners.
      addBox(20, 0, 20, ARENA, 3.2, ARENA, 'deck');
      addBox(-ARENA, 0, -ARENA, -20, 3.2, -20, 'deck');
      arena.spawn = { player: [0, 22], bot: [0, -22] };
      arena.pads = [
        { kind: 'rifle', p: [-22, 0, 10] }, { kind: 'rifle', p: [22, 0, -10] },
        { kind: 'shotgun', p: [22, 0, 10] }, { kind: 'shotgun', p: [-22, 0, -10] },
        { kind: 'launcher', p: [0, 1, 0], on: centre },
        { kind: 'rail', p: [24, 3.2, 24] },
        { kind: 'health', p: [-24, 3.2, -24] }, { kind: 'health', p: [-12, 0, 0] }, { kind: 'health', p: [12, 0, 0] },
        { kind: 'power', p: [5, 0, 9] }, { kind: 'power', p: [-5, 0, -9] },
      ];
    },
  },
  {
    // A stepped tower in the middle and terraces in two corners: more height
    // to fight over, more floors and ceilings for portals.
    name: 'Stacks',
    build() {
      shell();
      addBox(-7, 0, -7, 7, 1.2, 7, 'deck');
      addBox(-4.5, 0, -4.5, 4.5, 2.4, 4.5, 'deck');
      const top = addMover(-2, -2, -2, 2, 3.6, 2, 0, 2, 0);
      // Corner terraces with steps up to them.
      addBox(18, 0, 18, ARENA, 3.2, ARENA, 'deck');
      addBox(14, 0, 20, 18, 1.1, 26, 'cover');
      addBox(16, 0, 20, 18, 2.2, 26, 'cover');
      addBox(-ARENA, 0, -ARENA, -18, 3.2, -18, 'deck');
      addBox(-18, 0, -26, -14, 1.1, -20, 'cover');
      addBox(-18, 0, -26, -16, 2.2, -20, 'cover');
      // Tall pillars in the other corners.
      addBox(-22, 0, 16, -18, 6, 20, 'block');
      addBox(18, 0, -20, 22, 6, -16, 'block');
      // Side walls that slide along the arena.
      addMover(-17, 0, -8, -16, 4.5, 4, 0, 0, 8);
      addMover(16, 0, -4, 17, 4.5, 8, 0, 0, -8);
      // Bridges overhead.
      addBox(-15, 5.4, -1.5, -4.5, 6, 1.5, 'deck');
      addBox(4.5, 5.4, -1.5, 15, 6, 1.5, 'deck');
      for (const [x, z] of [[-10, 16], [10, -16], [10, 16], [-10, -16]]) addBox(x - 1.2, 0, z - 1.2, x + 1.2, 1.2, z + 1.2, 'cover');
      for (const [x, z] of [[0, 14], [0, -14]]) addMover(x - 1.6, -2, z - 1.2, x + 1.6, 1.2, z + 1.2, 0, 2, 0);
      arena.spawn = { player: [0, 24], bot: [0, -24] };
      arena.pads = [
        { kind: 'rifle', p: [-23, 0, 6] }, { kind: 'rifle', p: [23, 0, -6] },
        { kind: 'shotgun', p: [5.8, 1.2, 0] }, { kind: 'shotgun', p: [-5.8, 1.2, 0] },
        { kind: 'launcher', p: [23, 3.2, 23] },
        { kind: 'rail', p: [0, 3.6, 0], on: top },
        { kind: 'health', p: [-23, 3.2, -23] }, { kind: 'health', p: [0, 1.2, 5.8] }, { kind: 'health', p: [0, 1.2, -5.8] },
        { kind: 'power', p: [23, 0, 8] }, { kind: 'power', p: [-23, 0, -8] },
      ];
    },
  },
];
export const ARENA_COUNT = ARENAS.length;

// Call once: lights, fog and the container for the level geometry.
export function initWorld(scene) {
  group = new THREE.Group();
  scene.add(group);
  floorMat = material('floor');
  const add = (l) => { scene.add(l); lights.push({ light: l, base: l.intensity }); return l; };
  add(new THREE.HemisphereLight(0x8fa8ff, 0x2a2238, 1.9));
  add(new THREE.DirectionalLight(0xffffff, 1.7)).position.set(12, 30, 8);
  for (const [x, col] of [[-20, 0x3fd6c8], [20, 0xb48cff]]) for (const z of [-20, 20]) {
    add(new THREE.PointLight(col, 260, 45, 2)).position.set(x, 7, z);
  }
  scene.background = new THREE.Color(0x05070d);
  scene.fog = new THREE.Fog(0x05070d, 40, 110);
}

export function loadArena(i) {
  for (const b of boxes) { group.remove(b.mesh); b.mesh.geometry.dispose(); }
  boxes.length = 0;
  arena.movers = [];
  arena.index = i;
  arena.name = ARENAS[i].name;
  arena.shift = 0;
  ARENAS[i].build();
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
