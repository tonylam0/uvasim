// Shared materials with procedural detail injected into three's standard shaders,
// so they keep real lighting, shadows, fog and image-based light from the sky.
import * as THREE from 'three';

export const shared = {
  time: { value: 0 },
  night: { value: 0 }, // 0 day .. 1 night: lit windows and lamps
};

export const NOISE = /* glsl */ `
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

// Paving library (linear colours). Patterns are in metres in a walk-aligned frame
// (a along the walk, b across it) and fade to their average colour before they alias.
const PAVING = /* glsl */ `
  const vec3 BRICK = vec3(0.40, 0.135, 0.075);  // UVA red paving brick
  const vec3 SAND = vec3(0.32, 0.29, 0.24);     // swept sand joints
  vec3 brickTone(vec2 id) {
    float r = h21(id * 1.37 + 0.71), q = h21(id * 2.11 + 4.3);
    vec3 c = BRICK * (0.8 + 0.38 * r);
    c = mix(c, c * vec3(1.12, 0.9, 0.8), step(0.62, q) * 0.7);    // orange-fired
    c = mix(c, c * vec3(0.62, 0.58, 0.64), step(0.93, q));        // dark clinkers
    return c;
  }
  // one brick: id, distance to its nearest joint (brick widths), pixel footprint
  vec3 brickFace(vec2 id, float edge, float aa, float jw) {
    float j = 1.0 - smoothstep(jw, jw + aa, edge);
    float bevel = mix(0.8, 1.0, smoothstep(0.0, 0.18, edge));
    return mix(brickTone(id) * bevel, SAND, j);
  }
  vec3 brickFar() { return mix(BRICK * 0.98, SAND, 0.12); }
  // herringbone, bricks 2:1, spine along a (45 degree bricks); w = brick width (m)
  vec3 herringbone(vec2 ab, float w) {
    vec2 p = vec2(ab.x - ab.y, ab.x + ab.y) * (0.70710678 / w);
    vec2 c = floor(p), f = p - c;
    float m = mod(c.x - c.y, 4.0);
    vec2 id; vec4 e; // distance to the left, right, bottom, top joints
    if (m < 0.5)      { id = c;                    e = vec4(f.x, 2.0 - f.x, f.y, 1.0 - f.y); }
    else if (m < 1.5) { id = c - vec2(1.0, 0.0);   e = vec4(1.0 + f.x, 1.0 - f.x, f.y, 1.0 - f.y); }
    else if (m < 2.5) { id = c + vec2(500.0, -1.0); e = vec4(f.x, 1.0 - f.x, 1.0 + f.y, 1.0 - f.y); }
    else              { id = c + vec2(500.0, 0.0);  e = vec4(f.x, 1.0 - f.x, f.y, 2.0 - f.y); }
    float aa = max(fwidth(p.x), fwidth(p.y));
    vec3 col = brickFace(id, min(min(e.x, e.y), min(e.z, e.w)), aa, 0.04);
    return mix(col, brickFar(), smoothstep(0.2, 0.55, aa));
  }
  // running bond: courses along a, brick len x wid (m)
  vec3 runningBond(vec2 ab, float len, float wid) {
    vec2 q = vec2(ab.x / len, ab.y / wid);
    q.x += mod(floor(q.y), 2.0) * 0.5;
    vec2 c = floor(q), f = q - c;
    float edge = min(min(f.x, 1.0 - f.x) * len / wid, min(f.y, 1.0 - f.y));
    float aa = max(fwidth(q.x) * len / wid, fwidth(q.y));
    vec3 col = brickFace(c + 900.0, edge, aa, 0.04);
    return mix(col, brickFar(), smoothstep(0.2, 0.55, aa));
  }
  // a course of bricks along an edge: len along it, wid across, d = distance from the edge
  vec3 edgeCourse(float a, float d, float len, float wid) {
    float q = a / len, f = fract(q), u = min(len, wid);
    float edge = min(min(f, 1.0 - f) * len, min(d, wid - d)) / u;
    float aa = fwidth(q) * len / u;
    return mix(brickFace(vec2(floor(q), 77.0), edge, aa, 0.05), brickFar(), smoothstep(0.2, 0.55, aa));
  }
  vec3 concrete(vec2 ab, vec2 w, float dEdge) {
    vec3 c = vec3(0.50, 0.48, 0.44);
    c *= 0.9 + 0.12 * vnoise(w * 0.35) * vnoise(w * 1.3 + 7.0);              // weathering
    float broom = vnoise(vec2(ab.x * 2.0, ab.y * 90.0));
    float aa = fwidth(ab.x) + fwidth(ab.y);
    float near = 1.0 - smoothstep(0.01, 0.06, aa);
    c *= 1.0 + (broom - 0.5) * 0.07 * near;
    c *= 1.0 + (h21(floor(w * 140.0)) - 0.5) * 0.08 * near;                  // sand grains
    return c;
  }
  vec3 asphalt(vec2 w, float chip) {
    vec3 c = mix(vec3(0.075, 0.075, 0.078), vec3(0.30, 0.28, 0.25), chip);
    float aa = fwidth(w.x) + fwidth(w.y);
    float near = 1.0 - smoothstep(0.01, 0.05, aa);
    c *= 0.88 + 0.2 * vnoise(w * 0.4) * vnoise(w * 1.7 + 3.0);              // patching, wear
    float s = h21(floor(w * mix(55.0, 38.0, chip)));
    vec3 stone = mix(vec3(0.17, 0.16, 0.15), vec3(0.5, 0.45, 0.38), chip) * (0.8 + 0.4 * h21(floor(w * 38.0) + 9.0));
    c = mix(c, stone, step(mix(0.82, 0.55, chip), s) * near * 0.8);
    return c;
  }
  vec3 sandstone(vec2 ab, vec2 w) {
    const vec3 BUFF = vec3(0.60, 0.52, 0.37);
    vec2 q = vec2(ab.x / 0.9, ab.y / 0.6);
    q.x += mod(floor(q.y), 2.0) * 0.5;
    vec2 id = floor(q), f = fract(q);
    float aa = max(fwidth(q.x) * 0.9, fwidth(q.y) * 0.6);
    float edge = min(min(f.x, 1.0 - f.x) * 0.9, min(f.y, 1.0 - f.y) * 0.6);
    float r = h21(id + 31.0), r2 = h21(id * 1.7 + 3.0);
    vec3 c = BUFF * (0.9 + 0.16 * r) * mix(vec3(1.0), vec3(1.04, 1.0, 0.92), r2);
    float near = 1.0 - smoothstep(0.01, 0.05, fwidth(w.x) + fwidth(w.y));
    c *= 1.0 + (vnoise(vec2(ab.x * 1.5 + r * 9.0, ab.y * 22.0)) - 0.5) * 0.08 * near;
    c *= 1.0 + (h21(floor(w * 160.0)) - 0.5) * 0.05 * near;
    float joint = 1.0 - smoothstep(0.004, 0.004 + aa * 0.9 + 0.003, edge);
    c = mix(c, c * 0.55, joint * near);
    return mix(c, BUFF * 0.97, smoothstep(0.25, 0.6, aa));
  }
  // compacted gravel ("honeystone"): small stones in warm tans
  vec3 gravel(vec2 w) {
    vec3 c = vec3(0.42, 0.33, 0.21);
    float aa = fwidth(w.x) + fwidth(w.y);
    float near = 1.0 - smoothstep(0.008, 0.04, aa);
    vec2 q = w * 45.0;
    vec2 id = floor(q), f = fract(q) - 0.5;
    float r = h21(id), r2 = h21(id + 17.0);
    float stone = 1.0 - smoothstep(0.28, 0.45, length(f + (vec2(r, r2) - 0.5) * 0.3));
    vec3 sc = c * (0.72 + 0.6 * r) * mix(vec3(1.0), vec3(1.06, 1.0, 0.9), r2);
    c *= 0.9 + 0.14 * vnoise(w * 0.8);
    return mix(c, mix(c * 0.8, sc, stone), near);
  }
  // shredded hardwood mulch
  vec3 mulch(vec2 w) {
    vec3 c = vec3(0.11, 0.064, 0.036);
    float aa = fwidth(w.x) + fwidth(w.y);
    float near = 1.0 - smoothstep(0.01, 0.05, aa);
    float a = h21(floor(w * 4.0)) * 3.14159;
    vec2 r = mat2(cos(a), -sin(a), sin(a), cos(a)) * w;
    float strand = vnoise(vec2(r.x * 7.0, r.y * 70.0)) * vnoise(vec2(r.x * 3.0, r.y * 30.0) + 5.0);
    c *= mix(1.0, 0.65 + 1.0 * strand, near);
    // lighter fresh chips: thin slivers along the strand direction
    vec2 ch = vec2(r.x * 9.0, r.y * 40.0);
    float chip = step(0.9, h21(floor(ch))) * (1.0 - smoothstep(0.25, 0.5, abs(fract(ch.y) - 0.5)));
    c = mix(c, vec3(0.2, 0.12, 0.07), chip * near * 0.6);
    return c * (0.9 + 0.2 * vnoise(w * 0.5));
  }
