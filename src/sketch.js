import * as THREE from 'three';

// The inked look. The game is rendered normally into a texture, and one more
// pass draws it like clean inked artwork: an even dark outline round every
// shape and along every crease, and flat, slightly richer colour. No grain,
// no hatching, nothing that moves: it has to stay easy on the eyes in a
// fast game.
const VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const FRAG = /* glsl */`
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 uTexel;
uniform float uNear, uFar, uTime, uScale;
varying vec2 vUv;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float lin(vec2 uv) {
  float z = texture2D(tDepth, uv).x * 2.0 - 1.0;
  return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear));
}
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
vec3 shown(vec2 uv) { // what the eye would see: tone mapped and in display space
  gl_FragColor = vec4(texture2D(tColor, uv).rgb, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  return gl_FragColor.rgb;
}
void main() {
  // A very small, steady unevenness in the line, so it reads as drawn rather
  // than computed. It does not move: a wobbling picture is tiring to play in.
  vec2 aspect = vec2(uTexel.y / uTexel.x, 1.0);
  vec2 wob = vec2(noise(vUv * aspect * 26.0), noise(vUv * aspect * 26.0 + 31.0)) - 0.5;
  vec2 uv = vUv;
  vec2 px = uTexel * uScale * (1.0 + 0.5 * wob.x);

  vec3 col = shown(uv);
  // --- outlines: where depth breaks (silhouettes) or bends (creases) ---
  float d0 = lin(uv);
  float dl = lin(uv - vec2(px.x, 0.0)), dr = lin(uv + vec2(px.x, 0.0)), du = lin(uv + vec2(0.0, px.y)), dd = lin(uv - vec2(0.0, px.y));
  float bend = (abs(dl + dr - 2.0 * d0) + abs(du + dd - 2.0 * d0)) / d0;
  float jump = max(max(abs(dl - d0), abs(dr - d0)), max(abs(du - d0), abs(dd - d0))) / d0;
  float edge = max(smoothstep(0.012, 0.03, bend), smoothstep(0.03, 0.07, jump));
  // strong colour changes on a flat surface (painted markings, the panels of a gun) get a lighter line
  float l0 = luma(col);
  float cEdge = abs(luma(shown(uv - vec2(px.x, 0.0))) - luma(shown(uv + vec2(px.x, 0.0)))) + abs(luma(shown(uv + vec2(0.0, px.y))) - luma(shown(uv - vec2(0.0, px.y))));
  edge = max(edge, smoothstep(0.3, 0.55, cEdge) * 0.45);
  edge *= mix(0.45, 1.0, smoothstep(140.0, 40.0, d0)); // thinner far away, so the distance stays calm

  // --- colour: clean and a little richer, the way inked art is coloured ---
  col = mix(vec3(l0), col, 1.22);
  col = (col - 0.5) * 1.06 + 0.5;
  // shadows lean cool instead of going grey
  col = mix(col, col * vec3(0.9, 0.93, 1.08), smoothstep(0.45, 0.1, l0) * 0.5);

  col = mix(col, vec3(0.09, 0.09, 0.15), clamp(edge, 0.0, 1.0) * 0.88);
  vec2 v = vUv - 0.5;
  col *= 1.0 - dot(v, v) * 0.22;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

export class Sketch {
  constructor(renderer) {
    this.renderer = renderer;
    this.rt = null;
    this.size = new THREE.Vector2();
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, depthTest: false, depthWrite: false,
      uniforms: {
        tColor: { value: null }, tDepth: { value: null }, uTexel: { value: new THREE.Vector2() },
        uNear: { value: 0.1 }, uFar: { value: 100 }, uTime: { value: 0 }, uScale: { value: 1 },
      },
    });
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    quad.frustumCulled = false;
    this.scene.add(quad);
  }

  // Draws `scene` through the sketch pass. The target follows the canvas size.
  render(scene, camera, time) {
    const r = this.renderer, s = r.getDrawingBufferSize(this.size), u = this.material.uniforms;
    if (!this.rt || this.rt.width !== s.x || this.rt.height !== s.y) {
      if (this.rt) { this.rt.depthTexture.dispose(); this.rt.dispose(); }
      // Multisampled, so edges are smooth before the ink goes on.
      this.rt = new THREE.WebGLRenderTarget(s.x, s.y, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(s.x, s.y) });
      u.tColor.value = this.rt.texture;
      u.tDepth.value = this.rt.depthTexture;
      u.uTexel.value.set(1 / s.x, 1 / s.y);
      u.uScale.value = Math.max(1, s.y / 800) * 0.9; // lines keep their weight on sharper screens
    }
    r.setRenderTarget(this.rt);
    r.render(scene, camera);
    r.setRenderTarget(null);
    u.uNear.value = camera.near; u.uFar.value = camera.far; u.uTime.value = time;
    r.render(this.scene, this.camera);
  }
}
