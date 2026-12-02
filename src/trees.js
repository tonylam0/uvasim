// Trees: one merged trunk+crown geometry per LOD, instanced per 128 m chunk.
//
// Look: the crown is a cluster of displaced blobs whose normals are bent toward
// the crown's centre ("spherical normals"), so light wraps around the whole tree
// as one soft volume instead of showing every facet. Vertex colours bake in a
// cheap AO (darker underneath / inside). Leaves get a per-pixel speckle, and the
// vertex shader sways crowns in the wind. Near chunks draw the detailed LOD and
// cast shadows; far chunks swap to a ~4x lighter LOD.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { shared } from './materials.js';

const TCHUNK = 128;
const LOD_DIST = 170;
const CROWN_R = 3.6; // crown radius of the unscaled model (m)
const GREENS = ['#4f8a2e', '#5c9634', '#478027', '#69a13a', '#579030', '#3f7426', '#6fa63c', '#5d8f2f']; // painterly, sunlit

const EVERGREEN = new THREE.Color(0.62, 0.72, 0.68); // darker, bluer foliage

function rng(seed) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

function tagged(geo, leaf, color) {
  if (geo.index) geo = geo.toNonIndexed();
  const n = geo.attributes.position.count;
  geo.setAttribute('leaf', new THREE.Float32BufferAttribute(new Float32Array(n).fill(leaf), 1));
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.set([color.r, color.g, color.b], i * 3);
  geo.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n * 2).fill(OPAQUE_UV), 2));
  return geo;
}

