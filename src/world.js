// Assembles the static world: buildings (buildings.js), trees (trees.js) and
// street furniture. Ground, roads, walks and lawns are painted into the terrain
// texture instead (groundmap.js), and grass blades come from grass.js.
//
// Performance: buildings are written straight into per-chunk buffers sharing ONE
// material (a few dozen draw calls for the whole campus, still frustum-culled);
// trees and props are instanced.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildBuildings, Mesher, pointInRing } from './buildings.js';
import { buildingMaterial, shared } from './materials.js';
import { buildTrees } from './trees.js';

export { pointInRing };
export const CHUNK = 256;

export const PALETTE = {
  ground: 0x6b9142,
  grass: 0x68903f,
  pitch: 0x5e8b3b,
  wood: 0x557c36,
  water: 0x4f7f9f,
  parking: 0x77777a,
  road: 0x505358,
  roadEdge: 0xb3ada1,
  path: 0x9e5f48, // UVA red-brick walks
  footprint: 0x5c5049,
};

function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildWorld(data, scene, terrain) {
  const rand = mulberry32(1819); // founded 1819

  // ---- buildings ----
  const meshers = new Map();
  const bucket = (x, z) => {
    const k = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
    let m = meshers.get(k);
    if (!m) meshers.set(k, (m = new Mesher()));
    return m;
  };
  const { colliders, landmarks } = buildBuildings(data, terrain, bucket);
  const mat = buildingMaterial();
  let drawables = 0, tris = 0;
  for (const m of meshers.values()) {
    if (!m.count) continue;
    const mesh = new THREE.Mesh(m.toGeometry(), mat);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    scene.add(mesh);
    drawables++;
    tris += m.count / 3;
  }
  for (const a of data.areas) {
    if (!a.n) continue;
    let x = 0, z = 0;
    for (let i = 0; i < a.p.length; i += 2) { x += a.p[i]; z += a.p[i + 1]; }
    landmarks.push({ name: a.n, x: x / (a.p.length / 2), z: z / (a.p.length / 2), ring: a.p, kind: 'area' });
  }

  // ---- trees: crowns found in aerial imagery, plus OSM-mapped trees not already covered ----
  const inBuilding = footprintTest(colliders);
  const treePts = [];
  const canopy = data.canopy || [];
  const cgrid = new Map();
  for (let i = 0; i < canopy.length; i += 3) {
    if (inBuilding(canopy[i], canopy[i + 1], 1.5)) continue;
    treePts.push(canopy[i], canopy[i + 1], canopy[i + 2]);
    const k = `${Math.floor(canopy[i] / 8)},${Math.floor(canopy[i + 1] / 8)}`;
    cgrid.set(k, true);
  }
  for (let i = 0; i < data.trees.length; i += 2) {
    const x = data.trees[i], z = data.trees[i + 1];
    if (cgrid.has(`${Math.floor(x / 8)},${Math.floor(z / 8)}`) || inBuilding(x, z, 1.5)) continue;
    treePts.push(x, z, 3 + rand() * 2);
  }
  const trees = buildTrees(scene, treePts, terrain);
  drawables += trees.calls;

  // ---- street lamps + benches along walks ----
  const props = buildProps(scene, data, terrain, inBuilding, rand);
  drawables += props.calls;

  return { colliders, landmarks, drawables, treeCount: treePts.length / 3, trees, buildingTris: tris };
}

function footprintTest(colliders) {
  const G = 32, grid = new Map();
  for (const c of colliders) {
    for (let gx = Math.floor(c.minX / G); gx <= Math.floor(c.maxX / G); gx++)
      for (let gz = Math.floor(c.minZ / G); gz <= Math.floor(c.maxZ / G); gz++) {
        const k = gx * 92837111 ^ gz * 689287499;
        let a = grid.get(k);
        if (!a) grid.set(k, (a = []));
        a.push(c);
      }
  }
  return (x, z, pad) => {
    for (const c of grid.get(Math.floor(x / G) * 92837111 ^ Math.floor(z / G) * 689287499) || []) {
      if (x < c.minX - pad || x > c.maxX + pad || z < c.minZ - pad || z > c.maxZ + pad) continue;
      if (pointInRing(x, z, c.p)) return true;
      if (pad > 0 && (pointInRing(x + pad, z, c.p) || pointInRing(x - pad, z, c.p) || pointInRing(x, z + pad, c.p) || pointInRing(x, z - pad, c.p))) return true;
    }
    return false;
  };
}

