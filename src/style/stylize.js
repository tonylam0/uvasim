// Stylised rendering (System B): applied once at startup, before any material compiles.
//
// 1. Lighting: three's physical direct-light term gets a soft two-tone terminator (a lit
//    plateau that falls off quickly into shade), blended with Lambert so form still reads.
//    It is the look of painted, cel-like sunlight on simple masses, without hard toon bands.
// 2. Grade (post): cool, slightly blue shadows and warm golden highlights, vibrance on
//    muted colours, a soft vignette.
// 3. Aerial perspective comes from the sky's fog (sky.js), tinted by the palette.
import * as THREE from 'three';
import { Effect, EffectAttribute } from 'postprocessing';

export const TOON = { value: 0.75 }; // 0 = physical Lambert, 1 = full two-tone

let applied = false;
export function applyStyle() {
  if (applied) return;
  applied = true;
  const chunk = THREE.ShaderChunk.lights_physical_pars_fragment;
  const from = /float dotNL = saturate\( dot\( geometryNormal, directLight\.direction \) \);\s*vec3 irradiance = dotNL \* directLight\.color;/;
  if (!from.test(chunk)) { console.warn('[uvasim] style: lighting chunk changed, toon light off'); return; }
  THREE.ShaderChunk.lights_physical_pars_fragment = chunk.replace(from, `float ndl = dot( geometryNormal, directLight.direction );
	float dotNL = saturate( ndl );
	float toonNL = smoothstep( -0.04, 0.3, ndl ) * 0.84 + dotNL * 0.16;
	vec3 irradiance = mix( dotNL, toonNL, ${TOON.value.toFixed(2)} ) * directLight.color;`);
}

const GRADE = /* glsl */ `
uniform float strength;
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec3 c = inputColor.rgb;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  // split tone: soft blue-violet shadows, amber highlights (warm key light, cool fill)
  vec3 g = c * mix(vec3(0.95, 0.95, 1.07), vec3(1.1, 1.0, 0.82), smoothstep(0.06, 0.62, l));
  float mx = max(g.r, max(g.g, g.b)), mn = min(g.r, min(g.g, g.b));
  float sat = (mx - mn) / (mx + 1e-4);
  float lg = dot(g, vec3(0.2126, 0.7152, 0.0722));
  g = mix(vec3(lg), g, 1.0 + 0.2 * (1.0 - sat));
  g = mix(vec3(lg), g, 1.0 - 0.1 * smoothstep(0.55, 0.95, sat)); // tame neon greens
  g = mix(g, smoothstep(0.0, 1.0, g), 0.18); // gentle S-curve
  vec2 q = uv - 0.5;
  g *= 1.0 - 0.32 * dot(q, q);
  outputColor = vec4(mix(c, g, strength), inputColor.a);
}`;
export class StyleGradeEffect extends Effect {
  constructor({ strength = 1 } = {}) {
    super('StyleGradeEffect', GRADE, { uniforms: new Map([['strength', new THREE.Uniform(strength)]]) });
  }
}