// Leaf-cluster atlas drawn once on a canvas: clumps of small leaves on transparent
// background (alpha is read from the green channel by alphaMap). The top-right corner
// is a solid block that bark and inner crown blobs point their UVs at.
const OPAQUE_UV = 0.95;
const CARD_UV = 0.84;
let leafTex = null;
function leafTexture() {
  if (leafTex) return leafTex;
  const S = 256, cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(S - 28, 0, 28, 28);
  const R = S * CARD_UV / 2, cx = R, cy = S - R;
  const r = rng(42);
  for (let i = 0; i < 260; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * R * 0.86;
    const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d;
    const L = 9 + r() * 9, W = L * (0.42 + r() * 0.2);
    const v = Math.floor(170 + r() * 85);
    g.save();
    g.translate(x, y);
    g.rotate(a + (r() - 0.5) * 1.6);
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.beginPath();
    g.ellipse(0, 0, L, W, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  leafTex = new THREE.CanvasTexture(cv);
  leafTex.anisotropy = 4;
  return leafTex;
}

// Flat quads scattered over a sphere, facing roughly outward; normals point away
// from the crown centre so the whole crown shades as one soft volume.
function leafCards(r, cx, cy, cz, rad, count, half, centre) {
  const P = [], N = [], C = [], U = [];
  const d = new THREE.Vector3(), t = new THREE.Vector3(), b = new THREE.Vector3(), q = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0), c = new THREE.Vector3(), nn = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    // fibonacci-ish sphere sample with jitter
    const y = 1 - 2 * (i + r()) / count, ra = Math.sqrt(Math.max(0, 1 - y * y)), ph = i * 2.39996 + r();
    d.set(Math.cos(ph) * ra, y, Math.sin(ph) * ra);
    c.set(cx, cy, cz).addScaledVector(d, rad * (0.78 + r() * 0.3));
    q.set(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(1.4).add(d).normalize(); // card normal
    t.crossVectors(Math.abs(q.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : up, q).normalize();
    b.crossVectors(q, t);
    const rot = r() * Math.PI * 2, cs = Math.cos(rot), sn = Math.sin(rot);
    const tt = t.clone().multiplyScalar(cs).addScaledVector(b, sn), bb = b.clone().multiplyScalar(cs).addScaledVector(t, -sn);
    const h = half * (0.8 + r() * 0.45);
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]];
    for (const [u, v] of corners) {
      const px = c.x + (tt.x * u + bb.x * v) * h, py = c.y + (tt.y * u + bb.y * v) * h, pz = c.z + (tt.z * u + bb.z * v) * h;
      P.push(px, py, pz);
      nn.set(px - centre.x, py - centre.y, pz - centre.z);
      const dist = nn.length();
      nn.normalize();
      N.push(nn.x, nn.y, nn.z);
      const ao = THREE.MathUtils.clamp(0.36 + 0.42 * (nn.y * 0.5 + 0.5) + 0.32 * Math.min(dist / CROWN_R, 1), 0.3, 1.1);
      C.push(ao, ao, ao);
      U.push((u * 0.5 + 0.5) * CARD_UV, (v * 0.5 + 0.5) * CARD_UV);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setAttribute('leaf', new THREE.Float32BufferAttribute(new Float32Array(P.length / 3).fill(1), 1));
  return g;
}

function makeTree(detail, blobs, branches, seed, cardsPer, cardHalf) {
  const r = rng(seed);
  const bark = new THREE.Color('#5b4636');
  const parts = [];
  const trunkH = 4.2;
  const trunk = new THREE.CylinderGeometry(0.2, 0.36, trunkH + 1.5, detail ? 8 : 5, 1, true);
  trunk.translate(0, (trunkH + 1.5) / 2 - 0.3, 0);
  parts.push(tagged(trunk, 0, bark));
  for (let i = 0; i < branches; i++) {
    const a = (i / branches) * Math.PI * 2 + r();
    const len = 2.6 + r();
    const br = new THREE.CylinderGeometry(0.07, 0.15, len, 5, 1, true);
    br.translate(0, len / 2, 0);
    br.rotateZ(0.75 + r() * 0.3);
    br.rotateY(a);
    br.translate(0, trunkH - 0.5 + r() * 0.8, 0);
    parts.push(tagged(br, 0, bark));
  }
  // crown blobs
  const centre = new THREE.Vector3(0, trunkH + 2.6, 0);
  const crown = [], cards = [];
  for (let i = 0; i < blobs; i++) {
    const t = i / blobs;
    const ang = t * Math.PI * 2 * 2.4 + r() * 0.5;
    const rad = i === 0 ? 0 : 1.6 + r() * 1.3;
    const y = (i === 0 ? 0.6 : (r() - 0.35) * 2.6);
    const s = i === 0 ? 2.6 : 1.5 + r() * 0.9;
    const bx = Math.cos(ang) * rad + centre.x, by = y + centre.y, bz = Math.sin(ang) * rad + centre.z;
    if (cardsPer) cards.push(leafCards(r, bx, by, bz, s, Math.round(cardsPer * (s / 2) ** 2), cardHalf, centre));
    const g = new THREE.IcosahedronGeometry(s * (cardsPer ? 0.8 : 1), detail);
    // lumpy surface; smooth radial normals (icosahedron faces are flat-shaded otherwise)
    const pos = g.attributes.position, nrm = g.attributes.normal;
    for (let k = 0; k < pos.count; k++) {
      const v = new THREE.Vector3().fromBufferAttribute(pos, k);
      const d = v.clone().normalize();
      const n = Math.sin(v.x * 2.1 + i) * Math.sin(v.y * 2.3) * Math.sin(v.z * 1.9 + i * 0.7)
        + 0.5 * Math.sin(v.x * 5.3 + i * 2.0) * Math.sin(v.y * 4.7 + 1.0) * Math.sin(v.z * 5.1);
      v.multiplyScalar(1 + n * 0.13);
      pos.setXYZ(k, v.x, v.y, v.z);
      nrm.setXYZ(k, d.x, d.y, d.z);
    }
    g.translate(Math.cos(ang) * rad, y, Math.sin(ang) * rad);
    g.translate(centre.x, centre.y, centre.z);
    crown.push(g);
  }
  let cg = mergeGeometries(crown.map((g) => (g.index ? g.toNonIndexed() : g)));
  cg.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(cg.attributes.position.count * 2).fill(OPAQUE_UV), 2));
  // spherical normals + baked AO in vertex colour
  const pos = cg.attributes.position, nor = cg.attributes.normal;
  const col = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3(), n = new THREE.Vector3(), s = new THREE.Vector3();
  for (let k = 0; k < pos.count; k++) {
    v.fromBufferAttribute(pos, k);
    n.fromBufferAttribute(nor, k);
    s.copy(v).sub(centre);
    const dist = s.length();
    s.normalize();
    n.lerp(s, 0.55).normalize();
    nor.setXYZ(k, n.x, n.y, n.z);
    const ao = THREE.MathUtils.clamp(0.22 + 0.4 * (s.y * 0.5 + 0.5) + 0.25 * Math.min(dist / CROWN_R, 1), 0.2, 0.9) * (cardsPer ? 0.85 : 1);
    col.set([ao, ao, ao], k * 3);
  }
  cg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  cg.setAttribute('leaf', new THREE.Float32BufferAttribute(new Float32Array(pos.count).fill(1), 1));
  parts.push(cg, ...cards);
  return mergeGeometries(parts);
}

