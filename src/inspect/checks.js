import * as THREE from 'three';

function inRing(x, z, r) {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], zi = r[i + 1], xj = r[j], zj = r[j + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function edgeDist(x, z, r) {
  let best = Infinity;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const ax = r[j], az = r[j + 1], ex = r[i] - ax, ez = r[i + 1] - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1e-9)));
    best = Math.min(best, Math.hypot(ax + ex * t - x, az + ez * t - z));
  }
  return best;
}

function owners(area, reach = 4) {
  const recs = area.buildings.map((b) => {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const r of b.footprint.rings) for (let i = 0; i < r.length; i += 2) {
      x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]);
    }
    return { id: b.id, rec: b, rings: b.footprint.rings, x0, x1, z0, z1 };
  });
  return (x, z, r = reach) => {
    let best = null, bd = r;
    for (const o of recs) {
      if (x < o.x0 - r || x > o.x1 + r || z < o.z0 - r || z > o.z1 + r) continue;
      if (o.rings.reduce((a, ring) => (inRing(x, z, ring) ? !a : a), false)) return { o, d: 0, inside: true };
      const d = Math.min(...o.rings.map((ring) => edgeDist(x, z, ring)));
      if (d < bd) { bd = d; best = o; }
    }
    return best ? { o: best, d: bd, inside: false } : null;
  };
}

const PLANE_TOL = 0.005, COLOUR_TOL = 0.12;

function triOverlap2D(a, b) {
  const cross = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const inside = (p, t) => {
    const d1 = cross(t[0], t[1], p), d2 = cross(t[1], t[2], p), d3 = cross(t[2], t[0], p);
    const eps = 1e-4;
    return (d1 > eps && d2 > eps && d3 > eps) || (d1 < -eps && d2 < -eps && d3 < -eps);
  };
  const cen = (t) => [(t[0][0] + t[1][0] + t[2][0]) / 3, (t[0][1] + t[1][1] + t[2][1]) / 3];
  if (inside(cen(a), b) || inside(cen(b), a)) return true;
  for (const p of a) if (inside(p, b)) return true;
  for (const p of b) if (inside(p, a)) return true;
  return false;
}

