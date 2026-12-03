// Building factory: turns inventory records (pipeline/build-inventory.mjs) into meshes.
//
// System A, geometric truth, comes from the record and is never changed here:
//   footprint rings (outer + holes), base = highest ground under the footprint,
//   eave / ridge heights, roof shape.
// System B, appearance, comes from the archetype: colours, facade kinds, cornices,
//   porticos (placed INSIDE the footprint's front band, since GIS footprints trace the
//   roof line), roof material from the UVA basemap roof layers.
//
// After each building the factory checks its own output: every vertex below the eave
// must lie inside the footprint (cornice/eave overhang tolerance above it), and the base
// ring must equal the source ring. Failures go to the validation list, not silently fixed.
import * as THREE from 'three';
import { Mesher, KIND, walls as wallRing, cap as capRing, strip, box, ringArea, centroidOf, pointInRing, obb, pitchedRoof, offsetRing, WHITE } from '../buildings.js';
import { templeFront, LAWN_AXIS, LAWN_SIDE, ROTUNDA } from '../landmarks.js';
import { STYLE } from '../style/palette.js';

const C = (hex) => new THREE.Color(hex);
const ARCHETYPES = {
  'jeffersonian-pavilion': { wall: STYLE.brick, kind: KIND.BRICK_WIN, cornice: true, portico: { cols: 4, twoStorey: true } },
  'jeffersonian-hotel': { wall: STYLE.brick, kind: KIND.BRICK_WIN, cornice: true },
  'jeffersonian-range': { wall: STYLE.brickWarm, kind: KIND.BRICK_WIN, cornice: true },
  'classical-brick': { wall: STYLE.brick, kind: KIND.BRICK_WIN, cornice: true },
  'georgian-revival': { wall: STYLE.brickDeep, kind: KIND.BRICK_WIN, cornice: true },
  'modern-academic': { wall: STYLE.stone, kind: KIND.WALL_WIN, cornice: false },
  'serpentine-wall': { wall: STYLE.brick, kind: KIND.BRICK, cornice: false },
};
// South Lawn halls by McKim, Mead & White face the Rotunda with temple fronts
const SOUTH_PORTICO = { 'Old Cabell Hall': { cols: 6, widthFrac: 0.42 }, 'Cocke Hall': { cols: 4, widthFrac: 0.6 }, 'Rouss Hall': { cols: 4, widthFrac: 0.6 } };
// Lawn fronts of the ten pavilions, from the HABS records (uva-source-data/academical-village/
// documents/habs/<id>/: data-page text where it gives figures, else the measured elevations).
// Appearance only: position and outline stay the FM footprint. ft -> m: x 0.3048.
//   temple    full-height portico with a gallery (I II III IV X; V has no HABS record here)
//   colonnade no portico: the one-storey Tuscan colonnade passes in front (VI VIII IX)
//   arcade    brick arcade at ground level, columns and pediment above it (VII)
const COLONNADE_D = 3.4; // depth of the mapped Lawn colonnade roofs (OSM building=roof, median)
const PAVILION_FRONT = {
  I: { order: 'doric' }, // LoC va1554 sheet 4, east elevation: four Doric columns, full height
  II: { order: 'ionic', depth: 2.95 }, // LoC va1201 data pages: four Ionic columns; balcony 9'8" deep
  III: { order: 'corinthian', depth: 3.12, colH: 6.76, peak: 9.98 }, // LoC va1382 data pages: portico 10'-3", columns 22'-2", ground to peak 32'-9"
  IV: { order: 'doric' }, // LoC va1303 sheet 5, west elevation: four Doric columns, full height
  VI: { type: 'colonnade', depth: COLONNADE_D, pediment: true }, // LoC va1601 sheet 6: colonnade in front, flush pediment with lunette
  VII: { type: 'arcade', depth: COLONNADE_D, arches: 5, order: 'doric' }, // LoC va1081 sheet 5: five-arch arcade, columns + pediment above
  VIII: { type: 'colonnade', depth: COLONNADE_D, antis: 1.9 }, // LoC va1467 sheet 5: hipped roof, two Corinthian columns in antis upstairs
  IX: { type: 'colonnade', depth: COLONNADE_D, exedra: 2.0 }, // LoC va1080 data pages: "exedra, with two Ionic columns set in antis"
  X: { order: 'doric', colH: 7.09 }, // LoC va1085 data pages: four columns 23'-3" high, two-storey projecting portico
};
const pavilionNo = (name) => /Pavilion\s+([IVX]+)\b/.exec(name)?.[1];