`;

/**
 * Terrain: in the study area, crisp per-material surfaces from the core surface maps
 * (groundmap.js): lawn, herringbone brick with brick-on-edge borders, concrete, asphalt and
 * chip seal, gravel with brick borders, mulch, road paint. Elsewhere, the painted ground
 * map with light detail.
 */
export function patchTerrainMaterial(mat, groundMap) {
  const core = groundMap.core();
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, {
      maskTex: { value: groundMap.maskTexture }, tintTex: { value: groundMap.tintTexture },
      surfA: { value: core.surfA }, surfB: { value: core.surfB }, surfC: { value: core.surfC }, surfDir: { value: core.dir },
      coreBox: { value: core.box }, coreTexel: { value: core.texel }, coreAxis: { value: new THREE.Vector2(...core.axis) },
    });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D maskTex, tintTex, surfA, surfB, surfC, surfDir;
        uniform vec4 coreBox; uniform float coreTexel; uniform vec2 coreAxis;
        varying vec3 vWPos;
        ${NOISE}
        ${PAVING}
        float cover(float v) { float w = max(fwidth(v) * 0.8, 0.03); return smoothstep(0.5 - w, 0.5 + w, v); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          vec2 w = vWPos.xz;
          float far = smoothstep(0.02, 0.12, fwidth(w.x));
          float mottle = 0.84 + 0.22 * vnoise(w * 0.45) + 0.1 * vnoise(w * 0.07) - 0.12 * (1.0 - far) * vnoise(w * 6.0);
          vec2 cuv = (w - coreBox.xy) / coreBox.zw;
          float inCore = step(0.003, min(cuv.x, cuv.y)) * step(max(cuv.x, cuv.y), 0.997);
          if (inCore > 0.5) {
            vec4 A = texture2D(surfA, cuv), B = texture2D(surfB, cuv), Dr = texture2D(surfDir, cuv);
            // distance to each material's edge (m, + inside) from the blurred maps' slope
            float e = 1.0 / coreBox.z * coreTexel;
            vec4 Ax = texture2D(surfA, cuv + vec2(e, 0.0)) - texture2D(surfA, cuv - vec2(e, 0.0));
            vec4 Az = texture2D(surfA, cuv + vec2(0.0, e)) - texture2D(surfA, cuv - vec2(0.0, e));
            vec4 Bx = texture2D(surfB, cuv + vec2(e, 0.0)) - texture2D(surfB, cuv - vec2(e, 0.0));
            vec4 Bz = texture2D(surfB, cuv + vec2(0.0, e)) - texture2D(surfB, cuv - vec2(0.0, e));
            vec4 gA = sqrt(Ax * Ax + Az * Az) / (2.0 * coreTexel) + 1e-3;
            vec4 gB = sqrt(Bx * Bx + Bz * Bz) / (2.0 * coreTexel) + 1e-3;
            vec4 dA = (A - 0.5) / gA, dB = (B - 0.5) / gB;
            // walk direction: frame (a along, b across)
            vec2 c2 = Dr.rg * 2.0 - 1.0;
            vec2 dir = coreAxis;
            if (dot(c2, c2) > 0.04) { float t = 0.5 * atan(c2.y, c2.x); dir = vec2(cos(t), sin(t)); }
            vec2 ab = vec2(dot(w, dir), dot(w, vec2(-dir.y, dir.x)));
            float cL = cover(A.r), cBr = cover(A.g), cAs = cover(A.b), cCo = cover(A.a), cGr = cover(B.r), cBd = cover(B.g);
            float cSt = cover(texture2D(surfC, cuv).r);
            vec3 lawn = texture2D(tintTex, vMapUv).rgb * mottle;
            // brick: herringbone field, a course of brick on edge along each side (HALS
            // VA-63 p.299), or flat bands where flagged (colonnade outer edge)
            vec3 brick = herringbone(ab, 0.1);
            brick = mix(brick, runningBond(ab, 0.2, 0.1), step(0.5, Dr.a));
            float border = step(dA.g, 0.2) * (1.0 - step(0.5, Dr.a));
            brick = mix(brick, edgeCourse(ab.x, dA.g, 0.057, 0.2), border);
            vec3 conc = concrete(ab, w, dA.a);
            vec3 asph = asphalt(w, step(0.5, Dr.b));
            // gravel garden paths: compacted gravel with brick borders (HALS VA-63 p.303)
            vec3 grav = gravel(w);
            grav = mix(grav, edgeCourse(ab.x, dB.r, 0.2, 0.1), step(dB.r, 0.1));
            vec3 bed = mulch(w);
            vec3 sum = lawn * cL + brick * cBr + asph * cAs + conc * cCo + grav * cGr + bed * cBd + sandstone(ab, w) * cSt;
            float tot = cL + cBr + cAs + cCo + cGr + cBd + cSt;
            vec3 col = tot > 1.0 ? sum / tot : sum + diffuseColor.rgb * (1.0 - tot);
            // road paint, worn
            float wear = 0.7 + 0.3 * vnoise(w * 3.0);
            col = mix(col, vec3(0.78, 0.78, 0.74), smoothstep(0.25, 0.6, B.b) * wear * (1.0 - cL));
            col = mix(col, vec3(0.75, 0.52, 0.06), smoothstep(0.25, 0.6, B.a) * wear * (1.0 - cL));
            diffuseColor.rgb = col;
          } else {
            vec4 mk = texture2D(maskTex, vMapUv);
            vec3 c = diffuseColor.rgb;
            c *= mix(1.0, mottle, mk.r);
            c *= mix(1.0, 0.9 + 0.16 * vnoise(w * 3.0) * vnoise(w * 0.6), mk.b);
            diffuseColor.rgb = c;
          }
        }`);
  };
  mat.customProgramCacheKey = () => 'uvasim-terrain-v4';
}

export { PAVING };