// Black cast-iron lamp posts every ~24 m along walks (alternating sides), and a
// bench now and then. Lanterns glow at night.
function buildProps(scene, data, terrain, inBuilding, rand) {
  const lamps = [], benches = [];
  const taken = new Set();
  const free = (x, z, cell) => {
    const k = `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
    if (taken.has(k)) return false;
    taken.add(k);
    return true;
  };
  for (const r of data.paths) {
    const p = r.p;
    let acc = 10 + rand() * 10, side = 1;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const ax = p[i], az = p[i + 1], bx = p[i + 2], bz = p[i + 3];
      const L = Math.hypot(bx - ax, bz - az);
      if (L < 0.01) continue;
      const ux = (bx - ax) / L, uz = (bz - az) / L;
      for (let t = acc; t < L; t += 24) {
        side = -side;
        const off = r.w / 2 + 0.7;
        const x = ax + ux * t - uz * off * side, z = az + uz * t + ux * off * side;
        if (!inBuilding(x, z, 1) && free(x, z, 14)) lamps.push(x, z);
        if (rand() < 0.22) {
          const bxp = ax + ux * (t + 8) + uz * off * side, bzp = az + uz * (t + 8) - ux * off * side;
          // bench faces the walk
          if (!inBuilding(bxp, bzp, 1.2) && free(bxp + 1000, bzp, 10)) benches.push(bxp, bzp, Math.atan2(-uz * side, ux * side));
        }
      }
      acc = ((acc - L) % 24 + 24) % 24;
    }
  }

  const iron = new THREE.MeshStandardMaterial({ color: 0x1c1e20, roughness: 0.55, metalness: 0.6 });
  const glass = new THREE.MeshStandardMaterial({ color: 0xfff1d0, roughness: 0.3, emissive: 0xffc070, emissiveIntensity: 0 });
  shared.lampMaterial = glass;
  const post = mergeGeometries([
    new THREE.CylinderGeometry(0.16, 0.2, 0.5, 8).translate(0, 0.25, 0),
    new THREE.CylinderGeometry(0.05, 0.07, 3.3, 8).translate(0, 2.1, 0),
    new THREE.CylinderGeometry(0.17, 0.08, 0.14, 8).translate(0, 3.78, 0),
    new THREE.ConeGeometry(0.26, 0.32, 8).translate(0, 4.48, 0),
  ]);
  const lantern = new THREE.CylinderGeometry(0.2, 0.14, 0.48, 8).translate(0, 4.08, 0);
  const wood = new THREE.MeshStandardMaterial({ color: 0x3b4a3c, roughness: 0.7 });
  const bench = mergeGeometries([
    new THREE.BoxGeometry(1.7, 0.06, 0.42).translate(0, 0.45, 0),
    new THREE.BoxGeometry(1.7, 0.36, 0.05).translate(0, 0.7, 0.2),
    new THREE.BoxGeometry(0.06, 0.45, 0.42).translate(-0.75, 0.22, 0),
    new THREE.BoxGeometry(0.06, 0.45, 0.42).translate(0.75, 0.22, 0),
  ]);

  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), pv = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  const up = new THREE.Vector3(0, 1, 0);
  const inst = (geo, material, pts, stride) => {
    const n = pts.length / stride;
    const im = new THREE.InstancedMesh(geo, material, n);
    for (let i = 0; i < n; i++) {
      const x = pts[i * stride], z = pts[i * stride + 1];
      pv.set(x, terrain.heightAt(x, z) - 0.05, z);
      q.setFromAxisAngle(up, stride === 3 ? pts[i * stride + 2] : 0);
      im.setMatrixAt(i, m.compose(pv, q, one));
    }
    im.castShadow = true;
    im.receiveShadow = true;
    im.computeBoundingSphere();
    scene.add(im);
    return im;
  };
  inst(post, iron, lamps, 2);
  inst(lantern, glass, lamps, 2);
  inst(bench, wood, benches, 3);
  return { calls: 3, lamps: lamps.length / 2, benches: benches.length / 3 };
}
