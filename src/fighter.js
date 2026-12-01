import * as THREE from 'three';

// The fighters are not assembled from separate parts. Each one is a single
// continuous skin: the body, cheeks, ears, paws, feet and tail are described
// as soft shapes that melt into one another (a signed
// distance field with smooth unions), and one mesh is wrapped around the
// result. Colour is painted per pixel by the skin's shader, so the markings
// have clean edges and the whole creature takes the colours picked in the
// locker. Walking, floppy ears and a wave are morphs of
// that same skin. Only the eyes, nose and mouth sit on top, like a face on a
// plush toy. The first-person paws are built the same way.
//
// Local -Z is forward. The origin is the middle of the standing body.

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// Colour classes of the skin.
const FUR = 0, LIGHT = 1, ACCENT = 2, PINK = 3, DARK = 4;

// ---------------------------------------------------------------------------
// Soft shapes
// ---------------------------------------------------------------------------
// A list of shapes, each with a bounding sphere so far-away ones are skipped.
function shapeList() {
  const P = [];
  const add = (p, bc, br) => { p.bc = bc; p.br = br + p.k; P.push(p); return p; };
  return {
    P,
    ball: (c, r, cls, k = 0.12, s = null) => add({ t: 0, c, r, s, cls, k }, c, r * (s ? Math.max(s[0], s[1], s[2]) : 1)),
    cone: (a, b, ra, rb, cls, k = 0.12, tag = '') => add({ t: 1, a, b, ra, rb, cls, k, tag },
      lerp3(a, b, 0.5), Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 2 + Math.max(ra, rb)),
    ring: (c, R, r, cls, k) => add({ t: 2, c, R, r, cls, k }, c, R + r), // a torus lying flat
    box: (c, h, r, cls, k) => add({ t: 3, c, h, r, cls, k }, c, Math.hypot(h[0], h[1], h[2]) + r),
  };
}

// The shapes that make up a fighter in a given pose.
// pose: { l, r: each foot forward (+) or back (-), ears: 0..1 swept back, wave: 0..1 }
function fighterShapes(grumpy, pose) {
  const S = shapeList();
  S.ball([0, -0.12, 0], 0.58, FUR, 0.1).body = true; // a plain round ball
  for (const sx of [-1, 1]) {
    const e = pose.ears;
    if (grumpy) S.cone([sx * 0.22, 0.34, 0], [sx * 0.45, 0.84 - 0.07 * e, 0.3 * e], 0.15, 0.04, FUR, 0.07, 'ear');
    else S.cone([sx * 0.2, 0.36, 0.02], [sx * 0.36, 0.95 - 0.1 * e, 0.04 + 0.34 * e], 0.1, 0.105, FUR, 0.07, 'ear');
    // feet, with a toe
    const leg = sx < 0 ? pose.l : pose.r;
    const f = [sx * 0.22, -0.74 + 0.05 * Math.abs(leg), -0.02 - 0.17 * leg];
    S.cone(f, [f[0], f[1] - 0.01, f[2] - 0.12], 0.12, 0.11, ACCENT, 0.05, 'foot');
  }
  // paws: the left one swings (and can wave), the right one holds the weapon
  const swing = (pose.r - pose.l) * 0.06;
  // short stubby arms that stick out of the ball
  S.cone([-0.5, -0.14, -0.06], lerp3([-0.78, -0.3, -0.1 + swing], [-0.76, 0.16, -0.1], pose.wave), 0.085, 0.095, FUR, 0.05, 'arm');
  S.cone([0.5, -0.14, -0.08], [0.7, -0.24, -0.36], 0.085, 0.095, FUR, 0.05, 'arm');
  if (grumpy) S.cone([0, -0.4, 0.5], [0, -0.16, 0.9], 0.1, 0.03, ACCENT, 0.06); // pointed tail
  else S.ball([0, -0.42, 0.6], 0.14, LIGHT, 0.04); // puff tail
  // Nothing else sticks out: the scarf is painted on, so the body stays smooth.
  return S.P;
}