// Dormitory rows and hotels. The FM outline of a row traces its roof, colonnade/arcade
// included (rows are 8.2-8.8 m deep: a 13'-9" room [HABS VA-193-B] + walls + a ~9' walk).
//   Lawn rooms   the one-storey Tuscan colonnade along the Lawn, a railed walkway on top
//                (the same colonnade as in front of Pavilions VI, VIII, IX)
//   Range rooms  brick arcade on the side away from the Lawn, under a roof sloping down from
//                the rooms' wall head. HABS VA-193-M (Hotel E, LoC va1468) data p.6: arcade
//                9'-3" deep along the range rooms, 13'-2" at the hotel; hemispherical arches
//                8'-7" x 5'-6". HABS VA-193-N (Hotel A, va1520) sheet 4, at its scale bar:
//                range bays 7'-6" on centre (2'-0" piers), arcade eave 12'-6" above grade;
//                the hotel's own arcade bays 8'-7", arches 6'-9" wide, 10' to the crown.
// HALS VA-63 (LoC va2269) quoting an 1820s account: "a portico, about 10 feet wide" before the
// dormitories; the row outlines themselves leave 3.1 m at their shallowest corners.
const LAWN_ROOMS = { type: 'colonnade', depth: 3.05, widthFrac: 1, minWidth: 6, alignToEdge: true };
const RANGE_ARCADE = { type: 'arcade', depth: 2.82, pier: 0.61, bay: 2.29, crown: 2.62, eaveFront: 3.81, widthFrac: 1, minWidth: 6, alignToEdge: true };
const HOTEL_ARCADE = { ...RANGE_ARCADE, pier: 0.56, bay: 2.62, crown: 3.05, eaveFront: 3.89 };
// Only the hotels with a HABS record (B, D, F have none here: plain until documented)
const HOTEL_FRONT = {
  A: { chimneys: [[0, 0, 2.0, 1.0, 1.67]] }, // va1520 sheets 4, 6: one central stack, 6'-8" wide, 5'-6" above the ridge
  C: {}, // va1301 sheets 3-4: arcade along the west front, pedimented gables
  E: { depth: 4.01, chimneys: [[0, -0.25, 1.07, 1.07, 1.22], [0, 0.25, 1.07, 1.07, 1.22]] }, // va1468 data p.6: two stacks 3'-6" square, ~4' above the roof
};
const hotelOf = (name) => /^Hotel ([A-F])(\/|$)/.exec(name)?.[1];

const ROOF_COL = { slate: STYLE.slate, metal: STYLE.metalRoof, green: STYLE.greenRoof, glass: STYLE.glass };

const signed = (p) => ringArea(p);
/** Clip ring p to the half-plane dot((x,z), n) <= d (Sutherland-Hodgman). */
export function clipHalf(p, nx, nz, d) {
  const out = [], n = p.length / 2;
  const f = (i) => p[i * 2] * nx + p[i * 2 + 1] * nz - d;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, fi = f(i), fj = f(j);
    if (fi <= 0) out.push(p[i * 2], p[i * 2 + 1]);
    if ((fi <= 0) !== (fj <= 0)) {
      const t = fi / (fi - fj);
      out.push(p[i * 2] + (p[j * 2] - p[i * 2]) * t, p[i * 2 + 1] + (p[j * 2 + 1] - p[i * 2 + 1]) * t);
    }
  }
  return out.length >= 6 ? out : null;
}
const inPoly = (x, z, rings) => rings.reduce((a, r) => (pointInRing(x, z, r) ? !a : a), false);
function distToRings(x, z, rings) {
  let best = Infinity;
  for (const p of rings) for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const ax = p[j], az = p[j + 1], ex = p[i] - ax, ez = p[i + 1] - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1e-9)));
    best = Math.min(best, Math.hypot(ax + ex * t - x, az + ez * t - z));
  }
  return best;
}