function treeMaterial() {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.92, metalness: 0,
    alphaMap: leafTexture(), alphaTest: 0.5, side: THREE.DoubleSide,
  });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = shared.time;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float leaf; varying float vLeaf; varying vec3 vLPos; uniform float uTime;`)
      .replace('#include <color_vertex>', `
        vColor = vec4(color, 1.0);
        #ifdef USE_INSTANCING_COLOR
          vColor.rgb *= mix(vec3(1.0), instanceColor, leaf); // bark keeps its own colour
        #endif
        vLeaf = leaf; vLPos = position;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          vec3 ip = instanceMatrix[3].xyz;
          float hgt = max(position.y - 3.0, 0.0) / 6.0;
          float t = uTime * 1.1 + ip.x * 0.043 + ip.z * 0.061;
          float sway = (sin(t) * 0.6 + sin(t * 2.3 + 1.7) * 0.3) * hgt * hgt;
          transformed.x += sway * 0.22;
          transformed.z += cos(t * 0.8) * 0.15 * hgt * hgt;
          transformed += normal * sin(uTime * 3.1 + position.y * 2.0 + position.x * 3.0 + ip.x) * 0.05 * leaf;
        }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vLeaf; varying vec3 vLPos;
        float th(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
        float vn3(vec3 p) {
          vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(th(i), th(i + vec3(1,0,0)), f.x), mix(th(i + vec3(0,1,0)), th(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(th(i + vec3(0,0,1)), th(i + vec3(1,0,1)), f.x), mix(th(i + vec3(0,1,1)), th(i + vec3(1,1,1)), f.x), f.y), f.z);
        }`)
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
        normal *= faceDirection; // cards: keep the crown-volume normal on both sides`)
      // Matte foliage: no specular at all. Grazing env/sun reflections on the double-sided
      // cards spiked past 1.0 and bloom turned them into glare blobs in the canopy.
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.directSpecular = vec3(0.0);
        reflectedLight.indirectSpecular = vec3(0.0);
        // soft back-light through the leaves (sun behind the crown), BotW-style
        if (vLeaf > 0.5) reflectedLight.directDiffuse += diffuseColor.rgb * directionalLights[0].color * vec3(1.0, 0.9, 0.35) * 0.4 * pow(saturate(dot(directionalLights[0].direction, normalize(-vViewPosition))), 4.0);`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
        gl_FragColor.rgb = (any(isnan(gl_FragColor.rgb)) ? vec3(0.0) : min(gl_FragColor.rgb, vec3(0.92)));`)
      .replace('#include <alphamap_fragment>', `#include <alphamap_fragment>
        diffuseColor.rgb *= 0.55 + 0.5 * texture2D(alphaMap, vAlphaMapUv).g;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (vLeaf > 0.5) {
          // leaf clusters: two scales of cell noise, darker gaps between clumps
          float sp = vn3(vLPos * 7.0) * 0.45 + vn3(vLPos * 2.2) * 0.35 + th(floor(vLPos * 24.0)) * 0.2;
          diffuseColor.rgb *= 0.74 + 0.46 * sp;
        } else {
          diffuseColor.rgb *= 0.85 + 0.3 * th(floor(vLPos * vec3(20.0, 3.0, 20.0)));
        }`);
  };
  mat.customProgramCacheKey = () => 'uvasim-tree-v6';
  return mat;
}