// A first-person paw: mitten, knuckles, thumb, a cuff and some forearm.
// `side` is +1 for the right hand. -Z is where the knuckles point.
function pawShapes(side) {
  const S = shapeList();
  S.ball([0, 0, -0.03], 0.062, LIGHT, 0.03, [1.1, 0.92, 1.25]);
  for (let k = -1; k <= 1; k++) S.ball([k * 0.033, 0.036 - Math.abs(k) * 0.006, -0.082], 0.027, LIGHT, 0.022);
  S.cone([-side * 0.05, -0.008, -0.02], [-side * 0.078, 0.002, -0.07], 0.03, 0.026, LIGHT, 0.03); // thumb, on the inside
  S.ball([0, 0, 0.062], 0.07, ACCENT, 0.012, [1, 1, 0.42]); // cuff
  S.cone([0, 0, 0.08], [0, -0.015, 0.34], 0.046, 0.052, FUR, 0.02);
  return S.P;
}

// Distance from a point to one shape; also leaves how far along a cone it is in `along`.
let along = 0;
function dist(p, x, y, z) {
  if (p.t === 0) {
    const dx = x - p.c[0], dy = y - p.c[1], dz = z - p.c[2];
    if (!p.s) return Math.sqrt(dx * dx + dy * dy + dz * dz) - p.r;
    const ex = dx / p.s[0], ey = dy / p.s[1], ez = dz / p.s[2];
    return (Math.sqrt(ex * ex + ey * ey + ez * ez) - p.r) * Math.min(p.s[0], p.s[1], p.s[2]);
  }
  if (p.t === 1) {
    const ax = p.a[0], ay = p.a[1], az = p.a[2];
    const bx = p.b[0] - ax, by = p.b[1] - ay, bz = p.b[2] - az;
    const px = x - ax, py = y - ay, pz = z - az;
    const t = Math.min(1, Math.max(0, (px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz)));
    along = t;
    const ex = px - bx * t, ey = py - by * t, ez = pz - bz * t;
    return Math.sqrt(ex * ex + ey * ey + ez * ez) - (p.ra + (p.rb - p.ra) * t);
  }
  if (p.t === 2) {
    const dx = x - p.c[0], dy = y - p.c[1], dz = z - p.c[2];
    const q = Math.sqrt(dx * dx + dz * dz) - p.R;
    return Math.sqrt(q * q + dy * dy) - p.r;
  }
  const qx = Math.abs(x - p.c[0]) - p.h[0], qy = Math.abs(y - p.c[1]) - p.h[1], qz = Math.abs(z - p.c[2]) - p.h[2];
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - p.r;
}
// All the shapes melted together. A shape too far away to matter is skipped.
function field(P, x, y, z) {
  let d = dist(P[0], x, y, z);
  for (let i = 1; i < P.length; i++) {
    const p = P[i];
    const bx = x - p.bc[0], by = y - p.bc[1], bz = z - p.bc[2];
    const reach = d + p.br;
    if (reach < 0 || bx * bx + by * by + bz * bz > reach * reach) continue;
    const b = dist(p, x, y, z), k = p.k;
    const h = Math.max(k - Math.abs(d - b), 0) / k;
    d = Math.min(d, b) - h * h * k * 0.25;
  }
  return d;
}
function gradient(P, x, y, z, out, o) {
  const E = 0.003;
  const nx = field(P, x + E, y, z) - field(P, x - E, y, z);
  const ny = field(P, x, y + E, z) - field(P, x, y - E, z);
  const nz = field(P, x, y, z + E) - field(P, x, y, z - E);
  const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
  out[o] = nx / l; out[o + 1] = ny / l; out[o + 2] = nz / l;
}

