import * as THREE from 'three';

// The sidearm is always carried. Everything else is picked up from its pad
// in the arena (`give` is the spare ammo a pad hands out).
// reload.type 'mag' swaps a magazine; 'shell' loads one round at a time.
export const WEAPONS = [
  { id: 'pistol', name: 'Sidearm', mag: 12, give: Infinity, rate: 0.17, dmg: 9, pellets: 1, spread: 0.008, auto: false, color: 0x7de3ff, snd: 'pistol', chamber: true, reload: { type: 'mag', t: 1.35, tEmpty: 1.8 } },
  { id: 'rifle', name: 'Pulse rifle', mag: 30, give: 60, rate: 0.095, dmg: 7, pellets: 1, spread: 0.014, auto: true, color: 0x9fe8ff, snd: 'rifle', chamber: true, reload: { type: 'mag', t: 1.9, tEmpty: 2.45 } },
  { id: 'shotgun', name: 'Shotgun', mag: 6, give: 12, rate: 0.8, dmg: 6, pellets: 9, spread: 0.075, auto: false, color: 0xffc66b, snd: 'shotgun', reload: { type: 'shell', start: 0.35, each: 0.48, end: 0.45 } },
  { id: 'launcher', name: 'Grenade launcher', mag: 4, give: 4, rate: 0.85, dmg: 65, pellets: 1, spread: 0, auto: false, color: 0x9dff6b, snd: 'launch', grenade: true, reload: { type: 'mag', t: 2.3, tEmpty: 2.3 } },
  { id: 'rail', name: 'Railgun', mag: 3, give: 3, rate: 1.3, dmg: 55, pellets: 1, spread: 0, auto: false, color: 0xff7de9, snd: 'rail', rail: true, reload: { type: 'mag', t: 2.0, tEmpty: 2.0 } },
  // `bounces`: the shot ricochets off walls. `range`: how far it reaches. `flame`: drawn as fire instead of a tracer.
  { id: 'bouncer', name: 'Bouncer', mag: 18, give: 36, rate: 0.16, dmg: 10, pellets: 1, spread: 0.01, auto: true, color: 0x6bffd8, snd: 'bouncer', bounces: 3, chamber: true, reload: { type: 'mag', t: 1.8, tEmpty: 2.2 } },
  { id: 'minigun', name: 'Storm gun', mag: 90, give: 90, rate: 0.05, dmg: 4, pellets: 1, spread: 0.032, auto: true, color: 0xff9a3d, snd: 'minigun', reload: { type: 'mag', t: 2.8, tEmpty: 2.8 } },
  { id: 'flamer', name: 'Flamethrower', mag: 60, give: 60, rate: 0.06, dmg: 3, pellets: 2, spread: 0.1, auto: true, color: 0xff6a2a, snd: 'flame', range: 10, flame: true, reload: { type: 'mag', t: 2.4, tEmpty: 2.4 } },
];
export const weaponIndex = (id) => WEAPONS.findIndex((w) => w.id === id);

// What a fighter carries. Both the player and the bot start a round like this.
export const newInventory = () => ({
  weapon: 0,
  ammo: WEAPONS.map((w, i) => (i === 0 ? w.mag : 0)),
  reserve: WEAPONS.map((w, i) => (i === 0 ? Infinity : 0)),
  owned: WEAPONS.map((w, i) => i === 0),
});

// Fists: the melee option every fighter always has. Put the gun away and the
// fire button throws punches instead.
export const MELEE = { name: 'Fists', dmg: 30, range: 2.3, cooldown: 0.34 };

const METAL = new THREE.MeshLambertMaterial({ color: 0x2a303c, emissive: 0x0e1118 });
const STEEL = new THREE.MeshLambertMaterial({ color: 0x8591a6, emissive: 0x181d28 });
const GRIP = new THREE.MeshLambertMaterial({ color: 0x14161c, emissive: 0x08090c });
const WOOD = new THREE.MeshLambertMaterial({ color: 0x7a5232, emissive: 0x1c1108 });
const glowMats = {}, tintMats = {};
function glow(color) {
  if (!glowMats[color]) glowMats[color] = new THREE.MeshBasicMaterial({ color });
  return glowMats[color];
}
// Painted body panels: dark metal with a wash of the weapon's own colour.
function tint(color) {
  if (!tintMats[color]) {
    const c = new THREE.Color(0x2a303c).lerp(new THREE.Color(color), 0.09);
    tintMats[color] = new THREE.MeshLambertMaterial({ color: c, emissive: c.clone().multiplyScalar(0.2) });
  }
  return tintMats[color];
}

