// Turns the baked OSM world (public/data/uva-world.json) into GPU-friendly meshes.
//
// Performance notes:
// - All static geometry is merged into spatial chunks (CHUNK m squares), grouped
//   by material, so the whole campus is a few dozen draw calls and the chunks
//   still frustum-cull.
// - Buildings use vertex colours so every building shares ONE material.
// - Trees are two InstancedMeshes per chunk (trunk + crown).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const CHUNK = 256;

export const PALETTE = {
  ground: 0x8fae5e,
  grass: 0x7ea34f,
  pitch: 0x6b9a45,
  wood: 0x5f8a43,
  water: 0x5b8fb8,
  parking: 0x8a8a86,
  road: 0x5d6066,
  roadEdge: 0xc9c2b2,
  path: 0xb98a6a, // UVA brick walks
  bricks: [0xa4523d, 0x9a4936, 0xae5d45, 0x93463a, 0xb4644b, 0xa9583f],
  stone: [0xd8d0c0, 0xcfc6b4, 0xe2dccf],
  trim: 0xf1ece2,
  roof: [0x6e7377, 0x7c8084, 0x64696d],
  rotundaDome: 0xf4f1ea,
  trunk: 0x6b4a32,
  crowns: [0x4f7f3a, 0x5b8c3f, 0x46733a, 0x6a9646, 0x3f6b35],
};

// OSM heights are often missing; fix the ones players will notice (metres to eaves).
const HEIGHT_OVERRIDES = { 'The Rotunda': 15 };

// ---------- small deterministic RNG so the world looks the same every load ----------
function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (arr, r) => arr[Math.floor(r * arr.length) % arr.length];

