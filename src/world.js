import * as THREE from 'three';

// Half the arena side (playable area: -ARENA..ARENA on X and Z).
export const ARENA = 28;

// All level collision is axis-aligned boxes.
// { min, max, mesh, floor }
export const boxes = [];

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
  };
  const [base, line, accent] = defs[kind];
  mats[kind] = new THREE.MeshLambertMaterial({ map: gridTexture(base, line, accent) });
  return mats[kind];
}

function addBox(scene, x0, y0, z0, x1, y1, z1, kind, extra = {}) {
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
  scene.add(mesh);
  const b = {
    min: new THREE.Vector3(x0, y0, z0),
    max: new THREE.Vector3(x1, y1, z1),
    mesh,
    ...extra,
  };
  boxes.push(b);
  return b;
}

export const SPAWNS = [
  [0, -25], [0, 25], [-25, 0], [25, 0], [-24, 24], [24, -24],
];
// Pick-up pads, arena-shooter style: each weapon lives at fixed spots and has
// to be collected there. `y` is the height of the surface the pad sits on.
// The railgun and one health pack are on the high platforms, which can only
// be reached with portals.
export const PADS = [
  { kind: 'rifle', p: [-22, 0, 10] },
  { kind: 'rifle', p: [22, 0, -10] },
  { kind: 'shotgun', p: [22, 0, 10] },
  { kind: 'shotgun', p: [-22, 0, -10] },
  { kind: 'launcher', p: [0, 1, 0] },
  { kind: 'rail', p: [24, 3.2, 24] },
  { kind: 'health', p: [-24, 3.2, -24] },
  { kind: 'health', p: [-12, 0, 0] },
  { kind: 'health', p: [12, 0, 0] },
];

export function buildWorld(scene) {
  const A = ARENA, T = 2, H = 9;
  addBox(scene, -A - T, -1, -A - T, A + T, 0, A + T, 'floor', { floor: true });
  // Outer walls
  addBox(scene, -A - T, 0, -A - T, A + T, H, -A, 'wall');
  addBox(scene, -A - T, 0, A, A + T, H, A + T, 'wall');
  addBox(scene, -A - T, 0, -A, -A, H, A, 'wall');
  addBox(scene, A, 0, -A, A + T, H, A, 'wall');
  // Central pillars
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    addBox(scene, sx * 9 - 1.5, 0, sz * 9 - 1.5, sx * 9 + 1.5, 5, sz * 9 + 1.5, 'block');
  }
  // Long walls
  addBox(scene, -21, 0, -15, -10, 4.5, -14, 'block');
  addBox(scene, 10, 0, 14, 21, 4.5, 15, 'block');
  addBox(scene, -15, 0, 8, -14, 4.5, 19, 'block');
  addBox(scene, 14, 0, -19, 15, 4.5, -8, 'block');
  // Low cover (jumpable, too short for portals)
  const covers = [[0, -15], [0, 15], [-17, 0], [17, 0], [-6, 20], [6, -20], [20, 6], [-20, -6]];
  for (const [x, z] of covers) addBox(scene, x - 1.2, 0, z - 1.2, x + 1.2, 1.2, z + 1.2, 'cover');
  // Low central platform
  addBox(scene, -3, 0, -3, 3, 1, 3, 'deck');
  // Overhead slabs between the pillars: their undersides are the ceilings.
  addBox(scene, -7.5, 5, -10.5, 7.5, 5.6, -7.5, 'deck');
  addBox(scene, -7.5, 5, 7.5, 7.5, 5.6, 10.5, 'deck');
  // High platforms in two corners
  addBox(scene, 20, 0, 20, A, 3.2, A, 'deck');
  addBox(scene, -A, 0, -A, -20, 3.2, -20, 'deck');

  // Lights
  scene.add(new THREE.HemisphereLight(0x8fa8ff, 0x2a2238, 1.9));
  const sun = new THREE.DirectionalLight(0xffffff, 1.7);
  sun.position.set(12, 30, 8);
  scene.add(sun);
  const lamps = [[-20, 0x3fd6c8], [20, 0xb48cff]];
  for (const [x, col] of lamps) for (const z of [-20, 20]) {
    const l = new THREE.PointLight(col, 260, 45, 2);
    l.position.set(x, 7, z);
    scene.add(l);
  }
  scene.background = new THREE.Color(0x05070d);
  scene.fog = new THREE.Fog(0x05070d, 40, 110);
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
