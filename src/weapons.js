import * as THREE from 'three';
import { TOY, STATION } from './look.js';

// The sidearm is always carried. Everything else is picked up from its pad
// in the arena (`give` is the spare ammo a pad hands out).
// reload.type 'mag' swaps a magazine; 'shell' loads one round at a time.
export const WEAPONS = [
  { id: 'pistol', name: 'Sidearm', mag: 12, give: Infinity, rate: 0.17, dmg: 9, pellets: 1, spread: 0.008, auto: false, color: 0x7de3ff, snd: 'pistol', chamber: true, reload: { type: 'mag', t: 1.35, tEmpty: 1.8 } },
  { id: 'rifle', name: 'Pulse rifle', mag: 30, give: 60, rate: 0.095, dmg: 7, pellets: 1, spread: 0.014, auto: true, color: 0x9fe8ff, snd: 'rifle', chamber: true, reload: { type: 'mag', t: 1.9, tEmpty: 2.45 } },
  { id: 'shotgun', name: 'Shotgun', mag: 6, give: 12, rate: 0.8, dmg: 6, pellets: 9, spread: 0.075, auto: false, color: 0xffc66b, snd: 'shotgun', reload: { type: 'shell', start: 0.35, each: 0.48, end: 0.45 } },
  { id: 'launcher', name: 'Grenade launcher', mag: 4, give: 4, rate: 0.85, dmg: 65, pellets: 1, spread: 0, auto: false, color: 0x9dff6b, snd: 'launch', grenade: true, reload: { type: 'mag', t: 2.3, tEmpty: 2.3 } },
  { id: 'rail', name: 'Railgun', mag: 3, give: 3, rate: 1.3, dmg: 55, pellets: 1, spread: 0, auto: false, color: 0xff7de9, snd: 'rail', rail: true, reload: { type: 'mag', t: 2.0, tEmpty: 2.0 } },
  { id: 'flamer', name: 'Flamethrower', mag: 60, give: 60, rate: 0.06, dmg: 3, pellets: 2, spread: 0.1, auto: true, color: 0xff6a2a, snd: 'flame', range: 10, flame: true, reload: { type: 'mag', t: 2.4, tEmpty: 2.4 } },
];
export const weaponIndex = (id) => WEAPONS.findIndex((w) => w.id === id);

// What a fighter carries. Both the player and the bot start a round like this.
export const newInventory = () => ({
  weapon: 0,
  ammo: WEAPONS.map((w, i) => (i === 0 ? w.mag : 0)),
  reserve: WEAPONS.map((w, i) => (i === 0 ? Infinity : 0)),
  owned: WEAPONS.map((w, i) => i === 0),
  // Two hands: at most two weapons. A slot holds a weapon index, or -1 for an
  // empty hand, which means fists.
  slots: [0, -1],
  slot: 0,
});

// Fists: the melee option every fighter always has. Put the gun away and the
// fire button throws punches instead.
export const MELEE = { name: 'Fists', dmg: 30, range: 2.3, cooldown: 0.34 };