export function zFighting(meshes, area) {
  const own = owners(area);
  const planes = new Map();
  for (const mesh of meshes) {
    const pos = mesh.geometry.attributes.position.array;
    for (let t = 0; t < pos.length; t += 9) {
      const ax = pos[t], ay = pos[t + 1], az = pos[t + 2];
      const ux = pos[t + 3] - ax, uy = pos[t + 4] - ay, uz = pos[t + 5] - az;
      const vx = pos[t + 6] - ax, vy = pos[t + 7] - ay, vz = pos[t + 8] - az;
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const L = Math.hypot(nx, ny, nz);
      if (L < 1e-4) continue;
      nx /= L; ny /= L; nz /= L;
      const d = nx * ax + ny * ay + nz * az;
      const nk = `${Math.round(nx * 50)},${Math.round(ny * 50)},${Math.round(nz * 50)}`;
      const dk = Math.floor(d / PLANE_TOL);
      for (const k of [dk, dk - 1]) {
        const key = `${nk},${k}`;
        let list = planes.get(key);
        if (!list) planes.set(key, (list = []));
        list.push(t, mesh.id, d);
      }
    }
  }
  const meshById = new Map(meshes.map((m) => [m.id, m]));
  const pairs = new Set();
  const per = {};
  let total = 0;
  for (const [, list] of planes) {
    if (list.length < 6) continue;
    const items = [];
    for (let i = 0; i < list.length; i += 3) {
      const m = meshById.get(list[i + 1]);
      const pos = m.geometry.attributes.position.array, col = m.geometry.attributes.color.array, t = list[i];
      const P = [[pos[t], pos[t + 1], pos[t + 2]], [pos[t + 3], pos[t + 4], pos[t + 5]], [pos[t + 6], pos[t + 7], pos[t + 8]]];
      const c = [col[t], col[t + 1], col[t + 2]];
      items.push({ P, c, d: list[i + 2], key: `${list[i + 1]}:${t}` });
    }
    const n = new THREE.Vector3().subVectors(new THREE.Vector3(...items[0].P[1]), new THREE.Vector3(...items[0].P[0])).cross(new THREE.Vector3().subVectors(new THREE.Vector3(...items[0].P[2]), new THREE.Vector3(...items[0].P[0])));
    const ax = Math.abs(n.x) > Math.abs(n.y) && Math.abs(n.x) > Math.abs(n.z) ? 0 : Math.abs(n.y) > Math.abs(n.z) ? 1 : 2;
    const proj = (p) => (ax === 0 ? [p[1], p[2]] : ax === 1 ? [p[0], p[2]] : [p[0], p[1]]);
    const G = 2, grid = new Map();
    items.forEach((it, i) => {
      it.Q = it.P.map(proj);
      const xs = it.Q.map((q) => q[0]), ys = it.Q.map((q) => q[1]);
      it.b = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      if ((it.b[1] - it.b[0]) * (it.b[3] - it.b[2]) > 4000) return;
      for (let gx = Math.floor(it.b[0] / G); gx <= Math.floor(it.b[1] / G); gx++)
        for (let gy = Math.floor(it.b[2] / G); gy <= Math.floor(it.b[3] / G); gy++) {
          const k = gx * 100003 + gy;
          if (!grid.has(k)) grid.set(k, []);
          grid.get(k).push(i);
        }
    });
    const seen = new Set();
    for (const cell of grid.values()) {
      if (cell.length < 2 || cell.length > 300) continue;
      for (let i = 0; i < cell.length; i++)
        for (let j = i + 1; j < cell.length; j++) {
          const a = items[cell[i]], b = items[cell[j]];
          const k = cell[i] < cell[j] ? cell[i] * 1e7 + cell[j] : cell[j] * 1e7 + cell[i];
          if (seen.has(k)) continue;
          seen.add(k);
          const dc = Math.abs(a.c[0] - b.c[0]) + Math.abs(a.c[1] - b.c[1]) + Math.abs(a.c[2] - b.c[2]);
          if (dc < COLOUR_TOL || Math.abs(a.d - b.d) >= PLANE_TOL || a.key === b.key) continue;
          const pk = a.key < b.key ? `${a.key}|${b.key}` : `${b.key}|${a.key}`;
          if (pairs.has(pk)) continue;
          pairs.add(pk);
          if (a.b[1] <= b.b[0] || b.b[1] <= a.b[0] || a.b[3] <= b.b[2] || b.b[3] <= a.b[2]) continue;
          if (!triOverlap2D(a.Q, b.Q)) continue;
          const cx = (a.P[0][0] + a.P[1][0] + a.P[2][0]) / 3, cy = (a.P[0][1] + a.P[1][1] + a.P[2][1]) / 3, cz = (a.P[0][2] + a.P[1][2] + a.P[2][2]) / 3;
          const w = own(cx, cz);
          if (!w) continue;
          total++;
          const e = (per[w.o.id] ||= { count: 0, samples: [] });
          e.count++;
          if (e.samples.length < 6) e.samples.push([Math.round(cx * 10) / 10, Math.round(cy * 10) / 10, Math.round(cz * 10) / 10]);
        }
    }
  }
  return { total, perBuilding: per };
}

export function treeClipping(trees, area, seaLevelOffset) {
  const own = owners(area, 12);
  const per = {};
  const m = new THREE.Matrix4(), box = new THREE.Box3();
  for (const ch of trees.chunks || []) {
    const geo = ch.H.geometry;
    if (!geo.boundingBox) geo.computeBoundingBox();
    for (let i = 0; i < ch.H.count; i++) {
      ch.H.getMatrixAt(i, m);
      box.copy(geo.boundingBox).applyMatrix4(m);
      const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2;
      const R = Math.min(box.max.x - box.min.x, box.max.z - box.min.z) / 2;
      const w = own(cx, cz, R);
      if (!w) continue;
      const rec = w.o.rec;
      const roofTop = rec.base - seaLevelOffset + (rec.height?.ridge ?? rec.height?.eave ?? 0);
      const crownBottom = box.min.y + (box.max.y - box.min.y) * 0.35;
      if (crownBottom > roofTop + 0.3) continue;
      const pen = w.inside ? R + w.d : R - w.d;
      if (pen < 1) continue;
      const e = (per[w.o.id] ||= { count: 0, worst: 0, samples: [] });
      e.count++;
      e.worst = Math.max(e.worst, Math.round(pen * 10) / 10);
      if (e.samples.length < 6) e.samples.push([Math.round(cx * 10) / 10, Math.round(cz * 10) / 10, Math.round(pen * 10) / 10]);
    }
  }
  return { perBuilding: per };
}

const BRICK_KINDS = new Set([1, 6, 8, 9, 10]);

function hexClass(hex) {
  const c = new THREE.Color(hex), hsl = {};
  c.getHSL(hsl);
  if (hsl.l > 0.72 && hsl.s < 0.35) return 'light';
  if ((hsl.h < 0.07 || hsl.h > 0.95) && hsl.s > 0.3 && hsl.l < 0.6) return 'brick';
  return 'other';
}

