import { boxes } from './world.js';

// Body shared by the player and the bot: an upright box around `pos`.
export const HX = 0.35, HY = 0.85;
const HALF = { x: HX, y: HY, z: HX };

// Moves a body { pos, vel, onGround } along one axis and stops it at the
// first box it runs into. `exempt` is a box to ignore (the wall a portal is on).
export function moveAxis(b, ax, delta, exempt) {
  if (!delta) return;
  const p = b.pos;
  p[ax] += delta;
  for (const box of boxes) {
    if (box === exempt) continue;
    if (p.x + HX > box.min.x && p.x - HX < box.max.x && p.y + HY > box.min.y && p.y - HY < box.max.y
      && p.z + HX > box.min.z && p.z - HX < box.max.z) {
      if (delta > 0) p[ax] = box.min[ax] - HALF[ax] - 1e-4;
      else {
        p[ax] = box.max[ax] + HALF[ax] + 1e-4;
        if (ax === 'y') b.onGround = true;
      }
      b.vel[ax] = 0;
    }
  }
}

// Pushes a body out of anything it ended up inside (after a portal exit, an
// explosion, a piece of the arena that moved...). Moves along the shallowest
// axis, which is also what lets a rising platform lift whoever stands on it.
export function depenetrate(b, exempt) {
  const p = b.pos;
  for (const box of boxes) {
    if (box === exempt) continue;
    const ox = Math.min(p.x + HX - box.min.x, box.max.x - p.x + HX);
    const oy = Math.min(p.y + HY - box.min.y, box.max.y - p.y + HY);
    const oz = Math.min(p.z + HX - box.min.z, box.max.z - p.z + HX);
    if (ox <= 0.002 || oy <= 0.002 || oz <= 0.002) continue;
    if (oy <= ox && oy <= oz) {
      const up = p.y > (box.min.y + box.max.y) / 2;
      p.y += up ? oy : -oy;
      if (up) { b.onGround = true; if (b.vel.y < 0) b.vel.y = 0; }
    } else if (ox <= oz) p.x += p.x > (box.min.x + box.max.x) / 2 ? ox : -ox;
    else p.z += p.z > (box.min.z + box.max.z) / 2 ? oz : -oz;
  }
}

// Jetpack fuel: drains while thrusting, comes back on its own after a pause.
// `f` is { fuel, rest }. Returns true while there is thrust this frame.
export function jetpack(f, want, dt) {
  // Once the tank runs dry it has to recover a little before it fires again,
  // otherwise holding the button would just sputter.
  if (f.fuel <= 0) f.dry = true;
  else if (f.fuel >= 0.25) f.dry = false;
  if (want && f.fuel > 0 && !f.dry) {
    f.fuel = Math.max(0, f.fuel - dt / 0.95);
    f.rest = 0.7;
    return true;
  }
  f.rest -= dt;
  if (f.rest <= 0) f.fuel = Math.min(1, f.fuel + dt / 3.2);
  return false;
}