// ---------------------------------------------------------------------------------
// Atmosphere (shader-pack style, after BSL / Complementary): one depth-aware post pass.
//  - aerial haze by distance whose colour brightens and warms toward the sun (cheap
//    Mie forward-scattering lobe), so the far Lawn glows gold on the sun side and
//    stays cool blue-violet away from it;
//  - volumetric light shafts: march from each pixel toward the sun's screen position
//    and count unoccluded sky (depth = far plane). Gaps in the tree canopy, colonnades
//    and roof lines turn into god rays. Jittered per pixel to hide banding.
const ATMOS = /* glsl */ `
uniform mat4 uProjInv; uniform mat4 uViewInv;
uniform vec3 uSunDir; uniform vec3 uHaze; uniform vec3 uHazeAway; uniform vec3 uSunCol;
uniform vec2 uSunUV; uniform float uRays; uniform float uDensity; uniform float uScatter;
uniform float uFloor; uniform float uFalloff;
float ahash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
  vec3 c = inputColor.rgb;
  vec4 vp = uProjInv * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vp /= vp.w;
  vec3 dir = normalize((uViewInv * vec4(vp.xyz, 0.0)).xyz);
  float mu = max(dot(dir, uSunDir), 0.0);
  float lobe = pow(mu, 4.0) * 0.7 + pow(mu, 24.0) * 0.7;
  if (depth < 0.99999) {
    float dist = length(vp.xyz);
    // exponential height fog: thick in the low air over the Grounds, thinning with altitude
    float h0 = max(uViewInv[3].y - uFloor, 0.0);
    float kdy = max(uFalloff * dir.y * dist, -6.0);
    float line = abs(kdy) > 1e-3 ? (1.0 - exp(-kdy)) / kdy : 1.0;
    float f = 1.0 - exp(-uDensity * dist * exp(-uFalloff * h0) * line);
    float toward = dot(normalize(dir.xz + vec2(1e-5, 0.0)), normalize(uSunDir.xz + vec2(1e-5, 0.0))) * 0.5 + 0.5;
    vec3 fogC = mix(uHazeAway, uHaze, toward * toward) + uSunCol * lobe * uScatter;
    c = mix(c, fogC, f);
  }
  if (uRays > 0.001) {
    const int N = 36;
    vec2 d = (uSunUV - uv) / float(N);
    vec2 p = uv + d * ahash(uv * 731.0 + fract(uSunUV * 17.0));
    float acc = 0.0, w = 1.0, wsum = 0.0;
    for (int i = 0; i < N; i++) {
      vec2 q = p + d * float(i);
      float inside = step(0.0, q.x) * step(q.x, 1.0) * step(0.0, q.y) * step(q.y, 1.0);
      // light source = sky pixels near the sun disc; occluders in front of it make the shafts
      vec2 qo = (q - uSunUV) * vec2(1.6, 1.0);
      float src = exp(-dot(qo, qo) * 40.0);
      acc += (readDepth(clamp(q, 0.0, 1.0)) >= 0.99999 ? 1.0 : 0.0) * src * w * inside;
      wsum += w;
      w *= 0.955;
    }
    acc /= wsum;
    vec2 off = (uv - uSunUV) * vec2(1.6, 1.0);
    float fall = exp(-dot(off, off) * 0.8);
    c += uSunCol * acc * fall * uRays;
  }
  outputColor = vec4(c, inputColor.a);
}`;
export class AtmosphereEffect extends Effect {
  constructor({ density = 1 / 650, falloff = 1 / 90, rays = 2.2, scatter = 1.1 } = {}) {
    super('AtmosphereEffect', ATMOS, {
      attributes: EffectAttribute.DEPTH,
      uniforms: new Map([
        ['uProjInv', new THREE.Uniform(new THREE.Matrix4())], ['uViewInv', new THREE.Uniform(new THREE.Matrix4())],
        ['uSunDir', new THREE.Uniform(new THREE.Vector3(0, 1, 0))], ['uHaze', new THREE.Uniform(new THREE.Color())],
        ['uSunCol', new THREE.Uniform(new THREE.Color())], ['uSunUV', new THREE.Uniform(new THREE.Vector2(0.5, 0.5))],
        ['uRays', new THREE.Uniform(0)], ['uDensity', new THREE.Uniform(density)], ['uScatter', new THREE.Uniform(scatter)],
        ['uHazeAway', new THREE.Uniform(new THREE.Color())], ['uFloor', new THREE.Uniform(0)], ['uFalloff', new THREE.Uniform(falloff)],
      ]),
    });
    this.raysMax = rays;
    this._v = new THREE.Vector3();
    this._f = new THREE.Vector3();
  }
  /** Per frame: camera matrices, sun direction (world), haze toward/away from the sun, sun colour, ground height under the fog. */
  sync(camera, sunDir, haze, hazeAway, sunCol, floor) {
    camera.updateMatrixWorld();
    const u = this.uniforms;
    u.get('uProjInv').value.copy(camera.projectionMatrixInverse);
    u.get('uViewInv').value.copy(camera.matrixWorld);
    u.get('uSunDir').value.copy(sunDir);
    u.get('uHaze').value.copy(haze);
    u.get('uHazeAway').value.copy(hazeAway);
    u.get('uFloor').value = floor;
    u.get('uSunCol').value.copy(sunCol);
    // sun on screen: shafts fade out as the sun leaves the view or drops behind the camera
    const v = this._v.copy(camera.position).addScaledVector(sunDir, 1000).project(camera);
    u.get('uSunUV').value.set(v.x * 0.5 + 0.5, v.y * 0.5 + 0.5);
    camera.getWorldDirection(this._f);
    const facing = THREE.MathUtils.smoothstep(this._f.dot(sunDir), 0.0, 0.55);
    u.get('uRays').value = this.raysMax * facing * THREE.MathUtils.smoothstep(sunDir.y, -0.02, 0.06);
  }
}
