// Shared materials with procedural detail injected into three's standard shaders,
// so they keep real lighting, shadows, fog and image-based light from the sky.
import * as THREE from 'three';

export const shared = {
  time: { value: 0 },
  night: { value: 0 }, // 0 day .. 1 night: lit windows and lamps
};

const NOISE = /* glsl */ `
  float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float h31(vec3 p) { return h21(p.xy + p.z * 17.13); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
  }
  // anti-aliased step: 1 inside [a,b]
  float band(float x, float a, float b) {
    float w = fwidth(x) * 0.75 + 1e-5;
    return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x));
  }
`;

/**
 * Building facade material. Attributes: fac (u, height, edge length, eave), kind.
 * Kinds: 0 plain, 1 brick+windows, 2 wall+windows, 3 glass, 4 pitched roof,
 *        5 white trim, 6 brick, 7 flat roof.
 */
export function buildingMaterial() {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = shared.night;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 fac; attribute float kind;
        varying vec4 vFac; varying float vKind; varying vec3 vWPos;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vFac = fac; vKind = kind; vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uNight;
        varying vec4 vFac; varying float vKind; varying vec3 vWPos;
        ${NOISE}
        vec3 brickWall(vec3 c, float u, float v) {
          // running bond, 8.4" x 2.6" modules
          float bh = 0.0762, bw = 0.215;
          float row = floor(v / bh);
          float bu = u + mod(row, 2.0) * bw * 0.5;
          float colI = floor(bu / bw);
          float r = h21(vec2(row, colI));
          vec3 b = c * (0.92 + 0.14 * r);
          b = mix(b, b * vec3(0.78, 0.74, 0.76), step(0.93, r)); // burnt headers
          float fu = fract(bu / bw), fv = fract(v / bh);
          float wu = fwidth(bu / bw), wv = fwidth(v / bh);
          float mort = max(1.0 - smoothstep(0.02, 0.02 + wu, min(fu, 1.0 - fu)),
                           1.0 - smoothstep(0.05, 0.05 + wv, min(fv, 1.0 - fv)));
          vec3 mortar = mix(c, vec3(0.62, 0.59, 0.54), 0.55);
          mort *= 0.35; // stylised: soft mortar, the wall reads as one warm mass
          float fade = 1.0 - smoothstep(0.08, 0.3, max(wu, wv)); // far away: average colour, no moire
          return mix(mix(c, mortar, 0.1), mix(b, mortar, mort), fade);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float facRough = roughness; float facMetal = 0.0; vec3 facEmit = vec3(0.0);
        int k = int(vKind + 0.5);
        float u = vFac.x, v = vFac.y, L = vFac.z, eave = vFac.w;
        float grime = 0.9 + 0.14 * vnoise(vWPos.xz * 0.35 + v * 0.15);
        if (k == 8) {
          // Rotunda terrace arcade: brick, a row of semicircular lunettes with white
          // fan sashes and stone arches near the top, white coping above
          vec3 c = brickWall(diffuseColor.rgb, u, v) * grime;
          c *= mix(0.78, 1.0, smoothstep(0.35, 0.75, v));
          float nb = max(floor(L / 2.9), 1.0), bay = L / nb;
          float lu = mod(u, bay) - bay * 0.5;
          float cy = eave - 1.75, rr = 0.74;
          vec2 q = vec2(lu, v - cy);
          float r = length(q), up = step(0.0, q.y);
          float arch = band(r, rr, rr + 0.16) * up;
          float glassA = (1.0 - smoothstep(rr - 0.012, rr + 0.012, r)) * up;
          float ang = atan(q.y, q.x);
          float spoke = 1.0 - smoothstep(0.035, 0.06, abs(fract(ang / (3.14159 / 5.0) + 0.5) - 0.5) * r * 3.14159 / 5.0 * 6.0);
          float sash = max(band(r, rr - 0.08, rr), max(band(r, 0.22, 0.28), max(spoke * step(0.24, r), band(q.y, -0.02, 0.05))));
          vec3 glass = vec3(0.05, 0.06, 0.07);
          c = mix(c, vec3(0.80, 0.77, 0.70), arch);
          c = mix(c, mix(glass, vec3(0.93, 0.92, 0.88), sash), glassA);
          c = mix(c, vec3(0.80, 0.77, 0.70), band(abs(lu), -1.0, rr + 0.18) * band(v, cy - 0.12, cy));
          facRough = mix(facRough, 0.1, glassA * (1.0 - sash));
          diffuseColor.rgb = c;
        } else if (k == 10) {
          // Rotunda terrace, full-storey (north) walls: tall round-arched sash windows in
          // white stone surrounds with a sill, glazing bars and a fanlight
          vec3 c = brickWall(diffuseColor.rgb, u, v) * grime;
          float nb = max(floor(L / 2.9), 1.0), bay = L / nb;
          float lu = mod(u, bay) - bay * 0.5, au = abs(lu);
          float cy = eave - 1.55, rr = 0.6, bot = cy - 2.55;
          vec2 q = vec2(lu, v - cy);
          float r = length(q), up = step(0.0, q.y);
          float inArch = (1.0 - smoothstep(rr - 0.012, rr + 0.012, r)) * up;
          float inRect = band(au, -1.0, rr) * band(v, bot, cy + 0.001) * (1.0 - up);
          float glassA = max(inArch, inRect);
          float surround = max(band(r, rr, rr + 0.15) * up, band(au, rr, rr + 0.15) * band(v, bot, cy) * (1.0 - up));
          float sill = band(au, -1.0, rr + 0.24) * band(v, bot - 0.16, bot);
          float ang = atan(q.y, q.x);
          float spoke = (1.0 - smoothstep(0.03, 0.05, abs(fract(ang / (3.14159 / 4.0) + 0.5) - 0.5) * r * 0.8)) * up;
          float rowH = (cy - bot) / 5.0;
          float bars = max(max(band(abs(lu), -1.0, 0.03), band(abs(au - rr * 0.5), -1.0, 0.025) * (1.0 - up)),
                       max(band(abs(fract((v - bot) / rowH + 0.5) - 0.5) * rowH, -1.0, 0.025) * (1.0 - up), band(q.y, -0.03, 0.04)));
          float sash = max(max(bars, spoke * step(0.18, r)), band(r, rr - 0.07, rr) * up);
          vec3 glass = vec3(0.05, 0.06, 0.07);
          c = mix(c, vec3(0.82, 0.79, 0.72), max(surround, sill));
          c = mix(c, mix(glass, vec3(0.93, 0.92, 0.88), sash), glassA);
          facRough = mix(facRough, 0.1, glassA * (1.0 - sash));
          diffuseColor.rgb = c;
        } else if (k == 1 || k == 2 || k == 6 || k == 0 || k == 9) {
          vec3 c = diffuseColor.rgb;
          if (k == 1 || k == 6 || k == 9) c = brickWall(c, u, v);
          else c *= 0.95 + 0.08 * vnoise(vec2(u, v) * 2.0);
          c *= grime;
          c *= mix(0.78, 1.0, smoothstep(0.35, 0.75, v)); // damp, darker base course
          if ((k == 1 || k == 2 || k == 9) && L > 2.0 && v > 0.8 && v < eave - 0.7) {
            float nb = max(floor(L / 3.1), 1.0), bay = L / nb;
            float lu = mod(u, bay) - bay * 0.5, au = abs(lu);
            float fl = 3.3, lv = mod(v, fl);
            float hw = min(0.56, bay * 0.3), s0 = 0.85, s1 = 2.7;
            float win = band(au, -1.0, hw) * band(lv, s0, s1);
            float fr = 0.08;
            float pane = band(au, -1.0, hw - fr) * band(lv, s0 + fr, s1 - fr);
            // 6-over-6 sash muntins
            float cw = (hw - fr) * 2.0 / 3.0, rhh = (s1 - s0 - 2.0 * fr) / 4.0;
            float gx = abs(fract((lu + hw - fr) / cw + 0.5) - 0.5) * cw;
            float gy = abs(fract((lv - s0 - fr) / rhh + 0.5) - 0.5) * rhh;
            float mun = max(1.0 - smoothstep(0.012, 0.012 + fwidth(u), gx), 1.0 - smoothstep(0.012, 0.012 + fwidth(v), gy));
            mun *= 1.0 - smoothstep(0.03, 0.12, fwidth(u)); // fade muntins with distance
            float glassAmt = pane * (1.0 - mun);
            vec3 glass = mix(vec3(0.03, 0.04, 0.05), vec3(0.13, 0.16, 0.2), smoothstep(s0, s1, lv) * 0.7);
            vec3 frame = vec3(0.92, 0.91, 0.87);
            if (k == 1) {
              // dark green louvred shutters
              float sh = band(au, hw + 0.03, hw + 0.5) * band(lv, s0, s1);
              float slat = 0.8 + 0.2 * step(0.5, fract(lv / 0.06));
              c = mix(c, vec3(0.10, 0.16, 0.12) * slat, sh);
              // stone lintel
              c = mix(c, vec3(0.80, 0.77, 0.70), band(au, -1.0, hw + 0.1) * band(lv, s1, s1 + 0.16));
            }
            c = mix(c, mix(frame, glass, pane), win);
            c = mix(c, frame, win * mun * pane);
            facRough = mix(facRough, 0.08, win * glassAmt);
            float lit = step(0.58, h31(vec3(floor(u / bay), floor(v / fl), L)));
            facEmit = vec3(1.0, 0.72, 0.42) * lit * glassAmt * uNight * 1.6;
          }
          diffuseColor.rgb = c;
        } else if (k == 3) {
          // glass curtain wall: mullion grid
          float mu = band(abs(fract(u / 1.6 + 0.5) - 0.5) * 1.6, -1.0, 0.05);
          float mv = band(abs(fract(v / 3.3 + 0.5) - 0.5) * 3.3, -1.0, 0.09);
          float frame = max(mu, mv);
          vec3 glass = mix(vec3(0.12, 0.17, 0.21), vec3(0.3, 0.38, 0.45), fract(v / 3.3));
          diffuseColor.rgb = mix(glass, vec3(0.62, 0.64, 0.66), frame);
          facRough = mix(0.06, 0.5, frame);
          facMetal = mix(0.3, 0.6, frame);
          facEmit = vec3(1.0, 0.85, 0.6) * (1.0 - frame) * step(0.5, h31(vec3(floor(u / 1.6), floor(v / 3.3), L))) * uNight * 0.9;
        } else if (k == 4) {
          // standing-seam metal / slate: seams along the slope
          float seam = 1.0 - band(abs(fract(u / 0.48 + 0.5) - 0.5) * 0.48, -1.0, 0.018) * (1.0 - smoothstep(0.02, 0.08, fwidth(u)));
          diffuseColor.rgb *= (0.86 + 0.14 * seam) * (0.9 + 0.15 * vnoise(vWPos.xz * 0.5)) * mix(0.92, 1.06, vnoise(vec2(u * 0.3, v)));
          facRough = 0.55;
          facMetal = 0.15;
        } else if (k == 5) {
          diffuseColor.rgb *= 0.95 + 0.06 * vnoise(vWPos.xz * 3.0 + vWPos.y);
          facRough = 0.6;
        } else if (k == 7) {
          diffuseColor.rgb *= 0.82 + 0.25 * vnoise(vWPos.xz * 1.7) * vnoise(vWPos.xz * 9.0);
          facRough = 0.95;
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = facRough;`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor = facMetal;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += facEmit;`);
  };
  mat.customProgramCacheKey = () => 'uvasim-building-v3';
  return mat;
}