// Joins many small pieces into one mesh per material, so a detailed gun still
// costs only a handful of draw calls.
function mergeParts(parts) {
  const out = [], by = new Map();
  for (const p of parts) { if (!by.has(p.m)) by.set(p.m, []); by.get(p.m).push(p.geo); }
  for (const [m, geos] of by) {
    let nv = 0, ni = 0;
    for (const g of geos) { nv += g.attributes.position.count; ni += g.index.count; }
    const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), idx = new Uint16Array(ni);
    let v = 0, k = 0;
    for (const g of geos) {
      pos.set(g.attributes.position.array, v * 3);
      nor.set(g.attributes.normal.array, v * 3);
      for (let j = 0; j < g.index.count; j++) idx[k++] = g.index.array[j] + v;
      v += g.attributes.position.count;
      g.dispose();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    out.push(new THREE.Mesh(geo, m));
  }
  return out;
}

// Builds a weapon out of boxes and tubes. Local -Z is the muzzle direction,
// sizes are in metres. userData.mag is the part that leaves the gun on reload
// and userData.slide the part that racks back (slide, bolt handle or pump).
export function buildWeapon(id) {
  const w = WEAPONS[weaponIndex(id)];
  const g = new THREE.Group();
  const lit = glow(w.color), body = tint(w.color);
  const parts = [], _m = new THREE.Matrix4(), _e = new THREE.Euler(), _q = new THREE.Quaternion(), ONE = new THREE.Vector3(1, 1, 1);
  const put = (geo, m, x, y, z, rx) => {
    _m.compose(new THREE.Vector3(x, y, z), _q.setFromEuler(_e.set(rx, 0, 0)), ONE);
    parts.push({ geo: geo.applyMatrix4(_m), m });
  };
  // fixed pieces
  const box = (sx, sy, sz, x, y, z, m = METAL, rx = 0) => put(new THREE.BoxGeometry(sx, sy, sz), m, x, y, z, rx);
  const tube = (r, len, x, y, z, m = STEEL, seg = 10, r2 = r) => put(new THREE.CylinderGeometry(r2, r, len, seg).rotateX(Math.PI / 2), m, x, y, z, 0);
  // moving pieces (magazine, slide): their own meshes
  const mov = (geo, m, x, y, z, rx = 0) => {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z); mesh.rotation.x = rx;
    g.add(mesh);
    return mesh;
  };
  const B = (sx, sy, sz) => new THREE.BoxGeometry(sx, sy, sz);
  const grip = (z, y = -0.075) => { box(0.034, 0.095, 0.042, 0, y, z, GRIP, 0.25); box(0.036, 0.012, 0.046, 0, y - 0.045, z + 0.012, METAL, 0.25); };
  const guard = (z, y = -0.04) => { box(0.008, 0.006, 0.06, 0, y - 0.012, z, METAL); box(0.008, 0.028, 0.006, 0, y, z - 0.03, METAL); };
  const stock = (z, m = METAL) => { box(0.036, 0.05, 0.2, 0, -0.012, z, m); box(0.042, 0.09, 0.026, 0, -0.022, z + 0.11, GRIP); };
  let mag, slide;
  if (id === 'pistol') {
    box(0.03, 0.03, 0.17, 0, 0, -0.05, STEEL);
    box(0.034, 0.008, 0.1, 0, 0.004, -0.07, lit);
    box(0.022, 0.02, 0.06, 0, -0.024, -0.1, body); // under-barrel light
    box(0.016, 0.014, 0.004, 0, -0.024, -0.131, lit);
    tube(0.009, 0.03, 0, 0.034, -0.168, STEEL, 8);
    box(0.032, 0.11, 0.048, 0, -0.065, 0.02, GRIP, 0.18);
    box(0.036, 0.012, 0.052, 0, -0.118, 0.03, METAL, 0.18);
    guard(-0.03, -0.028);
    slide = mov(B(0.036, 0.042, 0.2), METAL, 0, 0.035, -0.06);
    for (const z of [0.07, 0.085]) { const s2 = new THREE.Mesh(B(0.038, 0.03, 0.005), STEEL); s2.position.set(0, 0, z); slide.add(s2); } // serrations
    const sight = new THREE.Mesh(B(0.006, 0.01, 0.01), lit); sight.position.set(0, 0.026, -0.09); slide.add(sight);
    mag = mov(B(0.024, 0.1, 0.034), STEEL, 0, -0.07, 0.02, 0.18);
  } else if (id === 'rifle') {
    box(0.05, 0.07, 0.34, 0, 0, -0.08, body);
    box(0.052, 0.03, 0.12, 0, -0.03, -0.1, METAL);
    box(0.046, 0.05, 0.22, 0, 0, -0.34, METAL);
    box(0.054, 0.008, 0.16, 0, 0.012, -0.34, lit);
    for (const z of [-0.27, -0.33, -0.39]) box(0.05, 0.03, 0.012, 0, -0.012, z, GRIP); // vents
    tube(0.011, 0.24, 0, 0.008, -0.55, STEEL, 8);
    tube(0.018, 0.07, 0, 0.008, -0.65, METAL, 8);
    box(0.02, 0.012, 0.36, 0, 0.041, -0.12, METAL); // top rail
    tube(0.019, 0.1, 0, 0.068, -0.08, METAL, 10); // optic
    box(0.012, 0.018, 0.02, 0, 0.05, -0.08, METAL);
    tube(0.015, 0.004, 0, 0.068, -0.131, lit, 10);
    box(0.008, 0.03, 0.01, 0, 0.05, -0.44, METAL);
    stock(0.19);
    grip(0.04);
    guard(-0.02);
    mag = mov(B(0.03, 0.14, 0.06), STEEL, 0, -0.1, -0.1, -0.12);
    slide = mov(B(0.064, 0.016, 0.03), STEEL, 0, 0.022, 0.0);
  } else if (id === 'shotgun') {
    box(0.052, 0.07, 0.3, 0, 0, -0.05, body);
    box(0.056, 0.01, 0.1, 0, 0.03, -0.05, lit);
    tube(0.017, 0.52, 0, 0.02, -0.42, STEEL, 10);
    tube(0.02, 0.03, 0, 0.02, -0.67, METAL, 10);
    tube(0.014, 0.42, 0, -0.016, -0.36, METAL, 8);
    box(0.012, 0.03, 0.012, 0, 0.002, -0.56, METAL); // barrel clamp
    box(0.006, 0.012, 0.008, 0, 0.042, -0.66, lit); // bead sight
    box(0.038, 0.062, 0.24, 0, -0.022, 0.2, WOOD);
    box(0.042, 0.09, 0.026, 0, -0.03, 0.33, GRIP);
    box(0.034, 0.085, 0.04, 0, -0.07, 0.06, WOOD, 0.3);
    guard(0.0);
    slide = mov(B(0.052, 0.046, 0.15), WOOD, 0, -0.016, -0.33);
    for (const z of [-0.05, 0, 0.05]) { const r = new THREE.Mesh(B(0.056, 0.05, 0.008), GRIP); r.position.set(0, 0, z); slide.add(r); }
    mag = mov(B(0.02, 0.02, 0.055), lit, 0, -0.045, -0.08); // a single shell
    mag.visible = false;
  } else if (id === 'launcher') {
    tube(0.05, 0.32, 0, 0.01, -0.26, STEEL, 14);
    tube(0.058, 0.035, 0, 0.01, -0.405, METAL, 14);
    tube(0.046, 0.006, 0, 0.01, -0.424, lit, 14);
    tube(0.055, 0.02, 0, 0.01, -0.2, METAL, 14);
    box(0.06, 0.08, 0.2, 0, 0, 0.02, body);
    box(0.064, 0.01, 0.12, 0, 0.02, 0.02, lit);
    box(0.012, 0.05, 0.012, 0, 0.085, -0.3, METAL); // leaf sight
    box(0.03, 0.008, 0.012, 0, 0.11, -0.3, lit);
    box(0.03, 0.04, 0.1, 0, -0.06, -0.24, GRIP); // fore grip
    stock(0.2);
    grip(0.07, -0.08);
    mag = mov(new THREE.CylinderGeometry(0.068, 0.068, 0.1, 6).rotateX(Math.PI / 2), METAL, 0, -0.005, -0.06);
    for (let i = 0; i < 6; i++) {
      const a = (i + 0.5) / 6 * Math.PI * 2, c = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.104, 8).rotateX(Math.PI / 2), i % 2 ? STEEL : lit);
      c.position.set(Math.cos(a) * 0.044, Math.sin(a) * 0.044, 0); mag.add(c);
    }
    slide = mov(B(0.1, 0.02, 0.04), STEEL, 0, 0.065, -0.14);
  } else if (id === 'bouncer') {
    box(0.055, 0.08, 0.32, 0, 0, -0.06, body);
    box(0.059, 0.012, 0.2, 0, 0.012, -0.06, lit);
    tube(0.02, 0.28, 0, 0.01, -0.35, STEEL, 10);
    for (const z of [-0.26, -0.34, -0.42]) { tube(0.04, 0.016, 0, 0.01, z, METAL, 12); tube(0.034, 0.02, 0, 0.01, z, lit, 12); }
    tube(0.034, 0.05, 0, 0.01, -0.5, METAL, 12, 0.022); // flared muzzle
    box(0.02, 0.012, 0.2, 0, 0.046, -0.08, METAL);
    box(0.008, 0.02, 0.01, 0, 0.06, -0.16, lit);
    stock(0.19);
    grip(0.04);
    guard(-0.02);
    mag = mov(B(0.034, 0.11, 0.07), STEEL, 0, -0.09, -0.1);
    slide = mov(B(0.07, 0.016, 0.03), STEEL, 0, 0.045, 0.02);
  } else if (id === 'minigun') {
    box(0.09, 0.1, 0.3, 0, 0, 0.0, body);
    box(0.094, 0.012, 0.18, 0, 0.02, 0.0, lit);
    for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; tube(0.011, 0.46, Math.cos(a) * 0.03, Math.sin(a) * 0.03, -0.36, STEEL, 6); }
    tube(0.008, 0.46, 0, 0, -0.36, METAL, 6);
    tube(0.047, 0.03, 0, 0, -0.2, METAL, 12);
    tube(0.045, 0.012, 0, 0, -0.23, lit, 12);
    tube(0.047, 0.025, 0, 0, -0.4, METAL, 12);
    tube(0.047, 0.03, 0, 0, -0.57, METAL, 12);
    box(0.014, 0.05, 0.014, 0, 0.07, -0.04, METAL); box(0.014, 0.05, 0.014, 0, 0.07, 0.1, METAL); // carry handle
    box(0.022, 0.018, 0.17, 0, 0.1, 0.03, GRIP);
    box(0.034, 0.09, 0.04, 0, -0.02, 0.19, GRIP, 0.5); // rear grip
    mag = mov(new THREE.CylinderGeometry(0.07, 0.07, 0.11, 12).rotateX(Math.PI / 2), STEEL, 0, -0.1, 0.0); // drum
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.114, 10).rotateX(Math.PI / 2), lit); mag.add(cap);
    slide = mov(B(0.1, 0.02, 0.05), STEEL, 0, 0.06, -0.1);
  } else if (id === 'flamer') {
    box(0.06, 0.08, 0.3, 0, 0, -0.04, body);
    tube(0.017, 0.34, 0, 0.012, -0.36, STEEL, 8);
    tube(0.012, 0.3, 0, -0.022, -0.34, METAL, 6); // fuel line
    tube(0.034, 0.07, 0, 0.012, -0.55, METAL, 10, 0.02); // nozzle
    tube(0.026, 0.006, 0, 0.012, -0.587, lit, 10);
    box(0.014, 0.014, 0.03, 0, -0.03, -0.56, lit); // pilot light
    box(0.03, 0.04, 0.09, 0, -0.055, -0.2, GRIP);
    box(0.02, 0.012, 0.16, 0, 0.046, -0.04, METAL);
    stock(0.2);
    grip(0.1, -0.08);
    mag = mov(new THREE.CylinderGeometry(0.05, 0.05, 0.2, 12), body, 0, -0.14, 0.02); // fuel tank
    for (const y of [-0.06, 0.06]) { const b = new THREE.Mesh(new THREE.CylinderGeometry(0.053, 0.053, 0.02, 12), lit); b.position.y = y; mag.add(b); }
    const capT = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.03, 0.03, 8), METAL); capT.position.y = 0.11; mag.add(capT);
    slide = mov(B(0.07, 0.02, 0.05), STEEL, 0, 0.05, 0.0);
  } else {
    // railgun
    box(0.06, 0.09, 0.3, 0, 0, -0.02, body);
    box(0.02, 0.026, 0.62, 0, 0.032, -0.45, STEEL);
    box(0.02, 0.026, 0.62, 0, -0.032, -0.45, STEEL);
    box(0.012, 0.03, 0.56, 0, 0, -0.44, lit);
    for (const z of [-0.24, -0.36, -0.48, -0.6]) { box(0.044, 0.1, 0.03, 0, 0, z, METAL); box(0.048, 0.02, 0.016, 0, 0, z, lit); } // coils
    box(0.03, 0.11, 0.04, 0, 0, -0.75, METAL);
    tube(0.02, 0.2, 0, 0.085, -0.02, METAL, 10); // scope
    tube(0.024, 0.03, 0, 0.085, -0.12, METAL, 10);
    tube(0.018, 0.004, 0, 0.085, -0.137, lit, 10);
    box(0.012, 0.03, 0.02, 0, 0.058, 0.03, METAL); box(0.012, 0.03, 0.02, 0, 0.058, -0.07, METAL);
    stock(0.22);
    grip(0.08, -0.085);
    guard(0.02, -0.05);
    mag = mov(B(0.04, 0.08, 0.1), lit, 0, -0.08, -0.05); // power cell
    const shell = new THREE.Mesh(B(0.046, 0.03, 0.106), METAL); shell.position.y = -0.03; mag.add(shell);
    slide = mov(B(0.066, 0.02, 0.05), STEEL, 0, 0.055, 0.02);
  }
  for (const m of mergeParts(parts)) g.add(m);
  g.userData = { mag, slide, magRest: mag.position.clone(), slideRest: slide.position.clone(), id };
  return g;
}
