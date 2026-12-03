// Assembles the static world: buildings (buildings.js), trees (trees.js) and
// street furniture. Ground, roads, walks and lawns are painted into the terrain
// texture instead (groundmap.js), and grass blades come from grass.js.
//
// Performance: buildings are written straight into per-chunk buffers sharing ONE
// material (a few dozen draw calls for the whole campus, still frustum-culled);
// trees and props are instanced.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildBuildings, Mesher, pointInRing, centroidOf, ringArea } from './buildings.js';
import { buildRotunda, fountainBasin, groundWalls, templeFront, pathStairs, jeffersonStatue, JEFFERSON, LAWN_AXIS, LAWN_SIDE, ROTUNDA, COVERED } from './landmarks.js';
import { buildingMaterial, shared } from './materials.js';
import { buildTrees, buildShrubs } from './trees.js';
import { levelLawn, squareLawnFront } from './lawn.js';
import { findCourts, paveCourts, snapToBed, courtBenches, courtShrubs } from './courts.js';
import { createWater } from './water.js';
import { buildFromInventory } from './procedural/factory.js';
import { buildOldCabell, OLD_CABELL } from './oldcabell.js';
import { STYLE } from './style/palette.js';

export { pointInRing };
export const CHUNK = 256;

const hexN = (h) => parseInt(h.slice(1), 16);
export const PALETTE = {
  ground: hexN(STYLE.ground),
  grass: hexN(STYLE.grass),
  pitch: hexN(STYLE.pitch),
  wood: hexN(STYLE.wood),
  water: hexN(STYLE.water),
  parking: hexN(STYLE.parking),
  road: hexN(STYLE.road),
  roadEdge: hexN(STYLE.roadEdge),
  path: hexN(STYLE.path), // UVA red-brick walks
  footprint: hexN(STYLE.footprint),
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

// OSM parts of the Rotunda complex, which landmarks.js builds by hand (the ground map
// leaves their footprints out too, so map and world agree)
export function rotundaParts(data) {
  const outlines = data.outlines || [];
  const rotOutline = outlines.find((o) => o.n === 'The Rotunda');
  const terrace = outlines.find((o) => o.n === 'Rotunda');
  return (b) => {
    const [x, z] = centroidOf(b.p);
    return (rotOutline && pointInRing(x, z, rotOutline.p)) || (terrace && pointInRing(x, z, terrace.p));
  };
}

// Tags colliders added since `from` with a map kind: b building, w wall, s stairs.
const tag = (colliders, from, k) => { for (let i = from; i < colliders.length; i++) colliders[i].k ??= k; };

/** Point-in-area test for a pipeline area (boundary = [[outer, holes...], ...]). */
export function areaTest(area) {
  if (!area) return () => false;
  return (x, z) => area.boundary.some((rings) => rings.reduce((a, r) => (pointInRing(x, z, r) ? !a : a), false));
}

export function buildWorld(data, scene, terrain, area = null, groundMap = null) {
  const rand = mulberry32(1819); // founded 1819
  const lawnLevels = levelLawn(terrain);

  // ---- buildings ----
  const meshers = new Map();
  const bucket = (x, z) => {
    const k = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
    let m = meshers.get(k);
    if (!m) meshers.set(k, (m = new Mesher()));
    return m;
  };
  // The Rotunda complex is hand-built (landmarks.js): drop its OSM parts.
  const inRotunda = rotundaParts(data);
  const terrace = (data.outlines || []).find((o) => o.n === 'Rotunda');
  // Inside a pipeline area, buildings come from the validated inventory (factory.js);
  // OpenStreetMap only fills in the rest of Grounds.
  const inArea = areaTest(area);
  const osmKeep = (b) => !inRotunda(b) && !inArea(...centroidOf(b.p));
  const { colliders, landmarks } = buildBuildings({ ...data, buildings: data.buildings.filter(osmKeep), outlines: (data.outlines || []).filter((o) => !inArea(...centroidOf(o.p)) || /Rotunda/.test(o.n || '')) }, terrain, bucket);
  let factory = null;
  if (area) {
    factory = buildFromInventory(area, terrain, bucket, colliders);
    const oldCabell = area.buildings.find((b) => b.name === OLD_CABELL.name);
    if (oldCabell) buildOldCabell(oldCabell, area, terrain, bucket, colliders);
    const bad = factory.checks.filter((c) => c.outside > 0.2); // 0.2 m: tolerance for column capitals and mouldings
    console.info(`[uvasim] ${area.area}: ${factory.built} buildings from the inventory, ${factory.skipped.length} skipped, ${bad.length} with geometry outside the footprint`);
    if (bad.length) console.info('[uvasim] footprint spill: ' + bad.map((c) => `${c.name} ${c.outside} m (${c.verts} verts, worst at +${c.at?.[0]} m above base, ${c.at?.[1]} m below eave)`).join('; '));
    for (const r of area.buildings) if (r.name) landmarks.push({ name: r.name, x: r.footprint.centroid[0], z: r.footprint.centroid[1], ring: r.footprint.rings[0], kind: 'building' });
  }
  // terrace wings: the UVA basemap's roof outlines inside the OSM terrace (two C-shaped
  // wings around the east and west garden courts); the OSM outline is the fallback
  const wings = terrace ? (data.ground?.roofs || []).map((f) => f[0])
    .filter((r) => Math.abs(ringArea(r)) > 300 && pointInRing(...centroidOf(r), terrace.p)) : [];
  buildRotunda(bucket, terrain, colliders, wings.length ? wings : terrace?.p, { outline: terrace?.p, groundMap });
  const courts = findCourts(data, terrace);
  paveCourts(groundMap, courts);
  squareLawnFront(groundMap);
  courtBenches(bucket, terrain, colliders, courts);
  const waters = [];
  if (terrace) for (const f of data.ground?.structures || []) {
    const r = f[0];
    if (Math.abs(ringArea(r)) < 60 && pointInRing(...centroidOf(r), terrace.p)) waters.push(createWater(scene, fountainBasin(bucket(...centroidOf(r)), terrain, colliders, r)));
  }
  addPorticos(data, terrain, bucket, colliders, inArea);
  jeffersonStatue(bucket, terrain, colliders, -LAWN_AXIS[0], -LAWN_AXIS[1]); // faces University Avenue
  tag(colliders, 0, 'b');
  const inBuilding = footprintTest(colliders);
  // Stairs: every flight drawn on UVA's basemap (exact position, width, step count, tread),
  const flights = data.ground?.flights || [];
  const near = (list, x, z, r) => list.some((f) => Math.abs(f.x - x) < r && Math.abs(f.z - z) < r && Math.hypot(f.x - x, f.z - z) < r);
  const stairList = [
    ...flights.map((f) => ({ ...f, m: 'c' })),
    ...(data.stairs || []).filter((s) => !near(flights, s.x, s.z, 4)),
  ];
  let from = colliders.length;
  const wallCount = groundWalls(bucket, terrain, colliders, data.ground?.walls || [],
    (x, z) => inBuilding(x, z, 0.2) || (terrace && pointInRing(x, z, terrace.p)));
  console.info(`[uvasim] ${wallCount} walls from the UVA basemap`);
  tag(colliders, from, 'w');
  from = colliders.length;
  const stairCount = pathStairs(bucket, terrain, colliders, stairList, (x, z) => inBuilding(x, z, 0.3) || COVERED.some((r) => pointInRing(x, z, r)));
  console.info(`[uvasim] ${stairCount} stair flights (${flights.length} from the UVA basemap)`);
  tag(colliders, from, 's');
  const mat = buildingMaterial();
  let drawables = 0, tris = 0;
  const buildingMeshes = [];
  for (const m of meshers.values()) {
    if (!m.count) continue;
    const mesh = new THREE.Mesh(m.toGeometry(), mat);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.layers.enable(1);
    buildingMeshes.push(mesh);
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

  // ---- trees: UVA's grounds tree inventory first, then crowns found in aerial
  // imagery (woods and private land), then OSM-mapped trees not already covered ----
  const treePts = [];
  const inv = data.uvaTrees || [];
  for (let i = 0; i < inv.length; i += 4) {
    if (inBuilding(inv[i], inv[i + 1], 0.5)) continue;
    treePts.push(inv[i], inv[i + 1], inv[i + 2], inv[i + 3]);
  }
  const canopy = data.canopy || [];
  const cgrid = new Map();
  for (let i = 0; i < canopy.length; i += 3) {
    if (inBuilding(canopy[i], canopy[i + 1], 1.5)) continue;
    // aerial crown detections are a few metres loose: keep the statue's island clear
    if (Math.hypot(canopy[i] - JEFFERSON.x, canopy[i + 1] - JEFFERSON.z) < 6) continue;
    treePts.push(canopy[i], canopy[i + 1], canopy[i + 2], 0);
    const k = `${Math.floor(canopy[i] / 8)},${Math.floor(canopy[i + 1] / 8)}`;
    cgrid.set(k, true);
  }
  const bedTaken = new Set();
  for (let i = 0; i < data.trees.length; i += 2) {
    const x = data.trees[i], z = data.trees[i + 1];
    if (cgrid.has(`${Math.floor(x / 8)},${Math.floor(z / 8)}`) || inBuilding(x, z, 1.5)) continue;
    // Rotunda garden courts: since 2016, small pruned ornamentals only (HSR 2022: hawthorns
    // at the west court's corners, multi-stem serviceberries in the east), not shade trees
    const court = terrace && pointInRing(x, z, terrace.p);
    const bed = court ? snapToBed(courts, x, z, bedTaken) : null;
    treePts.push(bed ? bed[0] : x, bed ? bed[1] : z, court ? 1.7 + rand() * 0.3 : 3 + rand() * 2, 0);
  }
  const trees = buildTrees(scene, treePts, terrain);
  const shrubs = buildShrubs(scene, courtShrubs(courts), terrain);
  if (shrubs) drawables++;
  drawables += trees.calls;

  // ---- street lamps + benches along walks ----
  const props = buildProps(scene, data, terrain, inBuilding, rand);
  drawables += props.calls;

  return { colliders, landmarks, drawables, treeCount: treePts.length / 4, treePts, trees, buildingTris: tris, factory, buildingMeshes, waters, shrubs, lawnLevels };
}

// Temple-front porticos the OSM footprints don't carry: the ten Lawn pavilions face
// the Lawn; Old Cabell, Cocke and Rouss halls at the south end face the Rotunda.
const PAVILION = /^Pavill?ion (I|II|III|IV|V|VI|VII|VIII|IX|X)$/;
const SOUTH_LAWN = { 'Old Cabell Hall': { cols: 6, widthFrac: 0.42 }, 'Cocke Hall': { cols: 4 }, 'Rouss Hall': { cols: 4 } };
function addPorticos(data, terrain, bucket, colliders, skip = () => false) {
  const groundMax = (p) => {
    let g = -Infinity;
    for (let i = 0; i < p.length; i += 2) g = Math.max(g, terrain.heightAt(p[i], p[i + 1]));
    return g;
  };
  const area = (p) => {
    let a = 0;
    for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) a += p[j] * p[i + 1] - p[i] * p[j + 1];
    return Math.abs(a / 2);
  };
  const items = [];
  for (const b of data.buildings) if (b.n && !b.part) items.push({ n: b.n, p: b.p, h: b.h });
  for (const o of data.outlines || []) {
    if (!o.n) continue;
    // eave of the biggest part inside the outline
    let best = null;
    for (const b of data.buildings) {
      if (!b.part || b.m) continue;
      const [x, z] = centroidOf(b.p);
      if (!pointInRing(x, z, o.p)) continue;
      const a = area(b.p);
      if (!best || a > best.a) best = { a, h: b.h };
    }
    items.push({ n: o.n, p: o.p, h: best ? best.h : o.h });
  }
  let n = 0;
  for (const it of items) {
    const south = SOUTH_LAWN[it.n];
    if (!south && !PAVILION.test(it.n)) continue;
    const [x, z] = centroidOf(it.p);
    if (skip(x, z)) continue; // the factory builds these from the inventory
    const side = (x - ROTUNDA.x) * LAWN_SIDE[0] + (z - ROTUNDA.z) * LAWN_SIDE[1];
    const face = south ? [-LAWN_AXIS[0], -LAWN_AXIS[1]] : [-Math.sign(side) * LAWN_SIDE[0], -Math.sign(side) * LAWN_SIDE[1]];
    const E = groundMax(it.p) + it.h;
    if (templeFront(bucket, terrain, colliders, it.p, E, face, { name: it.n, ...(south || { cols: 4, twoStorey: true }) })) n++;
    else console.warn('[uvasim] portico skipped:', it.n);
  }
  console.log(`[uvasim] ${n} porticos`);
  return n;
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
  for (const r of [...data.paths, ...(data.uvaPaths || [])]) {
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
        if (!data.benches && rand() < 0.22) {
          const bxp = ax + ux * (t + 8) + uz * off * side, bzp = az + uz * (t + 8) - ux * off * side;
          // bench faces the walk
          if (!inBuilding(bxp, bzp, 1.2) && free(bxp + 1000, bzp, 10)) benches.push(bxp, bzp, Math.atan2(-uz * side, ux * side));
        }
      }
      acc = ((acc - L) % 24 + 24) % 24;
    }
  }

  // real bench locations from UVA's outdoor furniture inventory, turned to face the nearest walk
  if (data.benches) {
    const G = 30, segs = new Map();
    for (const r of [...data.paths, ...(data.uvaPaths || []), ...data.roads]) {
      const p = r.p;
      for (let i = 0; i + 3 < p.length; i += 2) {
        const k = `${Math.floor(p[i] / G)},${Math.floor(p[i + 1] / G)}`;
        if (!segs.has(k)) segs.set(k, []);
        segs.get(k).push(p[i], p[i + 1], p[i + 2], p[i + 3]);
      }
    }
    for (let i = 0; i < data.benches.length; i += 2) {
      const x = data.benches[i], z = data.benches[i + 1];
      let best = Infinity, fx = 0, fz = 1;
      const gx = Math.floor(x / G), gz = Math.floor(z / G);
      for (let a = gx - 1; a <= gx + 1; a++)
        for (let b = gz - 1; b <= gz + 1; b++) {
          const s = segs.get(`${a},${b}`) || [];
          for (let j = 0; j < s.length; j += 4) {
            const ax = s[j], az = s[j + 1], dx = s[j + 2] - ax, dz = s[j + 3] - az;
            const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
            const px = ax + dx * t - x, pz = az + dz * t - z, d = px * px + pz * pz;
            if (d < best) { best = d; fx = px; fz = pz; }
          }
        }
      benches.push(x, z, Math.atan2(-fx, -fz));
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
