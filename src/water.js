import * as THREE from 'three';
import { shared } from './materials.js';

const MAX_EDGES = 12;
const REACH = 140;
const waters = [];

const RIPPLE = /* glsl */ `
  uniform float uTime;
  vec2 rippleGrad(vec2 p) {
    vec2 g = vec2(0.0);
    vec2 k0 = normalize(vec2(0.83, 0.56)), k1 = normalize(vec2(-0.35, 0.94)), k2 = normalize(vec2(0.97, -0.24)), k3 = normalize(vec2(-0.71, -0.7));
    g += k0 * 0.010 * 3.1 * cos(dot(k0, p) * 3.1 + uTime * 1.3);
    g += k1 * 0.008 * 4.7 * cos(dot(k1, p) * 4.7 + uTime * 1.7);
    g += k2 * 0.005 * 8.3 * cos(dot(k2, p) * 8.3 + uTime * 2.6);
    g += k3 * 0.003 * 13.9 * cos(dot(k3, p) * 13.9 + uTime * 3.4);
    vec2 q = p * 6.0 + vec2(uTime * 0.31, -uTime * 0.23);
    g += 0.012 * vec2(sin(q.x * 1.7 + sin(q.y * 2.3)), cos(q.y * 1.9 + sin(q.x * 2.9)));
    return g;
  }
  vec3 rippleNormal(vec2 p) { vec2 g = rippleGrad(p) * 0.45; return normalize(vec3(-g.x, 1.0, -g.y)); }
  float caustic(vec2 p, float t) {
    vec2 q = p * 2.6;
    float c = 0.0;
    for (int i = 0; i < 3; i++) {
      q = vec2(q.x + sin(q.y * 1.3 + t * 0.7), q.y + cos(q.x * 1.1 - t * 0.6));
      c += 1.0 / (1.0 + 14.0 * abs(sin(q.x) * sin(q.y)));
    }
    return c / 3.0;
  }
`;

function edgesOf(ring) {
  let a = 0;
  for (let i = 0; i < ring.length; i += 2) { const j = (i + 2) % ring.length; a += ring[i] * ring[j + 1] - ring[j] * ring[i + 1]; }
  const s = Math.sign(a) || 1;
  const out = [];
  for (let i = 0; i < ring.length && out.length < MAX_EDGES; i += 2) {
    const j = (i + 2) % ring.length;
    const dx = ring[j] - ring[i], dz = ring[j + 1] - ring[i + 1], L = Math.hypot(dx, dz);
    if (L < 1e-4) continue;
    const nx = (dz / L) * s, nz = (-dx / L) * s;
    out.push(new THREE.Vector4(nx, nz, nx * ring[i] + nz * ring[i + 1], 0));
  }
  while (out.length < MAX_EDGES) out.push(new THREE.Vector4(0, 0, 1e4, 0));
  return out;
}

export function createWater(scene, { ring, y, depth }) {
  const shape = new THREE.Shape();
  for (let i = 0; i < ring.length; i += 2) (i ? shape.lineTo(ring[i], -ring[i + 1]) : shape.moveTo(ring[i], -ring[i + 1]));
  const geo = new THREE.ShapeGeometry(shape);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, y, 0);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  const rt = new THREE.WebGLRenderTarget(512, 512, { type: THREE.HalfFloatType, samples: 0 });
  const textureMatrix = new THREE.Matrix4();
  const uniforms = {
    tRefl: { value: rt.texture }, textureMatrix: { value: textureMatrix }, uReflMix: { value: 0 },
    uTime: shared.time, uDepth: { value: depth }, uEdges: { value: edgesOf(ring) },
  };
  const mat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.035, metalness: 0, ior: 1.333, envMapIntensity: 1 });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform mat4 textureMatrix;\nvarying vec4 vReflUv;\nvarying vec3 vWaterP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvReflUv = textureMatrix * vec4(transformed, 1.0);\nvWaterP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D tRefl;
        uniform float uReflMix, uDepth;
        uniform vec4 uEdges[${MAX_EDGES}];
        varying vec4 vReflUv;
        varying vec3 vWaterP;
        ${RIPPLE}
        float poolEdge(vec2 p) { float d = 1e4; for (int i = 0; i < ${MAX_EDGES}; i++) d = min(d, uEdges[i].z - dot(uEdges[i].xy, p)); return d; }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec3 wN = rippleNormal(vWaterP.xz);
        vec3 wV = normalize(cameraPosition - vWaterP);
        vec3 wR = refract(-wV, wN, 1.0 / 1.333);
        float wT = uDepth / max(-wR.y, 0.08);
        vec3 wF = vWaterP + wR * wT;
        float wE = max(poolEdge(wF.xz), 0.0);
        vec3 floorCol = vec3(0.50, 0.52, 0.51) * mix(0.42, 1.0, smoothstep(0.0, 0.45, wE));
        floorCol *= 0.9 + 0.32 * smoothstep(0.35, 0.9, caustic(wF.xz * 0.8, uTime * 0.7)) * smoothstep(0.05, 0.4, wE);
        float wL = wT + uDepth;
        vec3 wAbs = exp(-vec3(0.55, 0.12, 0.07) * wL * 1.6);
        float wFr = 0.02 + 0.98 * pow(1.0 - clamp(dot(wN, wV), 0.0, 1.0), 5.0);
        diffuseColor.rgb = (floorCol * wAbs + vec3(0.03, 0.09, 0.10) * (1.0 - wAbs)) * (1.0 - wFr);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = normalize((viewMatrix * vec4(wN, 0.0)).xyz);`)
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
        {
          vec4 ru = vReflUv;
          ru.xy += wN.xz * ru.w * 0.018;
          vec3 refl = texture2DProj(tRefl, ru).rgb;
          radiance = mix(radiance, refl, uReflMix);
        }`);
  };
  mat.customProgramCacheKey = () => 'uvasim-water-v1';
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrixWorld(true);
  scene.add(mesh);
  const w = { mesh, rt, textureMatrix, uniforms, y, centre: geo.boundingSphere.center.clone(), box: geo.boundingBox.clone().expandByScalar(0.5) };
  waters.push(w);
  return w;
}