// ---------------------------------------------------------------------------
// Wrapping a mesh round the shapes
// ---------------------------------------------------------------------------
// Starts from a sphere of W x H segments centred on `c0`. Every vertex walks
// in along its ray until it meets the skin, then the vertices are evened out
// over the surface so thin parts (ears, tails) get their share of triangles.
function wrap(P, c0, W, H, dirs) {
  const n = dirs.length / 3, pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const dx = dirs[i * 3], dy = dirs[i * 3 + 1], dz = dirs[i * 3 + 2];
    let r = 1.35;
    for (let k = 0; k < 60; k++) {
      const d = field(P, c0[0] + dx * r, c0[1] + dy * r, c0[2] + dz * r);
      if (d < 0.0006) break;
      r -= d;
    }
    pos[i * 3] = c0[0] + dx * r; pos[i * 3 + 1] = c0[1] + dy * r; pos[i * 3 + 2] = c0[2] + dz * r;
    gradient(P, pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], nor, i * 3);
  }
  // Relax: slide each vertex towards the middle of its neighbours along the
  // surface, then drop it back onto the skin.
  const W1 = W + 1, tmp = new Float32Array(n * 3);
  const ROUNDS = 4;
  for (let it = 0; it < ROUNDS; it++) {
    tmp.set(pos);
    for (let iy = 1; iy < H; iy++) {
      for (let ix = 0; ix < W; ix++) {
        const i = (iy * W1 + ix) * 3;
        const l = (iy * W1 + (ix === 0 ? W - 1 : ix - 1)) * 3, r = (iy * W1 + ix + 1) * 3;
        const u = ((iy - 1) * W1 + ix) * 3, d = ((iy + 1) * W1 + ix) * 3;
        let mx = (tmp[l] + tmp[r] + tmp[u] + tmp[d]) / 4 - tmp[i];
        let my = (tmp[l + 1] + tmp[r + 1] + tmp[u + 1] + tmp[d + 1]) / 4 - tmp[i + 1];
        let mz = (tmp[l + 2] + tmp[r + 2] + tmp[u + 2] + tmp[d + 2]) / 4 - tmp[i + 2];
        const nx = nor[i], ny = nor[i + 1], nz = nor[i + 2];
        const along2 = mx * nx + my * ny + mz * nz;
        mx -= nx * along2; my -= ny * along2; mz -= nz * along2;
        let x = tmp[i] + mx * 0.6, y = tmp[i + 1] + my * 0.6, z = tmp[i + 2] + mz * 0.6;
        for (let k = 0; k < 2; k++) {
          const f = field(P, x, y, z);
          x -= nx * f; y -= ny * f; z -= nz * f;
        }
        pos[i] = x; pos[i + 1] = y; pos[i + 2] = z;
      }
      // the seam: the last column is the first one again
      const a = (iy * W1) * 3, b = (iy * W1 + W) * 3;
      pos[b] = pos[a]; pos[b + 1] = pos[a + 1]; pos[b + 2] = pos[a + 2];
    }
    // fresh normals halfway through and at the end; in between the old ones are close enough
    if (it === 1 || it === ROUNDS - 1) for (let i = 0; i < n; i++) gradient(P, pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], nor, i * 3);
  }
  return { pos, nor };
}
// The same mesh on a slightly different set of shapes (another pose): only
// the vertices whose bit of skin moved are carried over to the new surface.
function rewrap(P, base) {
  const n = base.pos.length / 3, pos = new Float32Array(base.pos), nor = new Float32Array(base.nor);
  for (let i = 0; i < n; i++) {
    let x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    if (Math.abs(field(P, x, y, z)) < 2e-4) continue;
    for (let k = 0; k < 8; k++) {
      gradient(P, x, y, z, nor, i * 3);
      const f = field(P, x, y, z);
      x -= nor[i * 3] * f; y -= nor[i * 3 + 1] * f; z -= nor[i * 3 + 2] * f;
      if (Math.abs(f) < 3e-4) break;
    }
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
    gradient(P, x, y, z, nor, i * 3);
  }
  return { pos, nor };
}

