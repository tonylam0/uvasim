import { loadTerrain, loadDsm } from '../scripts/lidar.mjs';
import { paths, readJson, writeJson, loadArea, loadEntrances, pointInRing, inRings, edgeDist, bboxOf, parseArgs, round, geoHash } from './lib.mjs';

const W = 1600, H = 1000, FOV = 50, TIME = 12;
const ORTHO_M = 0.125, HEIGHT_M = 0.25, ORTHO_MARGIN = 6, MAX_PX = 4096;
const COVER_CELL = 4;
const RANGE = { pedestrian: 90, facade: 70, entrance: 40, oblique: 160, route: 220, manual: 120 };

export function buildPlan(areaName) {
  const area = loadArea(areaName);
  const world = readJson(paths.world());
  const ground = loadTerrain();
  const dsm = loadDsm();
  const surfaceTop = (o, x, z) => {
    const v = dsm?.at(x, z);
    return v != null && v > ground(x, z) + 1.5 ? Math.min(v, o.top + 0.5) : o.top;
  };
  const entrances = loadEntrances(areaName, area);
  const occluders = [];
  for (const b of area.buildings) {
    const top = b.base + (b.height?.ridge ?? b.height?.eave ?? 6);
    occluders.push({ id: b.id, rings: b.footprint.rings, top, ...bboxOf(b.footprint.rings) });
  }
  const inAreaBoundary = (x, z) => area.boundary.some((rings) => inRings(x, z, rings));
  for (const b of world.buildings) {
    const bb = bboxOf([b.p]);
    const cx = (bb.x0 + bb.x1) / 2, cz = (bb.z0 + bb.z1) / 2;
    if (inAreaBoundary(cx, cz)) continue;
    occluders.push({ id: b.id, rings: [b.p], top: ground(cx, cz) + (b.h || 8) + (b.rh || 0), ...bb });
  }
  const GRID = 20, grid = new Map();
  occluders.forEach((o, i) => {
    for (let gx = Math.floor(o.x0 / GRID); gx <= Math.floor(o.x1 / GRID); gx++)
      for (let gz = Math.floor(o.z0 / GRID); gz <= Math.floor(o.z1 / GRID); gz++) {
        const k = `${gx},${gz}`;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(i);
      }
  });
  const occAt = (x, z) => (grid.get(`${Math.floor(x / GRID)},${Math.floor(z / GRID)}`) || []).map((i) => occluders[i]).filter((o) => x >= o.x0 && x <= o.x1 && z >= o.z0 && z <= o.z1 && inRings(x, z, o.rings));

  const insideAny = (x, z) => occAt(x, z).length > 0;

  function lineOfSight(cam, targets) {
    const ax = cam.pos[0], az = cam.pos[2], ay = ground(ax, az) + cam.pos[1];
    const bx = cam.look[0], bz = cam.look[2], by = ground(bx, bz) + cam.look[1];
    const len = Math.hypot(bx - ax, by - ay, bz - az);
    const targetRings = targets.map((id) => occluders.find((o) => o.id === id)?.rings).filter(Boolean);
    for (let d = 0.5; d < len; d += 0.5) {
      const t = d / len, x = ax + (bx - ax) * t, z = az + (bz - az) * t, y = ay + (by - ay) * t;
      if (targetRings.some((r) => inRings(x, z, r))) return { clear: true };
      if (y < ground(x, z) - 0.3) return { clear: false, by: 'terrain', at: [round(x, 1), round(z, 1)] };
      const hit = occAt(x, z).find((o) => !targets.includes(o.id) && y < surfaceTop(o, x, z));
      if (hit) return { clear: false, by: hit.id, at: [round(x, 1), round(z, 1)] };
    }
    return { clear: true };
  }

  function place(cam, cx, cz) {
    let [x, , z] = cam.pos;
    const dx = x - cx, dz = z - cz, l = Math.hypot(dx, dz) || 1;
    let pushed = 0;
    while (insideAny(x, z) && pushed < 30) {
      x += (dx / l); z += (dz / l); pushed++;
    }
    cam.pos[0] = round(x); cam.pos[2] = round(z);
    if (pushed) cam.pushed = pushed;
    if (insideAny(x, z)) { cam.occluded = { by: 'inside-footprint' }; return cam; }
    const los = lineOfSight(cam, cam.targets);
    if (!los.clear) cam.occluded = { by: los.by, at: los.at };
    return cam;
  }

  const cameras = [];
  const add = (cam) => cameras.push({ fov: FOV, time: TIME, style: 'game', w: W, h: H, ortho: null, ...cam });

  for (const b of [...area.buildings].sort((a, c) => a.id.localeCompare(c.id))) {
    const rings = b.footprint.rings, outer = rings[0];
    const [cx, cz] = b.footprint.centroid;
    const bb = bboxOf(rings);
    const e = Math.hypot(bb.x1 - bb.x0, bb.z1 - bb.z0) / 2;
    const eave = b.height?.eave ?? 6;
    const midY = Math.max(1.7, eave / 2);
    const tgt = [b.id];
    const id = (s) => `${b.id}/${s}`;

    const dPed = Math.max(12, 1.4 * e);
    for (let a = 0; a < 360; a += 45) {
      const r = (a * Math.PI) / 180;
      add(place({ id: id(`ped-${String(a).padStart(3, '0')}`), kind: 'pedestrian', targets: tgt, pos: [cx + Math.sin(r) * dPed, 1.7, cz - Math.cos(r) * dPed], look: [round(cx), midY, round(cz)] }, cx, cz));
    }
    const dOb = 1.6 * e + 10, el = (35 * Math.PI) / 180;
    for (const a of [45, 135, 225, 315]) {
      const r = (a * Math.PI) / 180;
      const hd = dOb * Math.cos(el);
      add(place({ id: id(`obl-${a}`), kind: 'oblique', targets: tgt, pos: [cx + Math.sin(r) * hd, round(midY + dOb * Math.sin(el)), cz - Math.cos(r) * hd], look: [round(cx), midY, round(cz)] }, cx, cz));
    }
    const edges = [];
    for (let i = 0; i < outer.length; i += 2) {
      const j = (i + 2) % outer.length;
      const ax = outer[i], az = outer[i + 1], ex = outer[j] - ax, ez = outer[j + 1] - az;
      const len = Math.hypot(ex, ez);
      if (len < 8) continue;
      const mx = ax + ex / 2, mz = az + ez / 2;
      let nx = ez / len, nz = -ex / len;
      if (pointInRing(mx + nx * 0.5, mz + nz * 0.5, outer)) { nx = -nx; nz = -nz; }
      edges.push({ i: i / 2, len, mx, mz, nx, nz });
    }
    edges.sort((a, c) => c.len - a.len || a.i - c.i);
    for (const ed of edges.slice(0, 16)) {
      const d = Math.max(10, ed.len * 0.9);
      add(place({ id: id(`fac-${String(ed.i).padStart(2, '0')}`), kind: 'facade', targets: tgt, edge: ed.i, pos: [ed.mx + ed.nx * d, 1.7, ed.mz + ed.nz * d], look: [round(ed.mx), midY, round(ed.mz)] }, ed.mx, ed.mz));
    }
    const doors = entrances.filter((en) => en.num === b.num && rings.some((r) => edgeDist(en.x, en.z, r) < 3) && en.floor !== '2' && en.floor !== '3');
    doors.forEach((en, k) => {
      let best = null;
      for (let i = 0; i < outer.length; i += 2) {
        const j = (i + 2) % outer.length;
        const ax = outer[i], az = outer[i + 1], ex = outer[j] - ax, ez = outer[j + 1] - az;
        const len = Math.hypot(ex, ez) || 1;
        const t = Math.max(0, Math.min(1, ((en.x - ax) * ex + (en.z - az) * ez) / (len * len)));
        const d = Math.hypot(ax + ex * t - en.x, az + ez * t - en.z);
        if (!best || d < best.d) {
          let nx = ez / len, nz = -ex / len;
          const px = ax + ex * t, pz = az + ez * t;
          if (pointInRing(px + nx * 0.5, pz + nz * 0.5, outer)) { nx = -nx; nz = -nz; }
          best = { d, nx, nz };
        }
      }
      add(place({ id: id(`ent-${String(k).padStart(2, '0')}`), kind: 'entrance', targets: tgt, door: en.name, pos: [en.x + best.nx * 8, 1.7, en.z + best.nz * 8], look: [round(en.x), 2, round(en.z)] }, en.x, en.z));
    });
    const snap = (v, m, f) => f(v / m) * m;
    const ob = { x0: snap(bb.x0 - ORTHO_MARGIN, 1, Math.floor), z0: snap(bb.z0 - ORTHO_MARGIN, 1, Math.floor), x1: snap(bb.x1 + ORTHO_MARGIN, 1, Math.ceil), z1: snap(bb.z1 + ORTHO_MARGIN, 1, Math.ceil) };
    let m = ORTHO_M;
    while (Math.max(ob.x1 - ob.x0, ob.z1 - ob.z0) / m > MAX_PX) m *= 2;
    add({ id: id('ortho'), kind: 'ortho', targets: tgt, style: 'flat', pos: [round(cx), 300, round(cz)], look: [round(cx), 0, round(cz)], ortho: { ...ob, mPerPx: m }, w: Math.round((ob.x1 - ob.x0) / m), h: Math.round((ob.z1 - ob.z0) / m) });
    add({ id: id('height'), kind: 'height', targets: tgt, style: 'height', pos: [round(cx), 300, round(cz)], look: [round(cx), 0, round(cz)], ortho: { ...ob, mPerPx: HEIGHT_M }, w: Math.round((ob.x1 - ob.x0) / HEIGHT_M), h: Math.round((ob.z1 - ob.z0) / HEIGHT_M) });
  }

  const ab = bboxOf(area.boundary.flat());
  const STEP = 80, ELEV = 60, PITCH = (40 * Math.PI) / 180, fwd = ELEV / Math.tan(PITCH);
  const headings = [['n', 0, -1], ['e', 1, 0], ['s', 0, 1], ['w', -1, 0]];
  for (let x = Math.ceil(ab.x0 / STEP) * STEP; x <= ab.x1; x += STEP)
    for (let z = Math.ceil(ab.z0 / STEP) * STEP; z <= ab.z1; z += STEP) {
      if (!inAreaBoundary(x, z)) continue;
      for (const [h, hx, hz] of headings)
        add({ id: `route/air-${x}_${z}-${h}`, kind: 'route', targets: [], pos: [x, ELEV, z], look: [round(x + hx * fwd), 0, round(z + hz * fwd)] });
    }
  const rot = area.buildings.find((b) => b.name === 'Rotunda'), cab = area.buildings.find((b) => b.name === 'Old Cabell Hall');
  if (rot && cab) {
    const [rx, rz] = rot.footprint.centroid, [ox, oz] = cab.footprint.centroid;
    const L = Math.hypot(ox - rx, oz - rz), ux = (ox - rx) / L, uz = (oz - rz) / L;
    for (let d = 45, k = 0; d <= L - 40; d += 20, k++) {
      const x = rx + ux * d, z = rz + uz * d;
      add(place({ id: `route/lawn-${String(k).padStart(2, '0')}-s`, kind: 'route', targets: [cab.id], pos: [x, 1.7, z], look: [round(ox), 6, round(oz)] }, rx, rz));
      add(place({ id: `route/lawn-${String(k).padStart(2, '0')}-n`, kind: 'route', targets: [rot.id], pos: [x, 1.7, z], look: [round(rx), 10, round(rz)] }, ox, oz));
    }
  }

  const manual = readJson(paths.manualPlan(areaName), { cameras: [] }).cameras;
  for (const c of manual) cameras.push({ ...c, kind: 'manual' });

  for (const c of cameras) {
    c.pos = c.pos.map((v) => round(v));
    c.look = c.look.map((v) => round(v));
  }

  const cols = Math.ceil((ab.x1 - ab.x0) / COVER_CELL), rows = Math.ceil((ab.z1 - ab.z0) / COVER_CELL);
  const counts = new Array(cols * rows).fill(0);
  const persp = cameras.filter((c) => !c.ortho && !c.occluded);
  for (const c of persp) {
    const range = RANGE[c.kind] || 100;
    const yaw = Math.atan2(c.look[0] - c.pos[0], c.look[2] - c.pos[2]);
    const hfov = 2 * Math.atan(Math.tan(((c.fov || FOV) * Math.PI) / 360) * ((c.w || W) / (c.h || H)));
    const c0 = Math.max(0, Math.floor((c.pos[0] - range - ab.x0) / COVER_CELL)), c1 = Math.min(cols - 1, Math.floor((c.pos[0] + range - ab.x0) / COVER_CELL));
    const r0 = Math.max(0, Math.floor((c.pos[2] - range - ab.z0) / COVER_CELL)), r1 = Math.min(rows - 1, Math.floor((c.pos[2] + range - ab.z0) / COVER_CELL));
    for (let r = r0; r <= r1; r++)
      for (let q = c0; q <= c1; q++) {
        const x = ab.x0 + (q + 0.5) * COVER_CELL - c.pos[0], z = ab.z0 + (r + 0.5) * COVER_CELL - c.pos[2];
        const d = Math.hypot(x, z);
        if (d > range || d < 1) continue;
        let da = Math.atan2(x, z) - yaw;
        da = Math.atan2(Math.sin(da), Math.cos(da));
        if (Math.abs(da) <= hfov / 2) counts[r * cols + q]++;
      }
  }
  const inside = counts.map((_, i) => inAreaBoundary(ab.x0 + ((i % cols) + 0.5) * COVER_CELL, ab.z0 + (Math.floor(i / cols) + 0.5) * COVER_CELL));
  const areaCells = inside.filter(Boolean).length;
  const covered2 = counts.filter((v, i) => inside[i] && v >= 2).length;

  const buildings = {};
  for (const b of area.buildings) {
    const own = cameras.filter((c) => c.targets.includes(b.id));
    buildings[b.id] = {
      name: b.name,
      geoHash: geoHash(b),
      cameras: own.length,
      useful: own.filter((c) => !c.ortho && !c.occluded).length,
      occluded: own.filter((c) => c.occluded).length,
    };
  }

  return {
    area: areaName,
    generated: new Date().toISOString(),
    rules: { W, H, FOV, TIME, ORTHO_M, HEIGHT_M, ORTHO_MARGIN, RANGE, note: 'Occlusion is 2.5D: inside each footprint the 2015 lidar surface (capped at base+ridge, or ground+h+rh for OSM) is the occluder height; trees outside footprints ignored. Coverage is a 2D view-wedge count without per-cell occlusion.' },
    coverage: { x0: ab.x0, z0: ab.z0, cell: COVER_CELL, cols, rows, counts, areaCells, coveredByTwo: covered2 },
    buildings,
    cameras,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = parseArgs(process.argv.slice(2));
  const areaName = args._[0] || 'academical-village';
  const plan = buildPlan(areaName);
  writeJson(paths.plan(areaName), plan);
  const kinds = {};
  for (const c of plan.cameras) kinds[c.kind] = (kinds[c.kind] || 0) + 1;
  const occ = plan.cameras.filter((c) => c.occluded).length;
  const thin = Object.entries(plan.buildings).filter(([, b]) => b.useful < 6).map(([id, b]) => `${id} ${b.name} (${b.useful})`);
  console.log(`${areaName}: ${plan.cameras.length} cameras ${JSON.stringify(kinds)}, ${occ} occluded`);
  console.log(`coverage: ${plan.coverage.coveredByTwo}/${plan.coverage.areaCells} area cells seen by >= 2 cameras`);
  if (thin.length) console.log(`under 6 useful views: ${thin.join('; ')}`);
}