// ---------- geometry helpers ----------
export function ringBBox(p) {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < p.length; i += 2) {
    const x = p[i], z = p[i + 1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { minX, minZ, maxX, maxZ };
}

export function pointInRing(x, z, p) {
  let inside = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const xi = p[i], zi = p[i + 1], xj = p[j], zj = p[j + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function ringArea(p) {
  let a = 0;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) a += p[j] * p[i + 1] - p[i] * p[j + 1];
  return Math.abs(a) / 2;
}

function shapeFromRing(p) {
  const pts = [];
  // Shape lives in XY; we rotate -90° about X afterwards, so shape.y = -world.z.
  for (let i = 0; i < p.length; i += 2) pts.push(new THREE.Vector2(p[i], -p[i + 1]));
  return new THREE.Shape(pts);
}

function paint(geo, fn) {
  if (geo.index) geo = geo.toNonIndexed(); // merge requires all-or-none indexed
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    fn(c, pos.getY(i), nor.getY(i));
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.deleteAttribute('uv');
  return geo;
}

function flatColored(geo, hex) {
  const c = new THREE.Color(hex);
  return paint(geo, (out) => out.copy(c));
}

// Extruded footprint seated on the terrain: walls start just below the lowest
// ground point under the footprint, so hillside buildings never float.
function buildingGeometry(b, rand, terrain) {
  const isRotunda = b.n === 'The Rotunda';
  const stoneish = rand() < 0.18 && !isRotunda;
  const wall = new THREE.Color(isRotunda ? 0xb0573f : pick(stoneish ? PALETTE.stone : PALETTE.bricks, rand()));
  const roof = new THREE.Color(pick(PALETTE.roof, rand()));

  let gMin = Infinity, gMax = -Infinity;
  for (let i = 0; i < b.p.length; i += 2) {
    const g = terrain.heightAt(b.p[i], b.p[i + 1]);
    if (g < gMin) gMin = g;
    if (g > gMax) gMax = g;
  }
  const h = Math.max(HEIGHT_OVERRIDES[b.n] ?? b.h, 2.5);
  const base = b.m ? gMin + b.m : gMin - 1; // sink 1 m so slopes never show a gap
  const top = gMax + h;
  const depth = Math.max(top - base, 1);

  let geo = new THREE.ExtrudeGeometry(shapeFromRing(b.p), { depth, bevelEnabled: false, curveSegments: 1 });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, base, 0);
  // Walls only have verts at top/bottom, so colour by face normal (no gradients).
  geo = paint(geo, (out, _y, ny) => out.copy(ny > 0.5 ? roof : wall));
  const parts = [geo];
  // White cornice band under the roof: a thin, slightly oversized slab (classic UVA trim).
  if (h > 5) {
    const band = new THREE.ExtrudeGeometry(shapeFromRing(b.p), { depth: 0.7, bevelEnabled: false, curveSegments: 1 });
    band.rotateX(-Math.PI / 2);
    band.scale(1.02, 1, 1.02); // scaled about origin, so re-centre on the footprint
    const bb = ringBBox(b.p);
    const cx = (bb.minX + bb.maxX) / 2, cz = (bb.minZ + bb.maxZ) / 2;
    band.translate(-cx * 0.02, top - 0.7, -cz * 0.02);
    parts.push(flatColored(band, PALETTE.trim));
  }
  if (isRotunda) {
    const bb = ringBBox(b.p);
    const r = Math.min(bb.maxX - bb.minX, bb.maxZ - bb.minZ) * 0.36;
    const dome = new THREE.SphereGeometry(r, 24, 10, 0, Math.PI * 2, 0, Math.PI / 2);
    dome.translate((bb.minX + bb.maxX) / 2, top, (bb.minZ + bb.maxZ) / 2);
    parts.push(flatColored(dome, PALETTE.rotundaDome));
  }
  return { parts, top };
}

// ---------- chunk bucketing ----------
class Buckets {
  constructor() { this.map = new Map(); }
  add(key, x, z, geo) {
    const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
    const k = `${key}|${cx}|${cz}`;
    let arr = this.map.get(k);
    if (!arr) this.map.set(k, (arr = []));
    arr.push(geo);
  }
  values() { return this.map.values(); }
}

/**
 * Builds buildings + trees. Ground, roads, walks and lawns are painted into the
 * terrain texture instead (see groundmap.js / terrain.js).
 */
export function buildWorld(data, scene, terrain) {
  const rand = mulberry32(1819); // founded 1819
  const buckets = new Buckets();

  // ---- buildings ----
  const colliders = [];
  const landmarks = [];
  for (const b of data.buildings) {
    const box = ringBBox(b.p);
    const cx = (box.minX + box.maxX) / 2, cz = (box.minZ + box.maxZ) / 2;
    let built;
    try {
      built = buildingGeometry(b, rand, terrain);
    } catch {
      continue; // degenerate footprint
    }
    for (const g of built.parts) buckets.add('building', cx, cz, g);
    // collider height is ABSOLUTE (roof y), so it works on hills
    if (!b.m) colliders.push({ p: b.p, h: built.top, ...box });
    if (b.n) landmarks.push({ name: b.n, x: cx, z: cz, ring: b.p, kind: 'building' });
  }
  for (const a of data.areas) {
    if (!a.n) continue;
    const box = ringBBox(a.p);
    landmarks.push({ name: a.n, x: (box.minX + box.maxX) / 2, z: (box.minZ + box.maxZ) / 2, ring: a.p, kind: 'area' });
  }

  // ---- merge building chunks: one shared vertex-coloured material ----
  const buildingMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  let drawables = 0;
  for (const geos of buckets.values()) {
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (!merged) continue;
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, buildingMat);
    mesh.matrixAutoUpdate = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    drawables++;
  }

  // ---- trees: mapped trees + scattered trees in green areas ----
  const collidesBuilding = makeBuildingTest(colliders);
  const treePts = [];
  for (let i = 0; i < data.trees.length; i += 2) treePts.push(data.trees[i], data.trees[i + 1]);
  const nearRoad = makeRibbonTest([...data.roads, ...data.paths]);
  for (const a of data.areas) {
    if (a.k !== 'grass' && a.k !== 'wood') continue;
    const area = ringArea(a.p);
    const box = ringBBox(a.p);
    const density = a.k === 'wood' ? 1 / 90 : 1 / 650;
    const n = Math.min(400, Math.floor(area * density));
    for (let i = 0, tries = 0; i < n && tries < n * 6; tries++) {
      const x = box.minX + rand() * (box.maxX - box.minX);
      const z = box.minZ + rand() * (box.maxZ - box.minZ);
      if (!pointInRing(x, z, a.p) || collidesBuilding(x, z, 4) || nearRoad(x, z)) continue;
      treePts.push(x, z);
      i++;
    }
  }
  drawables += buildTrees(scene, treePts, rand, terrain);

  return { colliders, landmarks, drawables, treeCount: treePts.length / 2 };
}

