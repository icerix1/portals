import * as THREE from 'three';

// The sidearm is always carried. Everything else is picked up from its pad
// in the arena (`give` is the spare ammo a pad hands out).
// reload.type 'mag' swaps a magazine; 'shell' loads one round at a time.
export const WEAPONS = [
  { id: 'pistol', name: 'Sidearm', mag: 12, give: Infinity, rate: 0.17, dmg: 12, pellets: 1, spread: 0.008, auto: false, color: 0x7de3ff, snd: 'pistol', chamber: true, reload: { type: 'mag', t: 1.35, tEmpty: 1.8 } },
  { id: 'rifle', name: 'Pulse rifle', mag: 30, give: 60, rate: 0.095, dmg: 9, pellets: 1, spread: 0.014, auto: true, color: 0x9fe8ff, snd: 'rifle', chamber: true, reload: { type: 'mag', t: 1.9, tEmpty: 2.45 } },
  { id: 'shotgun', name: 'Shotgun', mag: 6, give: 12, rate: 0.8, dmg: 8, pellets: 9, spread: 0.075, auto: false, color: 0xffc66b, snd: 'shotgun', reload: { type: 'shell', start: 0.35, each: 0.48, end: 0.45 } },
  { id: 'launcher', name: 'Grenade launcher', mag: 4, give: 4, rate: 0.85, dmg: 80, pellets: 1, spread: 0, auto: false, color: 0x9dff6b, snd: 'launch', grenade: true, reload: { type: 'mag', t: 2.3, tEmpty: 2.3 } },
  { id: 'rail', name: 'Railgun', mag: 3, give: 3, rate: 1.3, dmg: 70, pellets: 1, spread: 0, auto: false, color: 0xff7de9, snd: 'rail', rail: true, reload: { type: 'mag', t: 2.0, tEmpty: 2.0 } },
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

const METAL = new THREE.MeshLambertMaterial({ color: 0x2c3342, emissive: 0x10141c });
const STEEL = new THREE.MeshLambertMaterial({ color: 0x66728c, emissive: 0x161b26 });
const glowMats = {};
function glow(color) {
  if (!glowMats[color]) glowMats[color] = new THREE.MeshBasicMaterial({ color });
  return glowMats[color];
}

// Builds a weapon from boxes. Local -Z is the muzzle direction, sizes are in
// metres. userData.mag is the part that leaves the gun on reload and
// userData.slide the part that racks back (slide, bolt handle or pump).
export function buildWeapon(id) {
  const w = WEAPONS[weaponIndex(id)];
  const g = new THREE.Group();
  const lit = glow(w.color);
  const box = (sx, sy, sz, x, y, z, m = METAL) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), m);
    mesh.position.set(x, y, z);
    g.add(mesh);
    return mesh;
  };
  let mag, slide;
  if (id === 'pistol') {
    box(0.032, 0.03, 0.17, 0, 0, -0.05, STEEL);
    slide = box(0.036, 0.042, 0.2, 0, 0.035, -0.06);
    box(0.034, 0.11, 0.05, 0, -0.065, 0.02).rotation.x = 0.18;
    mag = box(0.024, 0.1, 0.034, 0, -0.07, 0.02, STEEL);
    mag.rotation.x = 0.18;
    box(0.038, 0.008, 0.08, 0, 0.035, -0.1, lit);
  } else if (id === 'rifle') {
    box(0.05, 0.07, 0.36, 0, 0, -0.1);
    box(0.022, 0.022, 0.3, 0, 0.012, -0.43, STEEL);
    box(0.046, 0.05, 0.2, 0, 0, -0.33, STEEL);
    box(0.04, 0.06, 0.2, 0, -0.012, 0.18);
    box(0.035, 0.09, 0.04, 0, -0.075, 0.03).rotation.x = 0.25;
    mag = box(0.03, 0.14, 0.06, 0, -0.1, -0.1, STEEL);
    mag.rotation.x = -0.12;
    box(0.02, 0.03, 0.07, 0, 0.05, -0.08);
    slide = box(0.064, 0.016, 0.03, 0, 0.022, 0.0, STEEL);
    box(0.054, 0.01, 0.16, 0, 0.012, -0.33, lit);
  } else if (id === 'shotgun') {
    box(0.052, 0.07, 0.3, 0, 0, -0.05);
    box(0.03, 0.03, 0.52, 0, 0.02, -0.42, STEEL);
    box(0.028, 0.028, 0.4, 0, -0.016, -0.36);
    slide = box(0.052, 0.046, 0.15, 0, -0.016, -0.33, STEEL);
    box(0.04, 0.07, 0.26, 0, -0.02, 0.22);
    box(0.035, 0.085, 0.04, 0, -0.07, 0.06).rotation.x = 0.3;
    mag = box(0.02, 0.02, 0.055, 0, -0.045, -0.08, lit); // a single shell
    mag.visible = false;
    box(0.056, 0.01, 0.1, 0, 0.03, -0.05, lit);
  } else if (id === 'launcher') {
    box(0.09, 0.09, 0.32, 0, 0.01, -0.26, STEEL);
    box(0.06, 0.08, 0.2, 0, 0, 0.02);
    mag = box(0.125, 0.125, 0.1, 0, -0.005, -0.06);
    box(0.04, 0.06, 0.22, 0, -0.01, 0.2);
    box(0.035, 0.09, 0.04, 0, -0.08, 0.06).rotation.x = 0.25;
    slide = box(0.1, 0.02, 0.04, 0, 0.065, -0.14, STEEL);
    box(0.096, 0.096, 0.02, 0, 0.01, -0.41, lit);
  } else {
    box(0.06, 0.09, 0.3, 0, 0, -0.02);
    box(0.02, 0.028, 0.62, 0, 0.032, -0.45, STEEL);
    box(0.02, 0.028, 0.62, 0, -0.032, -0.45, STEEL);
    box(0.012, 0.03, 0.56, 0, 0, -0.44, lit);
    mag = box(0.04, 0.08, 0.1, 0, -0.08, -0.05, lit); // power cell
    box(0.04, 0.06, 0.22, 0, -0.01, 0.22);
    box(0.035, 0.09, 0.04, 0, -0.085, 0.08).rotation.x = 0.25;
    slide = box(0.066, 0.02, 0.05, 0, 0.055, 0.02, STEEL);
  }
  g.userData = { mag, slide, magRest: mag.position.clone(), slideRest: slide.position.clone(), id };
  return g;
}

