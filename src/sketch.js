import * as THREE from 'three';

// The hand-drawn look. The game is rendered normally into a texture, and one
// more pass redraws it like a marker sketch on paper:
//  - ink outlines wherever depth or colour changes sharply, with a wobble
//    that re-settles a few times a second, the way redrawn frames "boil";
//  - colours flattened into a few tones, as if filled in with markers;
//  - hatching instead of smooth shadow in the dark areas;
//  - paper grain and a soft vignette over everything.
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
  // The line wobble: a slow field that jumps to a new shape six times a second.
  float tick = floor(uTime * 6.0);
  vec2 aspect = vec2(uTexel.y / uTexel.x, 1.0);
  vec2 wob = vec2(noise(vUv * aspect * 34.0 + tick * 7.3), noise(vUv * aspect * 34.0 + 31.0 - tick * 3.1)) - 0.5;
  vec2 uv = vUv + wob * uTexel * 2.6 * uScale;
  vec2 px = uTexel * 1.25 * uScale;

  vec3 col = shown(uv);
  // --- outlines ---
  float d0 = lin(uv);
  float dl = lin(uv - vec2(px.x, 0.0)), dr = lin(uv + vec2(px.x, 0.0)), du = lin(uv + vec2(0.0, px.y)), dd = lin(uv - vec2(0.0, px.y));
  float dEdge = (abs(dl + dr - 2.0 * d0) + abs(du + dd - 2.0 * d0)) / d0;
  float l0 = luma(col);
  float cEdge = abs(luma(shown(uv - vec2(px.x, 0.0))) - luma(shown(uv + vec2(px.x, 0.0)))) + abs(luma(shown(uv + vec2(0.0, px.y))) - luma(shown(uv - vec2(0.0, px.y))));
  float far = smoothstep(150.0, 60.0, d0); // lines thin out with distance
  float edge = max(smoothstep(0.02, 0.06, dEdge), smoothstep(0.16, 0.34, cEdge) * 0.8) * (0.35 + 0.65 * far);
  // the pen is not perfectly even
  edge *= 0.72 + 0.28 * noise(vUv * aspect * 220.0 + tick);

  // --- marker fill: a few flat tones, keeping the hue ---
  float steps = 5.0;
  float q = (floor(l0 * steps) + 0.5) / steps;
  col = mix(col, col * (q / max(l0, 0.02)), 0.75);
  // markers are bolder than paint: push the colour a little
  col = mix(vec3(luma(col)), col, 1.3);
  col = (col - 0.5) * 1.08 + 0.5;
  // a little unevenness, like marker on paper
  col *= 0.95 + 0.07 * noise(vUv * aspect * 9.0);

  // --- hatching in the shadows ---
  vec2 fc = gl_FragCoord.xy / uScale + wob * 3.0;
  float h1 = smoothstep(0.55, 0.95, sin((fc.x + fc.y) * 0.75) * 0.5 + 0.5);
  float h2 = smoothstep(0.55, 0.95, sin((fc.x - fc.y) * 0.75) * 0.5 + 0.5);
  float near = step(d0, uFar * 0.8); // the sky is left clean
  float dark = smoothstep(0.34, 0.14, l0) * near, darker = smoothstep(0.16, 0.05, l0) * near;
  col = mix(col, col * 0.62, h1 * dark * 0.8);
  col = mix(col, col * 0.62, h2 * darker * 0.8);

  // --- paper ---
  float grain = noise(gl_FragCoord.xy * 0.9) * 0.6 + noise(gl_FragCoord.xy * 0.23) * 0.4;
  col = mix(col, col * vec3(1.03, 1.0, 0.93), 0.6);
  col *= 0.93 + 0.09 * grain;
  col = mix(col, vec3(0.10, 0.09, 0.13), clamp(edge, 0.0, 1.0) * 0.92);
  vec2 v = vUv - 0.5;
  col *= 1.0 - dot(v, v) * 0.35;
  gl_FragColor = vec4(col, 1.0);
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
      this.rt = new THREE.WebGLRenderTarget(s.x, s.y, { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(s.x, s.y) });
      u.tColor.value = this.rt.texture;
      u.tDepth.value = this.rt.depthTexture;
      u.uTexel.value.set(1 / s.x, 1 / s.y);
      u.uScale.value = Math.max(1, s.y / 720); // lines keep their weight on sharper screens
    }
    r.setRenderTarget(this.rt);
    r.render(scene, camera);
    r.setRenderTarget(null);
    u.uNear.value = camera.near; u.uFar.value = camera.far; u.uTime.value = time;
    r.render(this.scene, this.camera);
  }
}