function expectedWall(rec) {
  const mat = rec.osm?.['building:material'], col = rec.osm?.['building:colour'];
  if (mat) return { class: mat === 'brick' ? 'brick' : ['stone', 'plaster', 'concrete', 'stucco', 'wood'].includes(mat) ? 'light' : 'other', source: `OSM building:material=${mat}` };
  if (col) return { class: hexClass(col), source: `OSM building:colour=${col}` };
  return null;
}

export function wallMaterials(meshes, area) {
  const own = owners(area, 1.5);
  const per = {};
  const hsl = {}, c = new THREE.Color();
  for (const m of meshes) {
    const g = m.geometry, pos = g.attributes.position.array, col = g.attributes.color?.array, kind = g.attributes.kind?.array;
    if (!col || !kind || g.index) continue;
    for (let t = 0; t < pos.length; t += 9) {
      const ax = pos[t + 3] - pos[t], ay = pos[t + 4] - pos[t + 1], az = pos[t + 5] - pos[t + 2];
      const bx = pos[t + 6] - pos[t], by = pos[t + 7] - pos[t + 1], bz = pos[t + 8] - pos[t + 2];
      const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
      const len = Math.hypot(nx, ny, nz);
      if (len < 1e-6 || Math.abs(ny) / len > 0.3) continue;
      const k = kind[t / 3];
      if (k === 3 || k === 4 || k === 7) continue;
      const cx = (pos[t] + pos[t + 3] + pos[t + 6]) / 3, cz = (pos[t + 2] + pos[t + 5] + pos[t + 8]) / 3;
      const w = own(cx, cz);
      if (!w) continue;
      let cls;
      if (BRICK_KINDS.has(k)) cls = 'brick';
      else {
        c.setRGB(col[t], col[t + 1], col[t + 2]).getHSL(hsl);
        cls = k === 5 ? 'trim' : hsl.l > 0.66 && hsl.s < 0.4 ? 'light' : (hsl.h < 0.07 || hsl.h > 0.95) && hsl.s > 0.3 ? 'brick' : 'other';
      }
      const e = (per[w.o.id] ||= { brick: 0, light: 0, trim: 0, other: 0 });
      e[cls] += len / 2;
    }
  }
  const out = {};
  for (const b of area.buildings) {
    const e = per[b.id];
    const exp = expectedWall(b);
    if (!e) { out[b.id] = { area: 0, expected: exp?.class ?? null, source: exp?.source ?? null, dominant: null, mismatch: false }; continue; }
    const field = e.brick + e.light + e.other;
    const all = field + e.trim;
    const light = e.light + (e.trim > 0.6 * all ? e.trim : 0);
    const shares = { brick: e.brick / all, light: light / all, other: e.other / all, trim: e.trim / all };
    const dominant = ['brick', 'light', 'other'].sort((p, q) => shares[q] - shares[p])[0];
    out[b.id] = {
      area: Math.round(all), shares: Object.fromEntries(Object.entries(shares).map(([k, v]) => [k, Math.round(v * 100) / 100])),
      dominant, expected: exp?.class ?? null, source: exp?.source ?? null,
      mismatch: !!exp && shares[exp.class] < 0.35 && dominant !== exp.class,
    };
  }
  return out;
}

export function runChecks({ world, area, terrain }) {
  if (!area) return null;
  const t0 = performance.now();
  const z = zFighting(world.buildingMeshes, area);
  const trees = treeClipping(world.trees, area, terrain.seaLevelOffset);
  const walls = wallMaterials(world.buildingMeshes, area);
  const spill = {};
  for (const c of world.factory?.checks || []) if (c.outside > 0.2) spill[c.id] = { outside: c.outside, verts: c.verts, at: c.at };
  const perBuilding = {};
  for (const b of area.buildings) {
    perBuilding[b.id] = {
      zFighting: z.perBuilding[b.id] || { count: 0, samples: [] },
      treeClip: trees.perBuilding[b.id] || { count: 0, worst: 0, samples: [] },
      spill: spill[b.id] || null,
      walls: walls[b.id],
    };
  }
  console.info(`[inspect] clipping checks: ${z.total} z-fighting overlaps, ${Object.keys(trees.perBuilding).length} buildings with tree crowns through walls or roofs, ${Object.keys(spill).length} with geometry outside the footprint, ${Object.values(walls).filter((w) => w.mismatch).length} with wall material unlike the documented one (${Math.round(performance.now() - t0)} ms)`);
  return perBuilding;
}
