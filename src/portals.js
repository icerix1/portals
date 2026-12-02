import * as THREE from 'three';
import { rayBoxes, pointInBoxes } from './world.js';

export const PW = 2.0; // portal width
export const PH = 2.9; // portal height
export const PLAYER_COLORS = [0xc04bff, 0x7dff4b];
export const BOT_COLORS = [0xff4b5c, 0xffc23b];

const VERT = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

// Main view: shows what the virtual camera sees, projected in screen space.
const FRAG = /* glsl */`
uniform sampler2D tMap;
uniform vec2 uRes;
uniform vec3 uColor;
uniform float uTime;
uniform float uLinked;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a = atan(p.y, p.x);
  float wob = 0.035 * sin(a * 7.0 + uTime * 3.0);
  float edge = smoothstep(0.80 + wob, 0.98, r);
  vec3 col;
  if (uLinked > 0.5) {
    col = texture2D(tMap, gl_FragCoord.xy / uRes).rgb;
  } else {
    float s = sin(a * 3.0 + r * 9.0 - uTime * 4.0) * 0.5 + 0.5;
    col = uColor * (0.08 + 0.55 * s * (1.0 - r));
  }
  col = mix(col, uColor * 1.7, edge);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// Nested view (a portal seen through another one): energy swirl.
const FRAG_NESTED = /* glsl */`
uniform vec3 uColor;
uniform float uTime;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a = atan(p.y, p.x);
  float s = sin(a * 3.0 + r * 9.0 - uTime * 4.0) * 0.5 + 0.5;
  vec3 col = uColor * (0.12 + 0.6 * s * (1.0 - r));
  col = mix(col, uColor * 1.7, smoothstep(0.82, 0.98, r));
  gl_FragColor = vec4(col, 1.0);
}`;

const EYE_GEO = new THREE.SphereGeometry(0.2, 16, 12), PUPIL_GEO = new THREE.SphereGeometry(0.095, 12, 10);
const EYE_WHITE = new THREE.MeshBasicMaterial({ color: 0xffffff }), EYE_DARK = new THREE.MeshBasicMaterial({ color: 0x14121c });
const _w = new THREE.Vector3(), _v = new THREE.Vector3();

class Portal {
  constructor(index, scene, color, pair) {
    this.index = index;
    this.pair = pair;
    this.active = false;
    this.center = new THREE.Vector3();
    this.normal = new THREE.Vector3(0, 0, 1);
    this.box = null;
    this.horizontal = false;
    this.inv = new THREE.Matrix4();
    this.toOther = new THREE.Matrix4(); // maps points from this portal to the other
    this.rotOther = new THREE.Matrix4(); // rotation only
    this.color = new THREE.Color(color);
    this.rt = new THREE.WebGLRenderTarget(4, 4);

    this.uniforms = {
      tMap: { value: this.rt.texture },
      uRes: { value: new THREE.Vector2(1, 1) },
      uColor: { value: this.color },
      uTime: { value: 0 },
      uLinked: { value: 0 },
    };
    this.matMain = new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG });
    this.matNested = new THREE.ShaderMaterial({
      uniforms: { uColor: this.uniforms.uColor, uTime: this.uniforms.uTime },
      vertexShader: VERT, fragmentShader: FRAG_NESTED,
    });
    this.obj = new THREE.Group();
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(PW, PH), this.matMain);
    this.mesh.position.z = 0.02;
    this.obj.add(this.mesh);
    const light = new THREE.PointLight(this.color, 30, 9, 2);
    light.position.z = 0.8;
    this.obj.add(light);
    // Every portal has a pair of eyes on top of its frame that follow whoever is near.
    this.eyes = new THREE.Group();
    this.pupils = [];
    for (const sx of [-1, 1]) {
      const eye = new THREE.Mesh(EYE_GEO, EYE_WHITE);
      eye.position.set(sx * 0.3, PH / 2 + 0.16, 0.08);
      eye.scale.set(1, 1.15, 0.6);
      const pupil = new THREE.Mesh(PUPIL_GEO, EYE_DARK);
      pupil.position.z = 0.15;
      eye.add(pupil);
      this.eyes.add(eye);
      this.pupils.push(pupil);
    }
    this.obj.add(this.eyes);
    this.obj.visible = false;
    scene.add(this.obj);
  }

  // Turns the eyes towards a point in the world, and blinks now and then.
  watch(p, time) {
    if (!this.active) return;
    const l = this.local(p, _w);
    for (const pupil of this.pupils) {
      const e = pupil.parent.position;
      _v.set(l.x - e.x, l.y - e.y, Math.max(l.z, 0.4)).normalize();
      pupil.position.set(_v.x * 0.085, _v.y * 0.075, 0.15);
    }
    const blink = ((time + this.index * 1.7 + this.center.x) % 4.1) < 0.12 ? 0.12 : 1.15;
    for (const pupil of this.pupils) pupil.parent.scale.y = blink;
  }

  // `up` is the direction of the portal's long side: world up on walls, a
  // horizontal axis on floors and ceilings.
  place(center, normal, box, up) {
    this.center.copy(center);
    this.normal.copy(normal);
    this.box = box;
    this.horizontal = Math.abs(normal.y) > 0.5;
    this.obj.position.copy(center);
    this.obj.up.copy(up);
    this.obj.lookAt(center.clone().add(normal));
    this.obj.updateMatrixWorld(true);
    this.inv.copy(this.obj.matrixWorld).invert();
    this.active = true;
    this.obj.visible = true;
  }

  get other() { return this.pair.list[1 - this.index]; }

  // Local coordinates: x sideways, y up, z distance to the plane (positive = in front).
  local(p, out) {
    return out.copy(p).applyMatrix4(this.inv);
  }

  inOpening(l) {
    const x = l.x / (PW / 2), y = l.y / (PH / 2);
    return x * x + y * y < 1;
  }
}

const FLIP = new THREE.Matrix4().makeRotationY(Math.PI);

// Every portal in the game, and the ones that currently belong to a linked pair.
export const ALL_PORTALS = [];
export const LINKED = [];

function refreshLinked() {
  LINKED.length = 0;
  for (const p of ALL_PORTALS) if (p.pair.linked) LINKED.push(p);
}

// Two portals owned by one fighter. Anything can travel through any linked pair.
export class PortalPair {
  constructor(scene, colors) {
    this.list = [new Portal(0, scene, colors[0], this), new Portal(1, scene, colors[1], this)];
    ALL_PORTALS.push(...this.list);
    this.version = 0;
  }

  get linked() { return this.list[0].active && this.list[1].active; }

  _relink() {
    const [a, b] = this.list;
    if (this.linked) {
      for (const [p, d] of [[a, b], [b, a]]) {
        p.toOther.copy(d.obj.matrixWorld).multiply(FLIP).multiply(p.inv);
        p.rotOther.extractRotation(p.toOther);
      }
    }
    refreshLinked();
  }

  clear() {
    for (const p of this.list) { p.active = false; p.obj.visible = false; p.box = null; }
    this.version++;
    this._relink();
  }

  // Closes one portal of the pair.
  close(index) {
    const p = this.list[index];
    if (!p.active) return;
    p.active = false; p.obj.visible = false; p.box = null;
    this.version++;
    this._relink();
  }

  // Closes the portals sitting on a box for which `test(box)` is true.
  closeOn(test) {
    for (const p of this.list) if (p.active && p.box && test(p.box)) this.close(p.index);
  }

  // Tries to place portal `index` where the ray hits: on a wall, a floor or a
  // ceiling. Returns { ok, reason, point }.
  tryPlace(index, origin, dir) {
    const hit = rayBoxes(origin, dir, 300);
    if (!hit) return { ok: false, reason: 'No surface' };
    const point = origin.clone().addScaledVector(dir, hit.t);
    const b = hit.box, n = hit.normal;
    const AX = ['x', 'y', 'z'];
    const na = AX[hit.axis];
    const clamp = THREE.MathUtils.clamp;
    const center = new THREE.Vector3();
    center[na] = hit.sign > 0 ? b.max[na] : b.min[na];
    const up = new THREE.Vector3();
    let ua, ra; // axes of the portal's long and short sides
    if (hit.axis === 1) {
      // Floor or ceiling: the long side follows where the shooter is facing.
      ua = Math.abs(dir.x) > Math.abs(dir.z) ? 'x' : 'z';
      ra = ua === 'x' ? 'z' : 'x';
      const fits = (u, r) => b.max[u] - b.min[u] >= PH + 0.1 && b.max[r] - b.min[r] >= PW + 0.1;
      if (!fits(ua, ra)) {
        if (!fits(ra, ua)) return { ok: false, reason: 'Surface too small', point };
        const t = ua; ua = ra; ra = t;
      }
      up[ua] = Math.sign(dir[ua]) || 1;
      center[ua] = clamp(point[ua], b.min[ua] + PH / 2 + 0.05, b.max[ua] - PH / 2 - 0.05);
      center[ra] = clamp(point[ra], b.min[ra] + PW / 2 + 0.05, b.max[ra] - PW / 2 - 0.05);
    } else {
      ua = 'y'; ra = hit.axis === 0 ? 'z' : 'x';
      up.set(0, 1, 0);
      // Some boxes are sunk into the floor; only the part above it counts.
      const lo = Math.max(b.min.y, 0);
      if (b.max[ra] - b.min[ra] < PW + 0.1 || b.max.y - lo < PH + 0.05) {
        return { ok: false, reason: 'Surface too small', point };
      }
      center[ra] = clamp(point[ra], b.min[ra] + PW / 2 + 0.05, b.max[ra] - PW / 2 - 0.05);
      let cy = clamp(point.y, lo + PH / 2 + 0.02, b.max.y - PH / 2 - 0.02);
      // Near the ground, snap it to the ground so it can be walked into.
      const probe = center.clone().addScaledVector(n, 0.5);
      probe.y = cy - PH / 2 + 0.3;
      const down = rayBoxes(probe, new THREE.Vector3(0, -1, 0), 3);
      if (down) {
        const ground = probe.y - down.t;
        if (cy - PH / 2 - ground < 1.3) cy = Math.min(ground + 0.02 + PH / 2, b.max.y - PH / 2 - 0.02);
      }
      center.y = cy;
    }
    // The opening must not be covered by another box.
    const right = up.clone().cross(n);
    for (const [sx, sy] of [[0, 0], [-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]]) {
      const s = center.clone().addScaledVector(n, 0.15)
        .addScaledVector(right, sx * PW / 2).addScaledVector(up, sy * PH / 2);
      if (pointInBoxes(s)) return { ok: false, reason: 'Surface blocked', point };
    }
    const self = this.list[index];
    for (const o of ALL_PORTALS) {
      if (o === self || !o.active || o.normal.dot(n) < 0.9) continue;
      const dlt = center.clone().sub(o.center);
      if (Math.abs(dlt.dot(n)) < 0.3 && Math.abs(dlt[ua]) < PH && Math.abs(dlt[ra]) < PH) {
        return { ok: false, reason: 'Overlaps another portal', point };
      }
    }
    self.place(center, n, b, up);
    this.version++;
    this._relink();
    return { ok: true, point: center };
  }
}

// Shot ray that travels through linked portals, and off walls if `bounces` is set.
// hitTest(o, d, maxT) returns the distance to the target, or null.
const _t1 = new THREE.Vector3(), _t2 = new THREE.Vector3();
export function tracePortals(origin, dir, maxDist, hitTest, bounces = 0) {
  const segs = [];
  const o = origin.clone(), d = dir.clone();
  let remain = maxDist, via = false;
  for (let hop = 0; hop < 9; hop++) {
    const wall = rayBoxes(o, d, remain);
    let tEnd = wall ? wall.t : remain;
    let ph = null;
    for (const P of LINKED) {
      const denom = d.dot(P.normal);
      if (denom > -1e-6) continue;
      const t = _t1.subVectors(P.center, o).dot(P.normal) / denom;
      if (t < 0 || t > tEnd + 0.05) continue;
      const hp = o.clone().addScaledVector(d, t);
      if (P.inOpening(P.local(hp, _t2))) { ph = { P, t, hp }; tEnd = Math.min(tEnd, t); }
    }
    const th = hitTest ? hitTest(o, d, tEnd) : null;
    if (th !== null && th !== undefined) {
      const end = o.clone().addScaledVector(d, th);
      segs.push([o.clone(), end]);
      return { segs, hit: true, point: end, via };
    }
    if (ph) {
      segs.push([o.clone(), ph.hp]);
      o.copy(ph.hp).applyMatrix4(ph.P.toOther).addScaledVector(ph.P.other.normal, 0.03);
      d.applyMatrix4(ph.P.rotOther).normalize();
      remain -= ph.t; via = true;
      continue;
    }
    const end = o.clone().addScaledVector(d, tEnd);
    segs.push([o.clone(), end]);
    if (wall && bounces > 0) {
      // ricochet: mirror the direction on the wall and carry on
      bounces--;
      d.addScaledVector(wall.normal, -2 * d.dot(wall.normal));
      o.copy(end).addScaledVector(wall.normal, 0.02);
      remain -= tEnd;
      continue;
    }
    return { segs, hit: false, point: end, wall, via };
  }
  return { segs, hit: false, via };
}

// Renders the view through each visible linked portal into its texture.
export class PortalRenderer {
  constructor() {
    this.vcam = new THREE.PerspectiveCamera();
    this.vcam.matrixAutoUpdate = false;
    this.plane = new THREE.Plane();
    this.frustum = new THREE.Frustum();
    this._m = new THREE.Matrix4();
    this._v = new THREE.Vector3();
    this.maxViews = 4;
  }

  // w,h: portal texture size; sw,sh: screen drawing-buffer size.
  resize(w, h, sw = w, sh = h) {
    for (const p of ALL_PORTALS) {
      p.rt.setSize(w, h);
      p.uniforms.uRes.value.set(sw, sh);
    }
  }

  update(time) {
    for (const p of ALL_PORTALS) p.uniforms.uTime.value = time;
  }

  // Call before the main render.
  render(renderer, scene, camera, onBegin, onEnd) {
    for (const p of ALL_PORTALS) p.uniforms.uLinked.value = 0;
    if (!LINKED.length) return;
    camera.updateMatrixWorld();
    this._m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this._m);
    const camPos = this._v.setFromMatrixPosition(camera.matrixWorld);
    // A portal view is a whole extra render of the arena, so they are rationed:
    // none for portals too far to make out, and the ones at a distance are
    // refreshed every other frame.
    this.tick = (this.tick || 0) + 1;
    for (const p of ALL_PORTALS) p.age = (p.age || 0) + 1;
    let todo = LINKED.filter((p) => {
      if (camPos.clone().sub(p.center).dot(p.normal) <= 0 || !this.frustum.intersectsObject(p.mesh)) return false;
      const d2 = p.center.distanceToSquared(camPos);
      if (d2 > 70 * 70) return false;
      if (d2 > 24 * 24 && p.age <= 1 && (this.tick + p.index) % 2) { p.uniforms.uLinked.value = 1; return false; }
      return true;
    });
    if (!todo.length) return;
    if (todo.length > this.maxViews) {
      // Too many for this device: the farthest ones fall back to the swirl.
      todo.sort((a, b) => a.center.distanceToSquared(camPos) - b.center.distanceToSquared(camPos));
      todo = todo.slice(0, this.maxViews);
    }
    onBegin();
    for (const p of ALL_PORTALS) p.mesh.material = p.matNested;
    const vcam = this.vcam;
    vcam.projectionMatrix.copy(camera.projectionMatrix);
    vcam.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    for (const p of todo) {
      const d = p.other;
      vcam.matrix.multiplyMatrices(p.toOther, camera.matrixWorld);
      vcam.matrixWorld.copy(vcam.matrix);
      vcam.matrixWorldInverse.copy(vcam.matrix).invert();
      // Clip everything behind the exit portal.
      this.plane.setFromNormalAndCoplanarPoint(d.normal, d.center);
      renderer.clippingPlanes = [this.plane];
      renderer.setRenderTarget(p.rt);
      renderer.clear();
      renderer.render(scene, vcam);
      p.uniforms.uLinked.value = 1;
      p.age = 0;
    }
    renderer.clippingPlanes = [];
    renderer.setRenderTarget(null);
    for (const p of ALL_PORTALS) p.mesh.material = p.matMain;
    onEnd();
  }
}
