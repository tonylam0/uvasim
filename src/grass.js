// Grass blades around the player, entirely GPU-placed (no per-frame CPU work).
//
// One InstancedBufferGeometry of N blades scattered over a TILE x TILE square. The
// vertex shader wraps each blade into the tile centred on the camera, so blades stay
// fixed in the world while the patch follows you. Height comes from a float texture
// of the terrain (manual bilinear), placement from the ground mask (lawns only),
// and colour from the lawn tint map under each blade, so blades blend into the
// ground seamlessly. Built on MeshStandardMaterial: real sun, shadows and fog for free.
import * as THREE from 'three';
import { shared } from './materials.js';

const N = 180000;
const TILE = 70;
const RADIUS = 32;

export function buildGrass(scene, terrain, groundMap) {
  // blade: 3 segments, tapering to a tip (7 verts)
  const base = new THREE.BufferGeometry();
  const P = [], I = [];
  const segs = 3;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, w = 0.5 * (1 - t * 0.85);
    if (i < segs) P.push(-w, t, 0, w, t, 0);
    else P.push(0, 1, 0);
  }
  for (let i = 0; i < segs - 1; i++) {
    const a = i * 2;
    I.push(a, a + 1, a + 3, a, a + 3, a + 2);
  }
  const last = (segs - 1) * 2;
  I.push(last, last + 1, segs * 2);
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  geo.setIndex(I);
  const seed = new Float32Array(N * 4);
  for (let i = 0; i < N; i++) seed.set([Math.random() * TILE, Math.random() * TILE, Math.random(), Math.random()], i * 4);
  geo.setAttribute('seed', new THREE.InstancedBufferAttribute(seed, 4));
  geo.instanceCount = N;

  // terrain height texture (exact float values, bilinear in the shader)
  const hTex = new THREE.DataTexture(terrain.heights, terrain.cols, terrain.rows, THREE.RedFormat, THREE.FloatType);
  hTex.needsUpdate = true;

  const uniforms = {
    uCam: { value: new THREE.Vector2() },
    uTime: shared.time,
    hTex: { value: hTex },
    maskTex: { value: groundMap.maskTexture },
    colTex: { value: groundMap.tintTexture },
    surfA: { value: groundMap.core().surfA },
    coreBox: { value: groundMap.core().box },
    uTerr: { value: new THREE.Vector4(terrain.x0, terrain.z0, terrain.dx, terrain.dz) },
    uTerrSize: { value: new THREE.Vector2(terrain.cols, terrain.rows) },
    uGround: { value: new THREE.Vector4(groundMap.ox, groundMap.oz, groundMap.widthM, groundMap.heightM) },
  };

  // Standard (not Lambert) so blades get the same stylised sun terminator as the ground
  // they stand on; specular is removed below.
  const mat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 1, metalness: 0 });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 seed;
        uniform vec2 uCam; uniform float uTime;
        uniform sampler2D hTex, maskTex, colTex, surfA;
        uniform vec4 uTerr, uGround, coreBox; uniform vec2 uTerrSize;
        varying vec3 vGrass;
        float terrainH(vec2 w) {
          vec2 g = clamp((w - uTerr.xy) / uTerr.zw, vec2(0.0), uTerrSize - 1.001);
          ivec2 i = ivec2(floor(g)); vec2 f = fract(g);
          float a = texelFetch(hTex, i, 0).r, b = texelFetch(hTex, i + ivec2(1, 0), 0).r;
          float c = texelFetch(hTex, i + ivec2(0, 1), 0).r, d = texelFetch(hTex, i + ivec2(1, 1), 0).r;
          // same triangulation as the terrain mesh: (a,b,d) and (b,e,d)
          return f.x + f.y <= 1.0 ? a + (b - a) * f.x + (c - a) * f.y : d + (c - d) * (1.0 - f.x) + (b - d) * (1.0 - f.y);
        }`)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);')
      .replace('#include <begin_vertex>', `
        vec2 wp = mod(seed.xy - uCam + ${TILE / 2}.0, ${TILE}.0) - ${TILE / 2}.0 + uCam;
        float dist = length(wp - uCam);
        vec2 guv = (wp - uGround.xy) / uGround.zw;
        guv.y = 1.0 - guv.y;
        float grass = texture2D(maskTex, guv).r;
        // study area: the crisp lawn channel (blades stop at the walk's edge)
        vec2 cuv = (wp - coreBox.xy) / coreBox.zw;
        if (min(cuv.x, cuv.y) > 0.003 && max(cuv.x, cuv.y) < 0.997) grass = smoothstep(0.5, 0.62, texture2D(surfA, cuv).r);
        float fade = 1.0 - smoothstep(${RADIUS * 0.55}, ${RADIUS}.0, dist);
        float keep = step(seed.z, grass * 1.15 - 0.1) * fade;
        float hgt = (0.16 + 0.24 * seed.w * seed.w) * keep;
        float ang = seed.z * 6.2832 * 7.0;
        vec2 dir = vec2(cos(ang), sin(ang));
        float wid = 0.05 + 0.03 * seed.w;
        // wind: travelling gusts plus per-blade flutter
        float gust = sin(uTime * 1.6 - wp.x * 0.25 - wp.y * 0.18) * 0.5 + 0.5;
        float bend = (0.15 + 0.55 * gust * gust + 0.1 * sin(uTime * 4.0 + seed.z * 40.0)) * position.y * position.y;
        vec3 transformed = vec3(wp.x, terrainH(wp) - 0.02, wp.y);
        transformed.xz += dir * position.x * wid;
        transformed.y += position.y * hgt;
        transformed.xz += vec2(0.8, 0.45) * bend * hgt;
        vec3 gc = texture2D(colTex, guv).rgb;
        // base matches the painted ground (no dark specks); tips lighten to a sunlit
        // yellow-green, and passing gusts sweep a sheen across the field
        vec3 tip = mix(gc * 1.16, vec3(0.78, 0.86, 0.42), 0.28);
        vGrass = mix(gc * 0.94, tip, position.y * position.y) * (0.94 + 0.12 * seed.w);
        vGrass += vec3(0.07, 0.08, 0.03) * gust * gust * position.y;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGrass;')
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( vGrass, 1.0 );')
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz); // both faces lit as the ground (world up)')
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n reflectedLight.directSpecular = vec3(0.0); reflectedLight.indirectSpecular = vec3(0.0);');
  };
  mat.customProgramCacheKey = () => 'uvasim-grass-v5';

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  scene.add(mesh);

  return {
    mesh,
    update(camera) {
      uniforms.uCam.value.set(camera.position.x, camera.position.z);
    },
  };
}