const G_METAL = new THREE.MeshLambertMaterial({ color: 0x2a303c, emissive: 0x0e1118 });
const G_STEEL = new THREE.MeshLambertMaterial({ color: 0x8591a6, emissive: 0x181d28 });
const G_GRIP = new THREE.MeshLambertMaterial({ color: 0x14161c, emissive: 0x08090c });
const G_WOOD = new THREE.MeshLambertMaterial({ color: 0x7a5232, emissive: 0x1c1108 });
const glowMats = {}, tintMats = {};
function glow(color) {
  if (!glowMats[color]) glowMats[color] = new THREE.MeshBasicMaterial({ color });
  return glowMats[color];
}
// [main, panels, details] for each toy.
const TOY_PAL = {
  pistol: [0xff8a3d, 0x3f7fe0, 0xffc93c], rifle: [0x3f7fe0, 0xff8a3d, 0xffc93c], shotgun: [0xe2574c, 0xffc93c, 0x5fd6b0],
  launcher: [0x4fb884, 0xff8a3d, 0xffc93c], rail: [0xffc93c, 0xff8fb0, 0x4fb884], flamer: [0x5aa9ff, 0xff8fb0, 0xfff3a0],
};
// Toy plastic: bright, matt, with a little of its own colour in the shade.
const plasticMats = {};
function plastic(color) {
  if (!plasticMats[color]) plasticMats[color] = new THREE.MeshLambertMaterial({ color, emissive: new THREE.Color(color).multiplyScalar(0.22) });
  return plasticMats[color];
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
    for (const g of geos) { nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
    const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
    let v = 0, k = 0;
    for (const g of geos) {
      pos.set(g.attributes.position.array, v * 3);
      nor.set(g.attributes.normal.array, v * 3);
      const n = g.attributes.position.count;
      if (g.index) for (let j = 0; j < g.index.count; j++) idx[k++] = g.index.array[j] + v;
      else for (let j = 0; j < n; j++) idx[k++] = v + j;
      v += n;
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

// Builds a weapon. Local -Z is the muzzle direction, sizes are in metres.
// userData.mag is the part that leaves the gun on reload and userData.slide
// the part that racks back (slide, bolt handle or pump).
//
// Each gun starts from a side profile: an outline drawn in (forward, up)
// coordinates and cut out of a slab with bevelled edges, so it has a real
// silhouette instead of being a stack of boxes. Rings, balls, cones and tubes
// go on top. Every gun has one thing that only it has: the sidearm's emitter
// ring, the rifle's carry handle, the shotgun's twin flared barrels, the
// launcher's revolving drum, the railgun's coils and the flamethrower's tank.
export function buildWeapon(id) {
  const w = WEAPONS[weaponIndex(id)];
  const g = new THREE.Group();
  // On the station the guns are one family: a pale shell, dark grips, and the
  // weapon's own colour on its panels. The toy experiment has its own plastics.
  const pal = TOY ? TOY_PAL[id] : STATION ? [0xe4e8ee, w.color, w.color] : null;
  const lit = pal && TOY ? plastic(pal[2]) : glow(w.color), body = pal ? plastic(pal[1]) : tint(w.color);
  const METAL = pal ? plastic(pal[0]) : G_METAL, STEEL = pal ? plastic(TOY ? 0xf4f1ea : 0x9aa3b2) : G_STEEL;
  const GRIP = pal ? plastic(TOY ? 0x2d4fa8 : 0x232a38) : G_GRIP;
  const parts = [], _m = new THREE.Matrix4(), _e = new THREE.Euler(), _q = new THREE.Quaternion(), ONE = new THREE.Vector3(1, 1, 1);
  const put = (geo, m, x = 0, y = 0, z = 0, rx = 0) => {
    _m.compose(new THREE.Vector3(x, y, z), _q.setFromEuler(_e.set(rx, 0, 0)), ONE);
    parts.push({ geo: geo.applyMatrix4(_m), m });
  };
  // --- shapes. f = metres towards the muzzle, u = metres up. ---
  // an outline [[f, u], ...] cut from a slab `thick` wide
  const profGeo = (pts, thick, bevel = 0.006) => {
    const sh = new THREE.Shape();
    pts.forEach(([f, u], k) => (k ? sh.lineTo(f, u) : sh.moveTo(f, u)));
    sh.closePath();
    const depth = Math.max(0.002, thick - bevel * 2);
    const geo = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, steps: 1, curveSegments: 4 });
    geo.translate(0, 0, -depth / 2);
    geo.rotateY(Math.PI / 2); // the outline's "forward" becomes -Z
    return geo;
  };
  const prof = (pts, thick, m = METAL, bevel) => put(profGeo(pts, thick, bevel), m);
  const box = (sx, sy, sz, f, u, m = METAL, rx = 0, x = 0) => put(new THREE.BoxGeometry(sx, sy, sz), m, x, u, -f, rx);
  // a tube along the barrel from f0 to f1; r2 flares or tapers its front end
  const tube = (r, f0, f1, u, m = STEEL, x = 0, r2 = r, seg = 12) => put(new THREE.CylinderGeometry(r2, r, f1 - f0, seg).rotateX(-Math.PI / 2), m, x, u, -(f0 + f1) / 2);
  // a ring round the barrel (facing forward)
  const ring = (R, r, f, u, m = STEEL, x = 0) => put(new THREE.TorusGeometry(R, r, 8, 18), m, x, u, -f);
  // an arc seen from the side: `flip` hangs it downwards (a trigger guard), otherwise it arches up (a handle)
  const arc = (R, r, f, u, m = STEEL, flip = false, span = Math.PI) => put(new THREE.TorusGeometry(R, r, 6, 14, span).rotateY(Math.PI / 2), m, 0, u, -f, flip ? Math.PI : 0);
  const ball = (r, f, u, m = STEEL, sx = 1, sy = 1, sz = 1, x = 0) => put(new THREE.SphereGeometry(r, 14, 10).scale(sx, sy, sz), m, x, u, -f);
  // moving pieces (magazine, slide): their own meshes
  const mov = (geo, m, f, u, rx = 0) => {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(0, u, -f); mesh.rotation.x = rx;
    g.add(mesh);
    return mesh;
  };
  const B = (sx, sy, sz) => new THREE.BoxGeometry(sx, sy, sz);
  const kid = (parent, geo, m, x, y, z) => { const c = new THREE.Mesh(geo, m); c.position.set(x, y, z); parent.add(c); return c; };
  let mag, slide;
  if (id === 'pistol') {
    // Sidearm: a stubby blaster with a bulb of light inside an emitter ring.
    prof([[-0.075, 0.0], [-0.07, 0.05], [-0.02, 0.066], [0.1, 0.056], [0.15, 0.034], [0.15, 0.004], [0.07, -0.014], [-0.02, -0.014]], 0.042);
    prof([[0.0, 0.0], [0.12, 0.004], [0.135, 0.024], [0.02, 0.034]], 0.047, body, 0.004);             // colour panel
    prof([[-0.07, 0.002], [-0.018, 0.002], [-0.04, -0.112], [-0.095, -0.106]], 0.036, GRIP);            // raked grip
    arc(0.026, 0.005, 0.02, -0.016, STEEL, true);                                                       // trigger guard
    ring(0.03, 0.007, 0.158, 0.02, STEEL);
    ball(0.02, 0.158, 0.02, lit);
    box(0.012, 0.016, 0.03, -0.045, 0.074, STEEL);                                                      // rear sight
    slide = mov(profGeo([[-0.065, 0.0], [0.09, 0.0], [0.07, 0.016], [-0.05, 0.02]], 0.034, 0.004), body, 0.0, 0.062);
    mag = mov(B(0.024, 0.1, 0.034), STEEL, -0.03, -0.07, 0.2);
  } else if (id === 'rifle') {
    // Pulse rifle: a long bullpup with a carry handle and a vented shroud.
    prof([[-0.31, 0.034], [-0.31, -0.056], [-0.23, -0.066], [-0.15, -0.032], [-0.02, -0.036], [0.03, -0.022], [0.3, -0.022], [0.35, 0.0], [0.35, 0.03], [0.2, 0.046], [-0.1, 0.05]], 0.05);
    prof([[0.06, -0.014], [0.29, -0.014], [0.325, 0.004], [0.325, 0.022], [0.06, 0.032]], 0.056, body, 0.004); // shroud
    for (const f of [0.1, 0.15, 0.2, 0.25]) box(0.06, 0.03, 0.014, f, 0.008, GRIP, 0.5);                  // vents
    prof([[-0.3, 0.02], [-0.19, 0.02], [-0.19, -0.03], [-0.3, -0.04]], 0.054, GRIP, 0.004);               // butt pad
    tube(0.012, 0.35, 0.54, 0.006, STEEL);
    ring(0.019, 0.006, 0.54, 0.006, STEEL);
    ball(0.011, 0.552, 0.006, lit);
    arc(0.085, 0.008, 0.0, 0.048, STEEL);                                                                 // carry handle
    box(0.01, 0.014, 0.02, 0.0, 0.14, lit);                                                               // its sight bead
    prof([[-0.075, -0.03], [-0.03, -0.03], [-0.05, -0.125], [-0.1, -0.12]], 0.036, GRIP);
    arc(0.024, 0.005, -0.005, -0.044, STEEL, true);
    mag = mov(profGeo([[-0.03, 0.06], [0.03, 0.06], [0.045, -0.07], [-0.01, -0.08]], 0.03, 0.004), STEEL, -0.17, -0.09);
    slide = mov(B(0.066, 0.016, 0.03), STEEL, 0.0, 0.03);
  } else if (id === 'shotgun') {
    // Shotgun: two fat barrels side by side that flare at the mouth, and a swept stock.
    prof([[-0.11, 0.038], [0.13, 0.04], [0.13, -0.034], [-0.02, -0.042], [-0.11, -0.022]], 0.066, body);
    prof([[-0.1, 0.034], [-0.33, 0.004], [-0.37, -0.1], [-0.3, -0.1], [-0.25, -0.05], [-0.1, -0.022]], 0.042, GRIP); // stock
    for (const x of [-0.021, 0.021]) {
      tube(0.019, 0.13, 0.6, 0.012, STEEL, x);
      tube(0.019, 0.6, 0.66, 0.012, STEEL, x, 0.03);                                                     // the flare
      tube(0.014, 0.6, 0.662, 0.012, GRIP, x, 0.025);                                                    // the dark of the bore
    }
    box(0.09, 0.012, 0.03, 0.36, 0.012, METAL);                                                          // band holding the barrels
    box(0.09, 0.012, 0.03, 0.56, 0.012, METAL);
    ball(0.008, 0.64, 0.05, lit);                                                                        // bead sight
    arc(0.026, 0.005, 0.0, -0.045, STEEL, true);
    slide = mov(new THREE.CylinderGeometry(0.034, 0.034, 0.16, 10).rotateX(Math.PI / 2), GRIP, 0.33, -0.03);
    for (const z of [-0.05, 0, 0.05]) kid(slide, new THREE.TorusGeometry(0.035, 0.005, 6, 12), STEEL, 0, 0, z);
    mag = mov(new THREE.CylinderGeometry(0.011, 0.011, 0.055, 8).rotateX(Math.PI / 2), lit, 0.08, -0.05); // a single shell
    mag.visible = false;
  } else if (id === 'launcher') {
    // Grenade launcher: a short fat barrel behind a revolving drum, and a loop for a stock.
    prof([[-0.12, 0.04], [0.02, 0.05], [0.02, -0.045], [-0.1, -0.05]], 0.06, body);
    tube(0.052, 0.1, 0.4, 0.012, METAL, 0, 0.052, 14);
    tube(0.06, 0.37, 0.41, 0.012, STEEL, 0, 0.066, 14);                                                   // muzzle collar
    tube(0.044, 0.39, 0.412, 0.012, GRIP, 0, 0.05, 14);                                                   // the bore
    ring(0.058, 0.008, 0.18, 0.012, STEEL);
    arc(0.075, 0.011, -0.2, -0.01, GRIP, false, Math.PI * 2);                                             // loop stock
    box(0.03, 0.02, 0.1, -0.13, -0.005, GRIP);
    prof([[-0.085, -0.04], [-0.04, -0.04], [-0.06, -0.135], [-0.11, -0.13]], 0.036, GRIP);
    ball(0.034, 0.26, -0.065, GRIP, 1, 1.25, 1);                                                          // fore grip knob
    box(0.012, 0.05, 0.012, 0.3, 0.085, STEEL); box(0.03, 0.008, 0.012, 0.3, 0.112, lit);                 // leaf sight
    mag = mov(new THREE.CylinderGeometry(0.072, 0.072, 0.1, 6).rotateX(Math.PI / 2), METAL, 0.06, -0.005);
    for (let i = 0; i < 6; i++) {
      const a = (i + 0.5) / 6 * Math.PI * 2;
      kid(mag, new THREE.SphereGeometry(0.02, 10, 8), i % 2 ? STEEL : lit, Math.cos(a) * 0.046, Math.sin(a) * 0.046, -0.05);
    }
    slide = mov(B(0.1, 0.02, 0.04), STEEL, 0.14, 0.07);
  } else if (id === 'rail') {
    // Railgun: a two-pronged fork with a line of light between the prongs and coils round them.
    prof([[-0.17, 0.0], [-0.13, 0.052], [0.1, 0.052], [0.15, 0.02], [0.15, -0.02], [0.1, -0.052], [-0.13, -0.052]], 0.062, body);
    prof([[0.12, 0.05], [0.72, 0.034], [0.76, 0.022], [0.72, 0.018], [0.12, 0.02]], 0.022, METAL, 0.004);  // upper prong
    prof([[0.12, -0.05], [0.72, -0.034], [0.76, -0.022], [0.72, -0.018], [0.12, -0.02]], 0.022, METAL, 0.004); // lower prong
    box(0.01, 0.022, 0.56, 0.42, 0.0, lit);                                                               // the beam
    for (const f of [0.24, 0.38, 0.52, 0.66]) put(new THREE.TorusGeometry(0.052 - (f - 0.24) * 0.03, 0.01, 8, 16).scale(0.62, 1, 1), STEEL, 0, 0, -f);
    prof([[-0.16, 0.03], [-0.37, 0.03], [-0.37, -0.085], [-0.33, -0.085], [-0.28, -0.012], [-0.16, -0.03]], 0.034, GRIP); // skeleton stock
    tube(0.021, -0.12, 0.1, 0.09, METAL, 0, 0.021, 12);                                                   // scope
    tube(0.021, 0.1, 0.13, 0.09, METAL, 0, 0.028, 12);
    ball(0.017, 0.128, 0.09, lit, 1, 1, 0.4);
    box(0.012, 0.03, 0.02, -0.07, 0.062, STEEL); box(0.012, 0.03, 0.02, 0.05, 0.062, STEEL);
    prof([[-0.1, -0.045], [-0.055, -0.045], [-0.075, -0.14], [-0.125, -0.135]], 0.036, GRIP);
    arc(0.024, 0.005, -0.025, -0.058, STEEL, true);
    mag = mov(new THREE.CylinderGeometry(0.028, 0.028, 0.11, 10).rotateX(Math.PI / 2), lit, 0.05, -0.078); // power cell
    kid(mag, new THREE.TorusGeometry(0.03, 0.006, 6, 12), METAL, 0, 0, 0.035); kid(mag, new THREE.TorusGeometry(0.03, 0.006, 6, 12), METAL, 0, 0, -0.035);
    slide = mov(B(0.068, 0.02, 0.05), STEEL, -0.02, 0.058);
  } else {
    // Flamethrower: a round fuel tank slung underneath, a thin lance and a wide bell at the end.
    prof([[-0.12, 0.036], [0.14, 0.036], [0.18, 0.014], [0.14, -0.03], [-0.12, -0.036]], 0.058, METAL);
    prof([[-0.02, -0.006], [0.13, -0.006], [0.155, 0.012], [0.13, 0.026], [-0.02, 0.026]], 0.064, body, 0.004);
    tube(0.015, 0.16, 0.5, 0.012, STEEL);
    tube(0.018, 0.48, 0.6, 0.012, METAL, 0, 0.05, 14);                                                    // the bell
    tube(0.012, 0.5, 0.602, 0.012, GRIP, 0, 0.042, 14);
    ring(0.05, 0.006, 0.6, 0.012, lit);                                                                   // pilot ring
    ball(0.012, 0.52, -0.03, lit);                                                                        // pilot light
    arc(0.07, 0.008, 0.2, -0.03, STEEL, true, Math.PI * 0.9);                                             // fuel hose
    prof([[-0.11, 0.03], [-0.3, 0.01], [-0.33, -0.07], [-0.28, -0.07], [-0.11, -0.03]], 0.04, GRIP);
    prof([[-0.09, -0.03], [-0.045, -0.03], [-0.065, -0.125], [-0.115, -0.12]], 0.036, GRIP);
    mag = mov(new THREE.SphereGeometry(0.075, 16, 12), body, 0.05, -0.115);                               // the tank
    kid(mag, new THREE.TorusGeometry(0.076, 0.008, 6, 18).rotateX(Math.PI / 2), STEEL, 0, 0, 0);
    kid(mag, new THREE.CylinderGeometry(0.02, 0.028, 0.03, 8), STEEL, 0, 0.08, 0);
    slide = mov(B(0.07, 0.02, 0.05), STEEL, 0.0, 0.046);
  }
  for (const m of mergeParts(parts)) g.add(m);
  g.userData = { mag, slide, magRest: mag.position.clone(), slideRest: slide.position.clone(), id };
  return g;
}