/**
 * @param pts flat array of x, z, crownRadius, kind (0 deciduous, 1 evergreen)
 * @returns {update(camera), calls}
 */
export function buildTrees(scene, pts, terrain) {
  const hi = makeTree(1, 10, 4, 7, 46, 0.85);
  const lo = makeTree(1, 5, 0, 7, 16, 1.3);
  const mat = treeMaterial();
  const depthMat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking, alphaMap: leafTexture(), alphaTest: 0.5, side: THREE.DoubleSide,
  });
  const r = rng(1819);

  const byChunk = new Map();
  for (let i = 0; i < pts.length; i += 4) {
    const k = `${Math.floor(pts[i] / TCHUNK)},${Math.floor(pts[i + 1] / TCHUNK)}`;
    let a = byChunk.get(k);
    if (!a) byChunk.set(k, (a = []));
    a.push(pts[i], pts[i + 1], pts[i + 2], pts[i + 3]);
  }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
  const chunks = [];
  for (const [key, a] of byChunk) {
    const n = a.length / 4;
    const H = new THREE.InstancedMesh(hi, mat, n);
    const Lo = new THREE.InstancedMesh(lo, mat, n);
    for (let i = 0; i < n; i++) {
      const ever = a[i * 4 + 3] === 1;
      const sc = THREE.MathUtils.clamp(a[i * 4 + 2] / CROWN_R, 0.45, 2.3) * (0.9 + r() * 0.2);
      p.set(a[i * 4], terrain.heightAt(a[i * 4], a[i * 4 + 1]) - 0.1, a[i * 4 + 1]);
      q.setFromAxisAngle(up, r() * Math.PI * 2);
      // evergreens: narrower and taller (hollies, magnolias, conifers)
      if (ever) s.set(sc * 0.7, sc * (1.25 + r() * 0.3), sc * 0.7);
      else s.set(sc, sc * (0.85 + r() * 0.35), sc);
      m.compose(p, q, s);
      H.setMatrixAt(i, m);
      Lo.setMatrixAt(i, m);
      c.set(GREENS[Math.floor(r() * GREENS.length)]).multiplyScalar(0.92 + r() * 0.16);
      if (ever) c.multiply(EVERGREEN);
      H.setColorAt(i, c);
      Lo.setColorAt(i, c);
    }
    for (const im of [H, Lo]) {
      im.computeBoundingSphere();
      im.matrixAutoUpdate = false;
      im.receiveShadow = true;
      scene.add(im);
    }
    H.castShadow = true;
    H.customDepthMaterial = depthMat;
    const [gx, gz] = key.split(',').map(Number);
    chunks.push({ H, Lo, x: (gx + 0.5) * TCHUNK, z: (gz + 0.5) * TCHUNK });
  }

  return {
    calls: chunks.length,
    update(camera) {
      const cx = camera.position.x, cz = camera.position.z;
      for (const ch of chunks) {
        const near = Math.hypot(ch.x - cx, ch.z - cz) < LOD_DIST + TCHUNK * 0.7;
        ch.H.visible = near;
        ch.Lo.visible = !near;
      }
    },
  };
}