/** Walls for a hole (courtyard): same as walls() but facing into the courtyard. */
function holeWalls(m, p, y0, y1, col, kind, ground, eave) {
  const before = m.nor.length;
  wallRing(m, p, y0, y1, col, kind, ground, eave);
  // walls() faces away from the ring's own interior; a hole's solid is outside it
  for (let i = before; i < m.nor.length; i += 3) { m.nor[i] = -m.nor[i]; m.nor[i + 2] = -m.nor[i + 2]; }
  for (let i = before / 3; i < m.pos.length / 3; i += 3) { // re-wind each triangle to match
    for (const arr of [m.pos, m.nor, m.col, m.fac, m.kind]) {
      const w = arr === m.fac ? 4 : arr === m.kind ? 1 : 3;
      for (let k = 0; k < w; k++) { const a = (i + 1) * w + k, b = (i + 2) * w + k; [arr[a], arr[b]] = [arr[b], arr[a]]; }
    }
  }
}
/** Roof / floor cap with holes. */
function capHoles(m, rings, y, col, kind, dir = 1) {
  const V = (p) => { const a = []; for (let i = 0; i < p.length; i += 2) a.push(new THREE.Vector2(p[i], p[i + 1])); return a; };
  const outer = V(rings[0]), holes = rings.slice(1).map(V);
  let tris;
  try { tris = THREE.ShapeUtils.triangulateShape(outer, holes); } catch { return; }
  const all = outer.concat(...holes);
  for (const [a, b, c] of tris) {
    const A = all[a], B = all[b], Cc = all[c];
    m.flatTri([A.x, y, A.y, A.x, A.y], [B.x, y, B.y, B.x, B.y], [Cc.x, y, Cc.y, Cc.x, Cc.y], col, kind, dir);
  }
}

/** Width across the narrow axis of the ring's oriented box. */
const narrow = (p) => { const o = obb(p); return o ? 2 * Math.min(o.hu, o.hv) : 0; };
const rectangularity = (p) => { const o = obb(p); return o ? Math.abs(signed(p)) / (4 * o.hu * o.hv) : 0; };

/**
 * Builds every inventory building except the Rotunda (hand-built landmark, validated
 * against its footprint instead).
 * @returns {{ built, skipped, checks, debug }}
 */