function makeBuildingTest(colliders) {
  return (x, z, pad) => {
    for (const c of colliders) {
      if (x < c.minX - pad || x > c.maxX + pad || z < c.minZ - pad || z > c.maxZ + pad) continue;
      if (pointInRing(x, z, c.p)) return true;
    }
    return false;
  };
}

function makeRibbonTest(lines) {
  // coarse grid of sample points along every road/path
  const cell = 8;
  const grid = new Map();
  for (const r of lines) {
    const p = r.p;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const L = Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]);
      const steps = Math.max(1, Math.ceil(L / 3));
      for (let s = 0; s <= steps; s++) {
        const x = p[i] + ((p[i + 2] - p[i]) * s) / steps;
        const z = p[i + 1] + ((p[i + 3] - p[i + 1]) * s) / steps;
        const k = `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
        let a = grid.get(k);
        if (!a) grid.set(k, (a = []));
        a.push(x, z, r.w / 2 + 2.5);
      }
    }
  }
  return (x, z) => {
    const gx = Math.floor(x / cell), gz = Math.floor(z / cell);
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++) {
        const a = grid.get(`${gx + dx},${gz + dz}`);
        if (!a) continue;
        for (let i = 0; i < a.length; i += 3) if (Math.hypot(x - a[i], z - a[i + 1]) < a[i + 2]) return true;
      }
    return false;
  };
}

function buildTrees(scene, pts, rand, terrain) {
  // Low-poly tree: tapered trunk + two stacked flat-shaded icosahedron crowns merged into one geometry.
  const trunkGeo = new THREE.CylinderGeometry(0.18, 0.3, 3.2, 5);
  trunkGeo.translate(0, 1.6, 0);
  const c1 = new THREE.IcosahedronGeometry(2.4, 0);
  c1.translate(0, 4.6, 0);
  const c2 = new THREE.IcosahedronGeometry(1.7, 0);
  c2.translate(0.5, 6.0, 0.3);
  const crownGeo = mergeGeometries([c1, c2]);
  crownGeo.computeVertexNormals();
  const trunkMat = new THREE.MeshLambertMaterial({ color: PALETTE.trunk });
  const crownMat = new THREE.MeshLambertMaterial({ flatShading: true });

  // Bucket trees by chunk so each InstancedMesh frustum-culls.
  const byChunk = new Map();
  for (let i = 0; i < pts.length; i += 2) {
    const k = `${Math.floor(pts[i] / CHUNK)},${Math.floor(pts[i + 1] / CHUNK)}`;
    let a = byChunk.get(k);
    if (!a) byChunk.set(k, (a = []));
    a.push(pts[i], pts[i + 1]);
  }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const col = new THREE.Color();
  let calls = 0;
  for (const a of byChunk.values()) {
    const n = a.length / 2;
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, n);
    const crowns = new THREE.InstancedMesh(crownGeo, crownMat, n);
    for (let i = 0; i < n; i++) {
      const sc = 0.75 + rand() * 0.7;
      p.set(a[i * 2], terrain.heightAt(a[i * 2], a[i * 2 + 1]) - 0.15, a[i * 2 + 1]);
      q.setFromAxisAngle(up, rand() * Math.PI * 2);
      s.set(sc, sc * (0.9 + rand() * 0.3), sc);
      m.compose(p, q, s);
      trunks.setMatrixAt(i, m);
      crowns.setMatrixAt(i, m);
      crowns.setColorAt(i, col.setHex(pick(PALETTE.crowns, rand())));
    }
    for (const im of [trunks, crowns]) {
      im.castShadow = true;
      im.receiveShadow = im === crowns;
      im.computeBoundingSphere();
      im.matrixAutoUpdate = false;
      scene.add(im);
    }
    calls += 2;
  }
  return calls;
}