// What the shader needs to paint the skin: for every vertex, how much it
// belongs to each colour class (blended softly, the shader sharpens it back
// into a clean edge) and whether it is part of the body proper.
function paintData(P, pos, nor, grumpy) {
  const n = pos.length / 3, cls = new Float32Array(n * 4), body = new Float32Array(n), acc = [0, 0, 0, 0, 0];
  const dd = new Float32Array(P.length), tt = new Float32Array(P.length);
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2], nz = nor[i * 3 + 2];
    let dmin = 1e9;
    for (let k = 0; k < P.length; k++) { dd[k] = dist(P[k], x, y, z); tt[k] = along; if (dd[k] < dmin) dmin = dd[k]; }
    acc.fill(0);
    let onBody = 0;
    for (let k = 0; k < P.length; k++) {
      const p = P[k], wt = Math.exp(-(dd[k] - dmin) / 0.035);
      if (p.tag === 'arm' || p.tag === 'foot') acc[FUR] += wt; // the shader paints paws and feet
      else if (p.tag === 'ear') {
        const m = smooth(0.1, -0.9, nz) * smooth(0.0, 0.34, tt[k]) * 1.6; // inside of the ear
        acc[FUR] += wt * (1 - m); acc[grumpy ? DARK : PINK] += wt * m;
      } else acc[p.cls] += wt;
      if (p.body) onBody += wt;
    }
    const sum = acc[0] + acc[1] + acc[2] + acc[3] + acc[4];
    for (let c = 1; c < 5; c++) cls[i * 4 + c - 1] = acc[c] / sum;
    body[i] = onBody / sum;
  }
  return { cls, body };
}

const WHITE = new THREE.Color(0xffffff), BLUSH = new THREE.Color(0xff8fb0);