// First-person fists: two mittens held up like a boxer's guard, with
// knuckles, a thumb, a soft cuff and a bit of forearm.
// Returns { group, left, right, material (mitten), arm (sleeve) }.
export function buildFists(color, armColor) {
  const group = new THREE.Group();
  const material = new THREE.MeshLambertMaterial({ color });
  const arm = new THREE.MeshLambertMaterial({ color: armColor });
  const cuff = new THREE.MeshLambertMaterial({ color: 0xfff3e2 });
  const sphere = (r, x, y, z, m, sx = 1, sy = 1, sz = 1, parent) => {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), m);
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    parent.add(mesh);
  };
  const make = (side) => {
    const hand = new THREE.Group();
    sphere(0.058, 0, 0, 0, material, 1.05, 0.92, 1.2, hand); // mitten
    for (let k = -1; k <= 1; k++) sphere(0.021, k * 0.03, 0.034, -0.045, material, 1, 1, 1, hand); // knuckles
    sphere(0.027, -side * 0.052, -0.005, -0.02, material, 0.9, 1, 1.3, hand); // thumb, on the inside
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.056, 0.05, 14), cuff);
    band.rotation.x = Math.PI / 2;
    band.position.z = 0.075;
    const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.046, 0.2, 10), arm);
    sleeve.rotation.x = Math.PI / 2;
    sleeve.position.z = 0.2;
    hand.add(band, sleeve);
    hand.userData.side = side;
    group.add(hand);
    return hand;
  };
  return { group, left: make(-1), right: make(1), material, arm };
}