export function buildFromInventory(area, terrain, bucket, colliders) {
  const checks = [], debug = [];
  let built = 0;
  const skipped = [];
  for (const rec of area.buildings) {
    const rings = rec.footprint.rings;
    const outer = rings[0];
    let gMax = -Infinity;
    for (const p of rings) for (let i = 0; i < p.length; i += 2) gMax = Math.max(gMax, terrain.heightAt(p[i], p[i + 1]));
    debug.push({ id: rec.id, name: rec.name, rings, flags: rec.flags, conf: rec.height.confidence, archetype: rec.archetype });
    if (rec.archetype === 'landmark-rotunda') { skipped.push([rec.id, 'hand-built landmark (landmarks.js)']); continue; }
    if (rec.name === 'Old Cabell Hall') { skipped.push([rec.id, 'hand-built landmark (oldcabell.js)']); continue; }
    if (rec.height.eave == null) { skipped.push([rec.id, 'UNVERIFIED height: footprint shown in GIS debug only']); continue; }

    const base = ARCHETYPES[rec.archetype] || ARCHETYPES['modern-academic'];
    const arch = rec.osm?.['building:material'] === 'brick' && base.kind === KIND.WALL_WIN ? { ...base, wall: STYLE.brickDeep, kind: KIND.BRICK_WIN } : base;
    const [cx, cz] = centroidOf(outer);
    const m = bucket(cx, cz);
    const v0 = m.pos.length;
    const E = gMax + rec.height.eave;
    const wallC = C(arch.wall), white = C(WHITE), roofC = C(ROOF_COL[rec.roof.material] || (rec.roof.rise > 0 ? STYLE.slate : STYLE.flatRoof));

    // ---- portico (appearance) carved out of the footprint's front band ----
    let body = rings;
    const south = SOUTH_PORTICO[rec.name];
    const pav = arch.portico && /Pavilion\s+[IVX]+/.test(rec.name);
    const side = (cx - ROTUNDA.x) * LAWN_SIDE[0] + (cz - ROTUNDA.z) * LAWN_SIDE[1];
    const toLawn = [-Math.sign(side) * LAWN_SIDE[0], -Math.sign(side) * LAWN_SIDE[1]];
    const hotel = rec.archetype === 'jeffersonian-hotel' ? HOTEL_FRONT[hotelOf(rec.name)] : null;
    let front = null, face = toLawn;
    if (south) { front = south; face = [-LAWN_AXIS[0], -LAWN_AXIS[1]]; }
    else if (pav) front = { ...arch.portico, ...PAVILION_FRONT[pavilionNo(rec.name)] };
    else if (rec.archetype === 'jeffersonian-range' && /Lawn Dorm/i.test(rec.name)) front = LAWN_ROOMS;
    else if (rec.archetype === 'jeffersonian-range' && /Range Dorm/i.test(rec.name)) { front = { ...RANGE_ARCADE, shed: { yBack: E, col: roofC } }; face = [-toLawn[0], -toLawn[1]]; }
    else if (hotel) { front = { ...HOTEL_ARCADE, ...hotel, shed: { yBack: E, col: roofC } }; face = [-toLawn[0], -toLawn[1]]; }
    if (front && rings.length === 1) {
      const res = templeFront(bucket, terrain, colliders, outer, E, face, { name: rec.name, within: true, ...front });
      if (res) {
        face = res.face; // (may be squared to the facade edge)
        const cut = clipHalf(outer, face[0], face[1], res.back);
        // only the portico's width is open; keep the rest of the band as wall
        if (cut) {
          const tx = -face[1], tz = face[0];
          const band = clipHalf(outer, -face[0], -face[1], -res.back); // front band only
          const side0 = band && clipHalf(band, tx, tz, res.mid - res.half);
          const side1 = band && clipHalf(band, -tx, -tz, -(res.mid + res.half));
          body = [cut];
          for (const s of [side0, side1]) if (s && Math.abs(signed(s)) > 2) body.push(s); // flanking wall pieces
          body = body.map((r) => [r]); // separate solids
          rec._parts = body.length;
        }
      }
    }
    const solids = Array.isArray(body[0][0]) ? body : [body];

    for (const solid of solids) {
      const o = solid[0];
      const groundAt = (x, z) => terrain.heightAt(x, z) - 0.4; // walls run into the slope
      wallRing(m, o, groundAt, E, wallC, arch.kind, gMax, E);
      for (const h of solid.slice(1)) holeWalls(m, h, groundAt, E, wallC, arch.kind, gMax, E);
      // cornice: white band under the eave, flush with the wall (stylised detail, no overhang)
      if (arch.cornice && rec.height.eave > 3) {
        const s = Math.sign(signed(o)) || 1;
        const off = offsetRing(o, 0.18, s);
        wallRing(m, off, E - 0.5, E, white, KIND.TRIM, gMax, 0);
        strip(m, o, off, E - 0.5, white, KIND.TRIM, -1);
      }
      // roof follows the footprint
      const rise = rec.roof.rise || 0;
      const shape = rec.roof.shape;
      // a documented roof (HABS, see the inventory's roof.documented) is drawn as documented
      const rect = solid.length === 1 && rectangularity(o) > (rec.roof.documented ? 0.75 : 0.86);
      if (rise > 0.6 && rect && shape !== 'flat') {
        let ob = obb(o);
        // ridge: 'across' = perpendicular to the Lawn axis (Hotel C's east/west pediments)
        if (rec.roof.ridge === 'across' && Math.abs(ob.ux * LAWN_AXIS[0] + ob.uz * LAWN_AXIS[1]) > 0.7) ob = { ...ob, ux: -ob.uz, uz: ob.ux, hu: ob.hv, hv: ob.hu };
        capRing(m, o, E - 0.05, roofC, KIND.FLAT_ROOF, -1);
        const rh = Math.min(rise, ob.hv * 1.1);
        pitchedRoof(m, ob, E, rh, /gabled/.test(shape) ? 'gabled' : 'hipped', roofC, wallC, arch.kind, arch.cornice ? 0.3 : 0.15);
        // chimneys [u, v (fractions of the box), width, depth, height above the roof]
        if (solid === solids[0]) for (const [fu, fv, w, d, above] of hotel?.chimneys || []) {
          const su = fu * 2 * ob.hu, sv = fv * 2 * ob.hv;
          // roof surface over (su, sv): a hip rises with the distance to the nearest eave
          const toEave = /gabled/.test(shape) ? ob.hv - Math.abs(sv) : Math.min(ob.hv - Math.abs(sv), ob.hu - Math.abs(su));
          const yRoof = E + rh * Math.max(0, Math.min(1, toEave / ob.hv));
          const x = ob.cx + ob.ux * su - ob.uz * sv, z = ob.cz + ob.uz * su + ob.ux * sv;
          box(m, x, yRoof - 0.6, z, ob.ux, ob.uz, w, above + 0.6, d, wallC, KIND.BRICK);
          box(m, x, yRoof + above, z, ob.ux, ob.uz, w + 0.12, 0.12, d + 0.12, white, KIND.TRIM);
        }
      } else if (rise > 0.6 && solid.length === 1) {
        // irregular plan: one sloped band inset from every edge, then flat (a hipped
        // roof's look on any footprint, without a straight skeleton)
        const s = Math.sign(signed(o)) || 1;
        const d = Math.min(rise * 1.3, narrow(o) * 0.3);
        const inner = offsetRing(o, -d, s);
        if (Math.sign(signed(inner)) === s && Math.abs(signed(inner)) > Math.abs(signed(o)) * 0.15) {
          const top = E + Math.min(rise, d * 0.9);
          for (let i = 0, n = o.length / 2; i < n; i++) {
            const j = (i + 1) % n;
            m.flatTri([o[i * 2], E, o[i * 2 + 1]], [o[j * 2], E, o[j * 2 + 1]], [inner[j * 2], top, inner[j * 2 + 1]], roofC, KIND.ROOF, 1);
            m.flatTri([o[i * 2], E, o[i * 2 + 1]], [inner[j * 2], top, inner[j * 2 + 1]], [inner[i * 2], top, inner[i * 2 + 1]], roofC, KIND.ROOF, 1);
          }
          capRing(m, inner, top, roofC, KIND.FLAT_ROOF, 1);
        } else capHoles(m, solid, E, roofC, KIND.FLAT_ROOF, 1);
      } else {
        capHoles(m, solid, E, C(STYLE.flatRoof), KIND.FLAT_ROOF, 1);
        if (arch.cornice) { // parapet coping
          const s = Math.sign(signed(o)) || 1;
          const inn = offsetRing(o, -0.3, s);
          wallRing(m, o, E, E + 0.6, wallC, KIND.BRICK, gMax, E + 0.6);
          strip(m, inn, o, E + 0.6, white, KIND.TRIM, 1);
        }
      }
    }
    // collider = the source footprint (outer ring; courtyards walkable)
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < outer.length; i += 2) { x0 = Math.min(x0, outer[i]); x1 = Math.max(x1, outer[i]); z0 = Math.min(z0, outer[i + 1]); z1 = Math.max(z1, outer[i + 1]); }
    for (const solid of solids) {
      const o = solid[0];
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (let i = 0; i < o.length; i += 2) { a0 = Math.min(a0, o[i]); a1 = Math.max(a1, o[i]); b0 = Math.min(b0, o[i + 1]); b1 = Math.max(b1, o[i + 1]); }
      colliders.push({ p: o, h: E + (rec.roof.rise || 0), minX: a0, maxX: a1, minZ: b0, maxZ: b1, k: 'b', id: rec.id });
    }

    // ---- self-check: geometry below the eave stays inside the footprint ----
    let worst = 0, n = 0, wv = null;
    for (let i = v0; i < m.pos.length; i += 3) {
      const x = m.pos[i], y = m.pos[i + 1], z = m.pos[i + 2];
      if (y > E - 0.55) continue; // cornice, eaves and roof may overhang
      if (y < gMax + 0.8) continue; // portico plinth and front steps: ground-level features, not walls
      if (inPoly(x, z, rings)) continue;
      const d = distToRings(x, z, rings);
      if (d > worst) { worst = d; wv = [Math.round((y - gMax) * 100) / 100, Math.round((E - y) * 100) / 100]; }
      if (d > 0.05) n++;
    }
    checks.push({ id: rec.id, name: rec.name, outside: Math.round(worst * 100) / 100, verts: n, at: wv, eave: rec.height.eave, conf: rec.height.confidence, parts: solids.length });
    built++;
  }
  return { built, skipped, checks, debug };
}