// The plush material. Colours are decided per pixel from the paint data, so
// edges between colours are sharp at any distance. `markings` adds the tummy,
// blush and scarf of a fighter. On top of the standard lighting it gets a soft
// rim light and a little shade underneath, which is what gives it volume.
function plushMaterial(markings) {
  const m = new THREE.MeshPhysicalMaterial({
    roughness: 0.85, metalness: 0, sheen: 0.28, sheenRoughness: 0.5, sheenColor: new THREE.Color(0xffffff),
    emissive: 0x000000, emissiveIntensity: 0.06,
  });
  const U = {
    uFur: { value: new THREE.Color() }, uLight: { value: new THREE.Color() }, uAccent: { value: new THREE.Color() },
    uPink: { value: new THREE.Color() }, uDark: { value: new THREE.Color() }, uRim: { value: new THREE.Color() },
  };
  m.userData.paint = U;
  m.defines = markings ? { MARKINGS: '' } : {};
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 rest; attribute vec4 cls; attribute float onBody;
        varying vec3 vRest; varying vec4 vCls; varying float vBody;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vRest = rest; vCls = cls; vBody = onBody;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uFur, uLight, uAccent, uPink, uDark, uRim;
        varying vec3 vRest; varying vec4 vCls; varying float vBody;
        // a clean, anti-aliased edge where v crosses e
        float edge(float v, float e) { float w = max(fwidth(v), 1e-5); return smoothstep(e - w, e + w, v); }`)
      .replace('#include <color_fragment>', `
        {
          // Which colour class this pixel belongs to: the strongest one wins,
          // with a one pixel blend at the border.
          float fur = max(0.0, 1.0 - vCls.x - vCls.y - vCls.z - vCls.w);
          vec3 col = uFur; float best = fur;
          { float k = edge(vCls.x - best, 0.0); col = mix(col, uLight, k); best = max(best, vCls.x); }
          { float k = edge(vCls.y - best, 0.0); col = mix(col, uAccent, k); best = max(best, vCls.y); }
          { float k = edge(vCls.z - best, 0.0); col = mix(col, uPink, k); best = max(best, vCls.z); }
          { float k = edge(vCls.w - best, 0.0); col = mix(col, uDark, k); }
          #ifdef MARKINGS
            float body = edge(vBody, 0.5);
            vec3 p = vRest;
            // feet in the accent colour and pale paws, cut cleanly from the rest pose
            float dBody = length(p - vec3(0.0, -0.12, 0.0)) - 0.58;
            vec3 q = vec3(abs(p.x), p.y, p.z);
            vec3 fa = vec3(0.22, -0.74, -0.02), fb = vec3(0.22, -0.75, -0.14);
            float ft = clamp(dot(q - fa, fb - fa) / dot(fb - fa, fb - fa), 0.0, 1.0);
            float dFoot = length(q - mix(fa, fb, ft)) - 0.115;
            col = mix(col, uAccent, edge(dBody - dFoot, 0.0) * step(p.y, -0.5));
            float tip = min(length(p - vec3(-0.78, -0.3, -0.1)), length(p - vec3(0.7, -0.24, -0.36)));
            col = mix(col, uLight, 1.0 - edge(tip, 0.15));
            // pale tummy
            float tum = length(vec3(p.x, (p.y + 0.42) * 1.3, (p.z + 0.42) * 0.55));
            col = mix(col, uLight, (1.0 - edge(tum, 0.27)) * body * step(p.z, 0.0));
            // blush on the cheeks stays soft
            float bl = min(length(vec3(p.x - 0.37, (p.y + 0.16) * 1.5, (p.z + 0.42) * 0.6)),
                           length(vec3(p.x + 0.37, (p.y + 0.16) * 1.5, (p.z + 0.42) * 0.6)));
            col = mix(col, uPink, (1.0 - smoothstep(0.045, 0.115, bl)) * 0.85 * body);
            // scarf: a band round the lower body, with a darker trim line
            float by = abs(p.y + 0.33 + 0.03 * p.z / max(length(p.xz), 1e-4));
            float band = (1.0 - edge(by, 0.062)) * body;
            col = mix(col, uAccent, band);
            col = mix(col, uAccent * 0.55, band * edge(by, 0.05));
            // shade under the body and where the feet meet it
            col *= mix(0.7, 1.0, smoothstep(-0.78, -0.3, p.y));
          #endif
          diffuseColor.rgb = col;
        }`)
      .replace('#include <opaque_fragment>', `
        {
          float rim = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);
          outgoingLight += uRim * rim * (0.35 + 0.65 * saturate(normal.y * 0.5 + 0.5));
        }
        #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'plush' + (markings ? 1 : 0);
  return m;
}
// Sets the colours of a plush material from two picks: fur and accent.
function paint(material, fur, accent) {
  const U = material.userData.paint;
  U.uFur.value.set(fur);
  U.uAccent.value.set(accent);
  U.uLight.value.copy(U.uFur.value).lerp(WHITE, 0.72);
  U.uPink.value.copy(U.uLight.value).lerp(BLUSH, 0.8);
  U.uDark.value.copy(U.uFur.value).multiplyScalar(0.3);
  U.uRim.value.copy(U.uFur.value).lerp(WHITE, 0.5).multiplyScalar(0.16);
  material.sheenColor.copy(U.uFur.value).lerp(WHITE, 0.5);
}
function skinGeometry(W, H, base, P, grumpy) {
  const geo = new THREE.SphereGeometry(1, W, H);
  geo.setAttribute('position', new THREE.BufferAttribute(base.pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(base.nor, 3));
  geo.setAttribute('rest', new THREE.BufferAttribute(new Float32Array(base.pos), 3));
  const data = paintData(P, base.pos, base.nor, grumpy);
  geo.setAttribute('cls', new THREE.BufferAttribute(data.cls, 4));
  geo.setAttribute('onBody', new THREE.BufferAttribute(data.body, 1));
  geo.deleteAttribute('uv');
  return geo;
}

// ---------------------------------------------------------------------------
// Fighters
// ---------------------------------------------------------------------------
const C0 = [0, -0.08, 0];
const SEG_W = 168, SEG_H = 110;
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
  // The starting sphere is turned on its side so its two poles end up at the
  // tips of the paws rather than on top of the head.
  const dirs = new THREE.SphereGeometry(1, SEG_W, SEG_H).attributes.position.array;
  for (let i = 0; i < dirs.length; i += 3) { const x = dirs[i], y = dirs[i + 1]; dirs[i] = y; dirs[i + 1] = -x; }
  const rest = fighterShapes(grumpy, REST);
  const base = wrap(rest, C0, SEG_W, SEG_H, dirs);
  const geo = skinGeometry(SEG_W, SEG_H, base, rest, grumpy);
  geo.morphAttributes.position = [];
  geo.morphAttributes.normal = [];
  for (const pose of POSES) {
    const m = rewrap(fighterShapes(grumpy, pose), base);
    geo.morphAttributes.position.push(new THREE.BufferAttribute(m.pos, 3));
    geo.morphAttributes.normal.push(new THREE.BufferAttribute(m.nor, 3));
  }
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1.4);
  // Where to pin the face: a point on the skin and the way it faces.
  const pin = (x, y, z) => {
    const l = Math.hypot(x - C0[0], y - C0[1], z - C0[2]);
    const d = [(x - C0[0]) / l, (y - C0[1]) / l, (z - C0[2]) / l];
    let r = 1.35;
    for (let k = 0; k < 60; k++) { const f = field(rest, C0[0] + d[0] * r, C0[1] + d[1] * r, C0[2] + d[2] * r); if (f < 0.0006) break; r -= f; }
    const p = [C0[0] + d[0] * r, C0[1] + d[1] * r, C0[2] + d[2] * r], nrm = [0, 0, 0];
    gradient(rest, p[0], p[1], p[2], nrm, 0);
    return { p: new THREE.Vector3().fromArray(p), n: new THREE.Vector3().fromArray(nrm) };
  };
  skins[key] = { geo, pin };
  return skins[key];
}

