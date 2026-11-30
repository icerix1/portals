import * as THREE from 'three';
import { rayBoxes, pointInBoxes } from './world.js';

export const PW = 2.0; // ancho del portal
export const PH = 2.9; // alto del portal
export const PORTAL_COLORS = [0xc04bff, 0x7dff4b];

const VERT = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

// Vista principal: muestra lo que ve la cámara virtual, proyectado en pantalla.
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
  #include <colorspace_fragment>
}`;

// Vista anidada (un portal visto a través de otro): remolino de energía.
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

class Portal {
  constructor(index, scene) {
    this.index = index;
    this.active = false;
    this.center = new THREE.Vector3();
    this.normal = new THREE.Vector3(0, 0, 1);
    this.box = null;
    this.inv = new THREE.Matrix4();
    this.toOther = new THREE.Matrix4(); // transforma puntos de este portal al otro
    this.rotOther = new THREE.Matrix4(); // solo la rotación
    this.color = new THREE.Color(PORTAL_COLORS[index]);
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
    this.obj.visible = false;
    scene.add(this.obj);
  }

  place(center, normal, box) {
    this.center.copy(center);
    this.normal.copy(normal);
    this.box = box;
    this.obj.position.copy(center);
    this.obj.lookAt(center.clone().add(normal));
    this.obj.updateMatrixWorld(true);
    this.inv.copy(this.obj.matrixWorld).invert();
    this.active = true;
    this.obj.visible = true;
  }

  // Coordenadas locales: x lateral, y vertical, z distancia al plano (positivo = delante).
  local(p, out) {
    return out.copy(p).applyMatrix4(this.inv);
  }

  inOpening(l) {
    const x = l.x / (PW / 2), y = l.y / (PH / 2);
    return x * x + y * y < 1;
  }
}

const FLIP = new THREE.Matrix4().makeRotationY(Math.PI);

export class Portals {
  constructor(scene) {
    this.list = [new Portal(0, scene), new Portal(1, scene)];
    this.version = 0;
    this.vcam = new THREE.PerspectiveCamera();
    this.vcam.matrixAutoUpdate = false;
    this.plane = new THREE.Plane();
    this.frustum = new THREE.Frustum();
    this._m = new THREE.Matrix4();
    this._v = new THREE.Vector3();
  }

  get linked() { return this.list[0].active && this.list[1].active; }
  other(p) { return this.list[1 - p.index]; }

  _relink() {
    const [a, b] = this.list;
    const linked = this.linked;
    for (const p of this.list) p.uniforms.uLinked.value = linked ? 1 : 0;
    if (!linked) return;
    for (const [p, d] of [[a, b], [b, a]]) {
      p.toOther.copy(d.obj.matrixWorld).multiply(FLIP).multiply(p.inv);
      p.rotOther.extractRotation(p.toOther);
    }
  }

  clear() {
    for (const p of this.list) { p.active = false; p.obj.visible = false; p.box = null; }
    this.version++;
    this._relink();
  }

  // Intenta colocar el portal `index` donde impacta el rayo. Devuelve { ok, reason }.
  tryPlace(index, origin, dir) {
    const hit = rayBoxes(origin, dir, 300);
    if (!hit) return { ok: false, reason: 'Sin superficie' };
    const point = origin.clone().addScaledVector(dir, hit.t);
    if (hit.axis === 1) return { ok: false, reason: 'Solo en paredes', point };
    const b = hit.box, n = hit.normal;
    const ta = hit.axis === 0 ? 'z' : 'x', na = hit.axis === 0 ? 'x' : 'z';
    if (b.max[ta] - b.min[ta] < PW + 0.1 || b.max.y - b.min.y < PH + 0.05) {
      return { ok: false, reason: 'Superficie muy chica', point };
    }
    const clamp = THREE.MathUtils.clamp;
    const tc = clamp(point[ta], b.min[ta] + PW / 2 + 0.05, b.max[ta] - PW / 2 - 0.05);
    let cy = clamp(point.y, b.min.y + PH / 2 + 0.02, b.max.y - PH / 2 - 0.02);
    const center = new THREE.Vector3();
    center[na] = hit.sign > 0 ? b.max[na] : b.min[na];
    center[ta] = tc;
    // Si queda cerca del suelo, lo apoya en el suelo para poder entrar caminando.
    const probe = center.clone().addScaledVector(n, 0.5);
    probe.y = cy - PH / 2 + 0.3;
    const down = rayBoxes(probe, new THREE.Vector3(0, -1, 0), 3);
    if (down) {
      const ground = probe.y - down.t;
      const gap = cy - PH / 2 - ground;
      if (gap < 1.3) cy = Math.min(ground + 0.02 + PH / 2, b.max.y - PH / 2 - 0.02);
    }
    center.y = cy;
    // La abertura no puede quedar tapada por otra caja.
    const right = new THREE.Vector3(0, 1, 0).cross(n);
    for (const [sx, sy] of [[0, 0], [-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]]) {
      const s = center.clone().addScaledVector(n, 0.15)
        .addScaledVector(right, sx * PW / 2);
      s.y += sy * PH / 2;
      if (pointInBoxes(s)) return { ok: false, reason: 'Superficie obstruida', point };
    }
    const o = this.list[1 - index];
    if (o.active && o.normal.dot(n) > 0.9) {
      const dlt = center.clone().sub(o.center);
      if (Math.abs(dlt.dot(n)) < 0.3 && Math.abs(dlt[ta]) < PW && Math.abs(dlt.y) < PH) {
        return { ok: false, reason: 'Se superpone con el otro portal', point };
      }
    }
    this.list[index].place(center, n, b);
    this.version++;
    this._relink();
    return { ok: true, point: center };
  }

  resize(w, h) {
    for (const p of this.list) {
      p.rt.setSize(w, h);
      p.uniforms.uRes.value.set(w, h);
    }
  }

  update(time) {
    for (const p of this.list) p.uniforms.uTime.value = time;
  }

  // Renderiza la vista de cada portal a su textura. Llamar antes del render principal.
  render(renderer, scene, camera, onBegin, onEnd) {
    if (!this.linked) return;
    camera.updateMatrixWorld();
    this._m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this._m);
    const camPos = this._v.setFromMatrixPosition(camera.matrixWorld);
    const todo = this.list.filter((p) =>
      camPos.clone().sub(p.center).dot(p.normal) > 0 && this.frustum.intersectsObject(p.mesh));
    if (!todo.length) return;
    onBegin();
    for (const p of this.list) p.mesh.material = p.matNested;
    const vcam = this.vcam;
    vcam.projectionMatrix.copy(camera.projectionMatrix);
    vcam.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    for (const p of todo) {
      const d = this.other(p);
      vcam.matrix.multiplyMatrices(p.toOther, camera.matrixWorld);
      vcam.matrixWorld.copy(vcam.matrix);
      vcam.matrixWorldInverse.copy(vcam.matrix).invert();
      // Recorta todo lo que queda detrás del portal de salida.
      this.plane.setFromNormalAndCoplanarPoint(d.normal, d.center);
      renderer.clippingPlanes = [this.plane];
      renderer.setRenderTarget(p.rt);
      renderer.clear();
      renderer.render(scene, vcam);
    }
    renderer.clippingPlanes = [];
    renderer.setRenderTarget(null);
    for (const p of this.list) p.mesh.material = p.matMain;
    onEnd();
  }
}