const vcam = new THREE.PerspectiveCamera();
const plane = new THREE.Plane(), clip = new THREE.Vector4(), q = new THREE.Vector4();
const N = new THREE.Vector3(0, 1, 0), P = new THREE.Vector3(), C = new THREE.Vector3(), L = new THREE.Vector3(), T = new THREE.Vector3(), rot = new THREE.Matrix4();
const frustum = new THREE.Frustum(), pv = new THREE.Matrix4(), size = new THREE.Vector2();

export function updateWater(renderer, scene, camera, hide = []) {
  if (!waters.length) return;
  if (!camera.isPerspectiveCamera) { for (const w of waters) w.uniforms.uReflMix.value = 0; return; }
  camera.updateMatrixWorld();
  pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  frustum.setFromProjectionMatrix(pv);
  C.setFromMatrixPosition(camera.matrixWorld);
  for (const w of waters) {
    w.uniforms.uReflMix.value = 0;
    if (C.distanceTo(w.centre) > REACH || C.y < w.y + 0.05 || !frustum.intersectsBox(w.box)) continue;
    renderer.getDrawingBufferSize(size);
    const rw = Math.min(1024, Math.round(size.x * 0.5)), rh = Math.min(1024, Math.round(size.y * 0.5));
    if (w.rt.width !== rw || w.rt.height !== rh) w.rt.setSize(rw, rh);
    P.set(w.centre.x, w.y, w.centre.z);
    rot.extractRotation(camera.matrixWorld);
    L.set(0, 0, -1).applyMatrix4(rot).add(C);
    const view = new THREE.Vector3().subVectors(P, C).reflect(N).negate().add(P);
    T.subVectors(P, L).reflect(N).negate().add(P);
    vcam.position.copy(view);
    vcam.up.set(0, 1, 0).applyMatrix4(rot).reflect(N);
    vcam.lookAt(T);
    vcam.near = camera.near;
    vcam.far = Math.min(camera.far, 400);
    vcam.updateMatrixWorld();
    vcam.projectionMatrix.copy(camera.projectionMatrix);
    w.textureMatrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    w.textureMatrix.multiply(vcam.projectionMatrix).multiply(vcam.matrixWorldInverse).multiply(w.mesh.matrixWorld);
    plane.setFromNormalAndCoplanarPoint(N, P).applyMatrix4(vcam.matrixWorldInverse);
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const e = vcam.projectionMatrix.elements;
    q.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    clip.multiplyScalar(2 / clip.dot(q));
    e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1 - 0.003; e[14] = clip.w;
    vcam.projectionMatrixInverse.copy(vcam.projectionMatrix).invert();
    const prevTarget = renderer.getRenderTarget(), prevAuto = renderer.shadowMap.autoUpdate;
    const vis = [w.mesh, ...hide].map((o) => [o, o.visible]);
    for (const [o] of vis) o.visible = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(w.rt);
    renderer.clear();
    renderer.render(scene, vcam);
    renderer.setRenderTarget(prevTarget);
    renderer.shadowMap.autoUpdate = prevAuto;
    for (const [o, v] of vis) o.visible = v;
    w.uniforms.uReflMix.value = 1;
  }
}