// Colours the whole fighter from two picks: its fur and its accent.
export function paintFighter(f, fur, accent) {
  paint(f.userData.body, fur, accent);
  f.userData.body.emissive.set(accent);
}

// mood: 'happy' is the bunny-eared one; 'grumpy' its pointy-eared cousin.
export function makeFighter(fur, accent, mood = 'happy') {
  const grumpy = mood === 'grumpy';
  const g = new THREE.Group();
  const base = skin(grumpy);
  // Fighters share the skin; each has its own material, and so its own colours.
  const geo = base.geo;
  const body = plushMaterial(true);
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
    const o = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16), m);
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
    const arc = stick(new THREE.Mesh(new THREE.TorusGeometry(0.037, 0.011, 8, 20, Math.PI), ink), sx * 0.037, grumpy ? -0.2 : -0.148, -0.6, 0.002);
    arc.rotateZ(grumpy ? 0 : Math.PI);
  }
  if (grumpy) {
    const fang = stick(new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.06, 8), white), 0.075, -0.2, -0.6, 0.01);
    fang.rotateX(Math.PI);
  }
  const mount = new THREE.Group();
  mount.position.set(0.66, -0.22, -0.5);
  mount.scale.setScalar(0.85);
  g.add(mount);
  g.userData = { body, mesh, mount, eyes, torso, grumpy };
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

// ---------------------------------------------------------------------------
// First-person paws
// ---------------------------------------------------------------------------
// Two paws for the fists view, each one a single skin like the body.
// Returns { group, left, right, paint(fur, accent) }.
export function makePaws(fur, accent) {
  const group = new THREE.Group();
  const material = plushMaterial(false);
  const W = 72, H = 48, c0 = [0, -0.004, 0.07];
  // poles along the arm: one at the knuckles, one at the elbow end
  const dirs = new THREE.SphereGeometry(1, W, H).attributes.position.array;
  for (let i = 0; i < dirs.length; i += 3) { const y = dirs[i + 1], z = dirs[i + 2]; dirs[i + 1] = -z; dirs[i + 2] = y; }
  const make = (side) => {
    const P = pawShapes(side);
    const base = wrap(P, c0, W, H, dirs);
    const geo = skinGeometry(W, H, base, P, false);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0.1), 0.4);
    const hand = new THREE.Group();
    hand.add(new THREE.Mesh(geo, material));
    hand.userData.side = side;
    group.add(hand);
    return hand;
  };
  const left = make(-1), right = make(1);
  const repaint = (f, a) => paint(material, f, a);
  repaint(fur, accent);
  return { group, left, right, paint: repaint };
}