/** Terrain: the painted ground map plus per-surface detail (grass mottling, brick walks, asphalt). */
export function patchTerrainMaterial(mat, maskTex) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.maskTex = { value: maskTex };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D maskTex; varying vec3 vWPos;
        ${NOISE}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          vec4 mk = texture2D(maskTex, vMapUv);
          vec2 w = vWPos.xz;
          float far = smoothstep(0.02, 0.12, fwidth(w.x));
          // grass: mottled, with a darker fine grain that fades with distance
          float g = 0.84 + 0.22 * vnoise(w * 0.45) + 0.1 * vnoise(w * 0.07) - 0.12 * (1.0 - far) * vnoise(w * 6.0);
          vec3 c = diffuseColor.rgb;
          c *= mix(1.0, g, mk.r);
          // brick walks: running bond with mortar
          vec2 q = w / vec2(0.215, 0.105);
          q.x += mod(floor(q.y), 2.0) * 0.5;
          vec2 f = fract(q);
          float r = h21(floor(q));
          vec2 wq2 = fwidth(q);
          float wq = max(wq2.x, wq2.y);
          float mort = max(1.0 - smoothstep(0.05, 0.05 + wq2.x, min(f.x, 1.0 - f.x)), 1.0 - smoothstep(0.08, 0.08 + wq2.y, min(f.y, 1.0 - f.y)));
          float near = 1.0 - smoothstep(0.2, 0.5, wq); // fade pattern before it aliases
          vec3 brick = mix(c * mix(1.0, 0.82 + 0.3 * r, near), vec3(0.56, 0.52, 0.47), mort * near * 0.8);
          c = mix(c, brick, mk.g);
          // asphalt grain
          c *= mix(1.0, 0.9 + 0.16 * vnoise(w * 3.0) * vnoise(w * 0.6), mk.b);
          diffuseColor.rgb = c;
        }`);
  };
  mat.customProgramCacheKey = () => 'uvasim-terrain-v2';
}
