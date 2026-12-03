// Hand-built Jeffersonian landmarks where OSM can't describe the form:
//   - the Rotunda complex (drum, entablature, stepped dome, both porticos with
//     Corinthian columns and pediments, grand stairs, the terrace wings with their
//     lunette arcades and balustrades)
//   - temple-front porticos (columns, entablature, pediment, steps) for the Lawn
//     pavilions and the halls at the south end of the Lawn.
//
// Proportions follow the real buildings: the Rotunda is 77 ft (23.5 m) in diameter
// and 77 ft tall, half the Pantheon; the porticos are hexastyle. Placement comes
// from OSM/UVA GIS footprints; the Lawn axis from the pavilion rows.
import * as THREE from 'three';
import { KIND, WHITE, BRICKS, walls, cap, strip, box, offsetRing, edgeNormal, ringArea, centroidOf, pointInRing, column } from './buildings.js';

// Rotunda centre and the Lawn axis (unit vector from the Rotunda toward Old Cabell Hall).
// drum centre: 2015 lidar dome (0.25, -4.3) and UVA basemap drum roof (0.61, -4.35) agree
export const ROTUNDA = { x: 0.45, z: -4.3 };
/** Rings of the Lawn colonnade / Range arcade bands built so far (stairs inside are skipped). */
export const COVERED = [];
const AX = (() => { const x = -0.3793, z = 0.9253, l = Math.hypot(x, z); return [x / l, z / l]; })();
const SD = [AX[1], -AX[0]]; // across the Lawn (roughly east)
export const LAWN_AXIS = AX, LAWN_SIDE = SD;

const white = new THREE.Color(WHITE);
const marble = new THREE.Color('#ebe8e1');
const domeCol = new THREE.Color('#e9e8e3');
const tin = new THREE.Color('#bdbcb6');
const brick = new THREE.Color(BRICKS[1]);
const walk = new THREE.Color('#cfc9bc');
const clockFace = new THREE.Color('#f4f1ea');
const clockDark = new THREE.Color('#25282c');

/** Triangle with an explicit shared normal. */
export function ntri(m, a, b, c, n, col, kind, e = 0, t = 0) {
  const V = (q) => [q[0], q[1], q[2], n[0], n[1], n[2], q[3] ?? 0, q[4] ?? 0];
  m.tri(V(a), V(b), V(c), col, e, t, kind);
}

/** Cylinder wall with continuous u around it (so facade windows space evenly). */
function cylinder(m, cx, cz, r, y0, y1, col, kind, ground, eave, seg = 48) {
  const L = Math.PI * 2 * r;
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
    const u0 = (i / seg) * L, u1 = ((i + 1) / seg) * L;
    m.quad(
      [cx + c0 * r, y0, cz + s0 * r, c0, 0, s0, u0, y0 - ground],
      [cx + c1 * r, y0, cz + s1 * r, c1, 0, s1, u1, y0 - ground],
      [cx + c1 * r, y1, cz + s1 * r, c1, 0, s1, u1, y1 - ground],
      [cx + c0 * r, y1, cz + s0 * r, c0, 0, s0, u0, y1 - ground],
      col, L, eave, kind,
    );
  }
}
/** Flat ring between radii r0 < r1 at height y, facing up (dir 1) or down (-1). */
function annulus(m, cx, cz, r0, r1, y, col, kind, dir, seg = 48) {
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
    const A = [cx + Math.cos(a0) * r0, y, cz + Math.sin(a0) * r0], B = [cx + Math.cos(a1) * r0, y, cz + Math.sin(a1) * r0];
    const C = [cx + Math.cos(a1) * r1, y, cz + Math.sin(a1) * r1], D = [cx + Math.cos(a0) * r1, y, cz + Math.sin(a0) * r1];
    m.flatTri(A, B, C, col, kind, dir);
    m.flatTri(A, C, D, col, kind, dir);
  }
}
export const circleRing = (cx, cz, r, n = 24) => {
  const p = [];
  for (let i = 0; i < n; i++) p.push(cx + Math.cos((i / n) * Math.PI * 2) * r, cz + Math.sin((i / n) * Math.PI * 2) * r);
  return p;
};
const bbOf = (p) => {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); z0 = Math.min(z0, p[i + 1]); z1 = Math.max(z1, p[i + 1]); }
  return { minX: x0, maxX: x1, minZ: z0, maxZ: z1 };
};
export const addCollider = (colliders, p, h) => colliders.push({ p, h, ...bbOf(p) });

/** Corinthian column: Attic base, slightly tapered shaft, bell capital, abacus. */
function corinthian(m, x, z, y0, y1, r, col, ux = 1, uz = 0) {
  const SEG = 14;
  const ring = (rad) => circleRing(x, z, rad, SEG);
  box(m, x, y0, z, ux, uz, r * 2.8, 0.22, r * 2.8, col, KIND.TRIM); // plinth
  walls(m, ring(r * 1.22), y0 + 0.22, y0 + 0.42, col, KIND.TRIM, y0, 0, 60); // torus (approx.)
  const capH = r * 2.4, shaftTop = y1 - capH - 0.12;
  // tapered shaft: two stages
  const mid = y0 + 0.42 + (shaftTop - y0 - 0.42) * 0.33;
  walls(m, ring(r), y0 + 0.42, mid, col, KIND.TRIM, y0, 0, 60);
  walls(m, ring(r * 0.94), mid, shaftTop, col, KIND.TRIM, y0, 0, 60);
  strip(m, ring(r), ring(r * 0.94), mid, col, KIND.TRIM, 1);
  // capital: bell flaring outward (acanthus), as stacked rings
  const steps = 4;
  for (let i = 0; i < steps; i++) {
    const t0 = i / steps, t1 = (i + 1) / steps;
    const ra = r * (0.96 + 0.42 * t0 * t0), rb = r * (0.96 + 0.42 * t1 * t1);
    walls(m, ring(ra), shaftTop + capH * t0, shaftTop + capH * t1, col, KIND.TRIM, y0, 0, 60);
    strip(m, ring(ra), ring(rb), shaftTop + capH * t1, col, KIND.TRIM, -1);
  }
  box(m, x, y1 - 0.12, z, ux, uz, r * 3.0, 0.12, r * 3.0, col, KIND.TRIM); // abacus
}

/** Classical balustrade along a polyline segment (plinth, balusters, rail, pedestals). */
function balustrade(m, ax, az, bx, bz, y, h = 0.95, colliders = null) {
  const L = Math.hypot(bx - ax, bz - az);
  if (L < 0.6) return;
  const ux = (bx - ax) / L, uz = (bz - az) / L;
  // solid to walk into: a thin wall as tall as the rail
  if (colliders) {
    const nx = -uz * 0.2, nz = ux * 0.2;
    const p = [ax + nx, az + nz, bx + nx, bz + nz, bx - nx, bz - nz, ax - nx, az - nz];
    colliders.push({ p, h: y + h, y0: y - 0.05, ...bbOf(p) }); // (walk beneath it, e.g. in a passage below)
  }
  const at = (t) => [ax + ux * t, az + uz * t];
  const [mx, mz] = at(L / 2);
  box(m, mx, y, mz, ux, uz, L, 0.16, 0.34, white, KIND.TRIM);
  box(m, mx, y + h - 0.13, mz, ux, uz, L + 0.02, 0.13, 0.36, white, KIND.TRIM);
  const nPed = Math.max(1, Math.round(L / 3.2));
  for (let k = 0; k <= nPed; k++) {
    const [px, pz] = at((k / nPed) * L);
    box(m, px, y, pz, ux, uz, 0.36, h + 0.04, 0.36, white, KIND.TRIM);
  }
  const nb = Math.floor(L / 0.3);
  for (let k = 1; k < nb; k++) {
    const t = (k / nb) * L;
    if (Math.abs(((t / L) * nPed) % 1) < 0.08 || Math.abs(((t / L) * nPed) % 1) > 0.92) continue;
    const [px, pz] = at(t);
    box(m, px, y + 0.16, pz, ux, uz, 0.1, h - 0.29, 0.1, white, KIND.TRIM);
  }
}

/**
 * Cuts the band |side| < W, |along| > D (both portico/stair fronts) out of a ring, in
 * Lawn-axis coordinates around (cx, cz). Edges crossing the band get split at side = ±W
 * and the run between is pulled back to along = ±D.
 */
function notchRing(ring, cx, cz, W, D) {
  const toA = (x, z) => [(x - cx) * AX[0] + (z - cz) * AX[1], (x - cx) * SD[0] + (z - cz) * SD[1]];
  const toW = (d, sd) => [cx + AX[0] * d + SD[0] * sd, cz + AX[1] * d + SD[1] * sd];
  const n = ring.length / 2, pts = [];
  for (let i = 0; i < n; i++) pts.push(toA(ring[i * 2], ring[i * 2 + 1]));
  const cut = ([d, sd]) => Math.abs(sd) < W && Math.abs(d) > D;
  const out = [];
  const push = (d, sd) => {
    const L = out.length;
    if (L && Math.abs(out[L - 2] - d) < 1e-6 && Math.abs(out[L - 1] - sd) < 1e-6) return;
    out.push(d, sd);
  };
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    if (cut(a)) push(Math.sign(a[0]) * D, a[1]); else push(a[0], a[1]);
    // crossings of side = ±W along this edge, in order
    const ts = [];
    for (const w of [-W, W]) {
      const t = (w - a[1]) / (b[1] - a[1]);
      if (b[1] !== a[1] && t > 0 && t < 1) ts.push(t);
    }
    ts.sort((p, q) => p - q);
    for (const t of ts) {
      const d = a[0] + (b[0] - a[0]) * t, sd = a[1] + (b[1] - a[1]) * t;
      if (Math.abs(d) <= D) { push(d, sd); continue; }
      const mid = (b[1] - a[1]) * (t + 1e-4 - t);
      const entering = Math.abs(sd + mid) < W; // just after the crossing we are inside the band
      if (entering) { push(d, sd); push(Math.sign(d) * D, sd); }
      else { push(Math.sign(d) * D, sd); push(d, sd); }
    }
  }
  const res = [];
  for (let i = 0; i < out.length; i += 2) res.push(...toW(out[i], out[i + 1]));
  return res;
}

/** Stone-rimmed basin (garden fountains, from the UVA basemap's small structures). */
export function fountainBasin(m, terrain, colliders, ring) {
  let g = Infinity;
  for (let i = 0; i < ring.length; i += 2) g = Math.min(g, terrain.heightAt(ring[i], ring[i + 1]));
  const s = Math.sign(ringArea(ring)) || 1;
  const top = g + 0.5;
  walls(m, ring, g - 0.3, top, marble, KIND.TRIM, g, 0, 0);
  const inner = offsetRing(ring, -0.3, s);
  strip(m, ring, inner, top, marble, KIND.TRIM, 1);
  cap(m, inner, top - 0.12, new THREE.Color('#3f6f86'), KIND.GLASS, 1);
  addCollider(colliders, ring, top);
}

/** Downward-facing white face under a box (box() only has walls + a top). */
export function underside(m, cx, y, cz, ux, uz, len, dep, col = white) {
  const vx = -uz, vz = ux, a = len / 2, b = dep / 2;
  const P = (su, sv) => [cx + ux * su * a + vx * sv * b, cz + uz * su * a + vz * sv * b];
  cap(m, [...P(-1, -1), ...P(1, -1), ...P(1, 1), ...P(-1, 1)], y, col, KIND.TRIM, -1);
}

/** Gabled pediment roof: tympanum triangle on the front + two roof planes back to dBack. */
function pediment(m, P, Y, half, dFront, dBack, rise, dirSign, opts = {}) {
  const over = opts.over ?? 0.35;
  const n = [AXl(P)[0] * dirSign, 0, AXl(P)[1] * dirSign];
  const tA = P(-half, dFront), tB = P(half, dFront), tC = P(0, dFront);
  // tympanum
  ntri(m, [tA[0], Y, tA[1]], [tB[0], Y, tB[1]], [tC[0], Y + rise, tC[1]], n, white, KIND.TRIM);
  // horizontal cornice under the tympanum
  const [cx, cz] = P(0, dFront + 0.12);
  box(m, cx, Y - 0.32, cz, P.ux, P.uz, half * 2 + 0.5, 0.34, 0.5, white, KIND.TRIM);
  // raking cornices: sloped beams along both sides of the tympanum
  for (const sg of [-1, 1]) {
    const [ax, az] = P(sg * (half + 0.25), dFront + 0.12), [bx, bz] = P(0, dFront + 0.12);
    beam(m, [ax, Y - 0.1, az], [bx, Y + rise + 0.06, bz], [P.fx, 0, P.fz], 0.5, 0.34, white);
  }
  // roof planes
  const H = half + over, top = Y + rise + 0.12, eave = Y - 0.02 - (rise * over) / half;
  const R0 = P(0, dFront + over), R1 = P(0, dBack);
  for (const sg of [-1, 1]) {
    const E0 = P(sg * H, dFront + over), E1 = P(sg * H, dBack);
    const slopeLen = Math.hypot(H, rise);
    const T = (q, y, sd) => [q[0], y, q[1], 0, sd];
    m.flatTri(T(E0, eave, slopeLen), T(E1, eave, slopeLen), T(R1, top, 0), opts.roof ?? tin, KIND.ROOF, 1);
    m.flatTri(T(E0, eave, slopeLen), T(R1, top, 0), T(R0, top, 0), opts.roof ?? tin, KIND.ROOF, 1);
  }
  // soffit under the front overhang
  const S0 = P(-H, dFront + over), S1 = P(H, dFront + over), S2 = P(H, dFront), S3 = P(-H, dFront);
  m.flatTri([S0[0], eave, S0[1]], [S1[0], eave, S1[1]], [S2[0], eave, S2[1]], white, KIND.TRIM, -1);
  m.flatTri([S0[0], eave, S0[1]], [S2[0], eave, S2[1]], [S3[0], eave, S3[1]], white, KIND.TRIM, -1);
}
const AXl = (P) => [P.fx, P.fz];

/** Rectangular beam between centreline points a and b; f = horizontal width axis. */
export function beam(m, a, b, f, w, h, col) {
  let tx = b[0] - a[0], ty = b[1] - a[1], tz = b[2] - a[2];
  const tl = Math.hypot(tx, ty, tz) || 1;
  tx /= tl; ty /= tl; tz /= tl;
  // up = f x t, pointing upward
  let ux = f[1] * tz - f[2] * ty, uy = f[2] * tx - f[0] * tz, uz = f[0] * ty - f[1] * tx;
  const ul = Math.hypot(ux, uy, uz) || 1;
  ux /= ul; uy /= ul; uz /= ul;
  if (uy < 0) { ux = -ux; uy = -uy; uz = -uz; }
  const C = (p, sf, su) => [p[0] + f[0] * sf * w / 2 + ux * su * h / 2, p[1] + f[1] * sf * w / 2 + uy * su * h / 2, p[2] + f[2] * sf * w / 2 + uz * su * h / 2];
  const face = (sf0, su0, sf1, su1, n) => {
    const A = C(a, sf0, su0), B = C(b, sf0, su0), Cc = C(b, sf1, su1), D = C(a, sf1, su1);
    ntri(m, A, B, Cc, n, col, KIND.TRIM);
    ntri(m, A, Cc, D, n, col, KIND.TRIM);
  };
  face(-1, 1, 1, 1, [ux, uy, uz]);           // top
  face(-1, -1, 1, -1, [-ux, -uy, -uz]);      // bottom
  face(1, -1, 1, 1, [f[0], f[1], f[2]]);     // front
  face(-1, -1, -1, 1, [-f[0], -f[1], -f[2]]); // back
}

/** Local frame: P(s, d) = origin + side*s + fwd*d. */
export function frame(ox, oz, fx, fz) {
  const sx = fz, sz = -fx; // side vector
  const P = (s, d) => [ox + sx * s + fx * d, oz + sz * s + fz * d];
  P.ux = sx; P.uz = sz; P.fx = fx; P.fz = fz;
  return P;
}
export const rectRing = (P, s0, s1, d0, d1) => [...P(s0, d0), ...P(s1, d0), ...P(s1, d1), ...P(s0, d1)];

/** Flight of steps from floor height yTop down to the ground, starting at dStart going outward (+d). */
export function stairs(m, colliders, terrain, P, half, dStart, yTop, opts = {}) {
  const tread = opts.tread ?? 0.31, maxRise = opts.maxRise ?? 0.18;
  // the foot of the stairs: iterate once so the run matches the drop (or a given landing level)
  let gF = opts.yFoot ?? terrain.heightAt(...P(0, dStart + 4));
  const count = (h) => opts.risers ?? Math.max(0, Math.round(h / maxRise));
  let N = count(yTop - gF);
  if (N > 0 && opts.yFoot == null) { gF = terrain.heightAt(...P(0, dStart + N * tread)); N = count(yTop - gF); }
  if (N === 0) return dStart;
  // flat foot: the last step lands on one level across the whole width (the highest
  // ground there), so no step is buried on the uphill side
  if (opts.flatFoot) {
    const dE = dStart + N * tread;
    let hi = -Infinity;
    for (const sv of [-half, -half / 2, 0, half / 2, half]) for (const dd of [dE, dE + 2.5]) hi = Math.max(hi, terrain.heightAt(...P(sv, dd)));
    gF = hi;
  }
  if (opts.out) opts.out.gF = gF;
  const rise = (yTop - gF) / N;
  for (let k = 1; k <= N; k++) {
    const d0 = dStart + (k - 1) * tread, d1 = dStart + k * tread, top = yTop - k * rise;
    const [cx, cz] = P(0, (d0 + d1) / 2);
    const bot = Math.min(gF, terrain.heightAt(cx, cz)) - 0.6;
    box(m, cx, bot, cz, P.ux, P.uz, half * 2, top - bot, d1 - d0, opts.col ?? marble, KIND.TRIM);
    addCollider(colliders, rectRing(P, -half, half, d0, d1), top);
  }
  const dEnd = dStart + N * tread;
  // low cheek walls (a curb just above the nosings, starting at the top step so they
  // never rise into a terrace or portico floor) carrying black iron handrails
  if (opts.cheeks !== false) {
    const cw = opts.cheekW ?? 0.45, curb = 0.3;
    for (const sg of [-1, 1]) {
      // where a wall stands beside the flight (opts.edge: its |side|), the cheek runs
      // against it, so neither a slot nor a rail buried in the wall is left
      const e = opts.edge?.(sg);
      const sOut = e ?? half + cw, sIn = e == null ? half : Math.min(half, e - 0.25);
      const s0 = sg * sIn, s1 = sg * sOut;
      const ring = rectRing(P, Math.min(s0, s1), Math.max(s0, s1), dStart, dEnd + 0.25);
      const dOf = (x, z) => (x - P(0, 0)[0]) * P.fx + (z - P(0, 0)[1]) * P.fz;
      const yT = (x, z) => yTop + curb - Math.min(Math.max((dOf(x, z) - dStart) / (dEnd - dStart), 0), 1) * (yTop - gF);
      walls(m, ring, gF - 0.6, yT, opts.col ?? marble, KIND.TRIM, gF, 0, 0);
      const c = (i) => [ring[i * 2], yT(ring[i * 2], ring[i * 2 + 1]), ring[i * 2 + 1]];
      m.flatTri(c(0), c(1), c(2), opts.col ?? marble, KIND.TRIM, 1);
      m.flatTri(c(0), c(2), c(3), opts.col ?? marble, KIND.TRIM, 1);
      // collider steps down with the curb so the cheek can be stepped over at the bottom
      for (let k = 0; k < N; k++) addCollider(colliders, rectRing(P, Math.min(s0, s1), Math.max(s0, s1), dStart + k * tread, dStart + (k + 1) * tread), yTop + curb - k * rise);
      const so = sg * (sIn + sOut) / 2;
      const a = P(so, dStart + 0.15), b = P(so, dEnd);
      bar(m, [a[0], yTop + curb + 0.9, a[1]], [b[0], gF + curb + 0.9, b[1]], 0.025, ironCol);
      for (const [p, y] of [[a, yTop + curb], [b, gF + curb]]) box(m, p[0], y, p[1], P.ux, P.uz, 0.05, 0.92, 0.05, ironCol, KIND.PLAIN);
      const mid = P(so, (dStart + dEnd) / 2);
      box(m, mid[0], (yTop + gF) / 2 + curb, mid[1], P.ux, P.uz, 0.05, 0.92, 0.05, ironCol, KIND.PLAIN);
    }
  }
  return dEnd;
}


// ------------------------------------------------------------------ Rotunda openings
const glassCol = new THREE.Color('#1d2226');
const doorCol = new THREE.Color('#e9e3d4');
const bronze = new THREE.Color('#4a4434');
const darkMarble = new THREE.Color('#5b3f39');
const hedgeCol = new THREE.Color('#2f4a2a');

/**
 * Sash window or door set into the drum at angle `ang` (radians, world xz), sill y0,
 * head y1, width w. Real geometry: white jambs/head/sill standing proud of the brick,
 * dark glass, white muntins, and optionally a pedimented hood (lower tier, doors).
 */
function drumOpening(m, cx, cz, R, ang, y0, y1, w, opts = {}) {
  const nx = Math.cos(ang), nz = Math.sin(ang), tx = -nz, tz = nx;
  const at = (s, d) => [cx + nx * (R + d) + tx * s, cz + nz * (R + d) + tz * s];
  const fw = 0.14, depth = 0.16, H = y1 - y0;
  const bx = (s, d, y, len, h, dep, col) => { const [x, z] = at(s, d); box(m, x, y, z, tx, tz, len, h, dep, col, KIND.TRIM); };
  // glass (or door leaves), just proud of the polygonal drum
  if (opts.door) {
    const fan = Math.min(0.9, H * 0.25);
    bx(0, 0.03, y0, w, H - fan, 0.05, doorCol);
    bx(0, 0.03, y1 - fan, w, fan, 0.05, glassCol);
    bx(0, 0.065, y0, 0.05, H - fan, 0.02, white); // meeting stiles
    for (const yy of [y0 + (H - fan) * 0.33, y0 + (H - fan) * 0.66]) bx(0, 0.065, yy, w, 0.05, 0.02, white); // panel rails
    bx(0, 0.065, y1 - fan - 0.04, w, 0.08, 0.02, white); // transom bar
  } else {
    bx(0, 0.03, y0, w, H, 0.05, glassCol);
    // 3 lights wide, rows ~0.45 m tall (9-over-9 / 6-over-6 sash)
    for (const sx of [-w / 6, w / 6]) bx(sx, 0.065, y0, 0.035, H, 0.02, white);
    const rows = Math.max(2, Math.round(H / 0.45));
    for (let r = 1; r < rows; r++) bx(0, 0.065, y0 + (H * r) / rows - (r === rows / 2 ? 0.03 : 0.0175), w, r === rows / 2 ? 0.06 : 0.035, 0.02, white);
  }
  // frame
  for (const sg of [-1, 1]) bx(sg * (w / 2 + fw / 2), 0.03, y0 - 0.05, fw, H + 0.1, depth, white);
  bx(0, 0.03, y1, w + fw * 2, fw, depth, white);                      // head
  if (!opts.door) bx(0, 0.06, y0 - 0.12, w + fw * 2 + 0.12, 0.12, 0.24, white); // sill
  if (opts.hood) {
    // entablature over the opening, then a low triangular pediment
    const ew = w + fw * 2 + 0.3, yb = y1 + fw + 0.08;
    bx(0, 0.08, yb, ew, 0.22, 0.26, white);
    const rise = ew * 0.2, yt = yb + 0.22;
    const [lx, lz] = at(-ew / 2, 0.22), [rx, rz] = at(ew / 2, 0.22), [px, pz] = at(0, 0.22);
    const [lbx, lbz] = at(-ew / 2, -0.02), [rbx, rbz] = at(ew / 2, -0.02), [pbx, pbz] = at(0, -0.02);
    const L = [lx, yt, lz], Rr = [rx, yt, rz], T = [px, yt + rise, pz];
    const Lb = [lbx, yt, lbz], Rb = [rbx, yt, rbz], Tb = [pbx, yt + rise, pbz];
    ntri(m, L, Rr, T, [nx, 0, nz], white, KIND.TRIM);
    const slope = (A, B, Ab, Bb) => { m.flatTri(A, B, Bb, white, KIND.TRIM, 1); m.flatTri(A, Bb, Ab, white, KIND.TRIM, 1); };
    slope(L, T, Lb, Tb);
    slope(T, Rr, Tb, Rb);
  }
}

/** Box-hedge run between two plan points (clipped box, dark green). */
function hedge(m, terrain, ax, az, bx, bz, h = 1.1, w = 0.9) {
  const L = Math.hypot(bx - ax, bz - az);
  if (L < 0.3) return;
  const ux = (bx - ax) / L, uz = (bz - az) / L;
  const n = Math.max(1, Math.ceil(L / 3));
  for (let i = 0; i < n; i++) {
    const x = ax + ux * (L * (i + 0.5)) / n, z = az + uz * (L * (i + 0.5)) / n;
    const g = terrain.heightAt(x, z);
    box(m, x, g - 0.2, z, ux, uz, L / n + 0.02, h + 0.2, w, hedgeCol, KIND.PLAIN);
  }
}

// Thomas Jefferson statue (Moses Ezekiel, 1910) on the north plaza. OSM node 3465746548.
export const JEFFERSON = { x: 19.1, z: -49.1 };

/** Tapered round shaft (cone frustum) with flat top. */
function frustum(m, cx, cz, r0, r1, y0, y1, col, kind, seg = 16) {
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
    const ny = (r0 - r1) / Math.max(y1 - y0, 0.01), nl = Math.hypot(1, ny);
    const V = (a, r, y) => [cx + Math.cos(a) * r, y, cz + Math.sin(a) * r, Math.cos(a) / nl, ny / nl, Math.sin(a) / nl, 0, 0];
    m.quad(V(a0, r0, y0), V(a1, r0, y0), V(a1, r1, y1), V(a0, r1, y1), col, 0, 0, kind);
  }
  annulus(m, cx, cz, 0, r1, y1, col, kind, 1, seg);
}

/** Statue on its pedestal, facing (fx, fz). */
export function jeffersonStatue(bucket, terrain, colliders, fx, fz) {
  const { x, z } = JEFFERSON;
  const m = bucket(x, z);
  const g = terrain.heightAt(x, z);
  const ux = fz, uz = -fx; // statue's right
  const P = (s, d) => [x + ux * s + fx * d, z + uz * s + fz * d];
  box(m, x, g - 0.3, z, ux, uz, 3.6, 0.55, 3.6, marble, KIND.TRIM);          // granite plinth
  box(m, x, g + 0.25, z, ux, uz, 2.9, 0.45, 2.9, darkMarble, KIND.PLAIN);   // base course
  box(m, x, g + 0.7, z, ux, uz, 2.5, 1.45, 2.5, darkMarble, KIND.PLAIN);    // die
  box(m, x, g + 2.15, z, ux, uz, 2.75, 0.25, 2.75, darkMarble, KIND.PLAIN); // cornice
  frustum(m, x, z, 1.15, 0.85, g + 2.4, g + 3.75, bronze, KIND.PLAIN, 20);   // bell with allegorical figures
  for (let k = 0; k < 4; k++) {                                              // figures round the bell
    const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
    frustum(m, x + Math.cos(a) * 1.0, z + Math.sin(a) * 1.0, 0.28, 0.18, g + 2.4, g + 3.5, bronze, KIND.PLAIN, 8);
  }
  box(m, x, g + 3.75, z, ux, uz, 1.5, 0.2, 1.5, bronze, KIND.PLAIN);         // top plate
  const y = g + 3.95;
  // the figure, ~2.5 m: legs, frock coat, arms holding the Declaration, head
  for (const sg of [-1, 1]) { const [lx, lz] = P(sg * 0.14, 0); box(m, lx, y, lz, ux, uz, 0.2, 1.05, 0.24, bronze, KIND.PLAIN); }
  frustum(m, ...P(0, 0), 0.42, 0.3, y + 0.6, y + 1.45, bronze, KIND.PLAIN, 12);  // coat skirts
  frustum(m, ...P(0, 0), 0.3, 0.24, y + 1.45, y + 2.05, bronze, KIND.PLAIN, 12); // chest
  for (const sg of [-1, 1]) { const [ax2, az2] = P(sg * 0.34, 0.08); box(m, ax2, y + 1.3, az2, ux, uz, 0.15, 0.72, 0.17, bronze, KIND.PLAIN); }
  const [bkx, bkz] = P(0.18, 0.3);
  box(m, bkx, y + 1.3, bkz, ux, uz, 0.32, 0.4, 0.08, bronze, KIND.PLAIN);     // the Declaration
  frustum(m, ...P(0, 0), 0.09, 0.09, y + 2.05, y + 2.17, bronze, KIND.PLAIN, 8); // neck
  frustum(m, ...P(0, 0.02), 0.14, 0.11, y + 2.17, y + 2.46, bronze, KIND.PLAIN, 10); // head
  addCollider(colliders, circleRing(x, z, 1.8, 12), g + 0.25);
  addCollider(colliders, circleRing(x, z, 1.45, 12), y + 2.5);
}

// ------------------------------------------------------------------ Rotunda
/**
 * @param bucket   (x, z) => Mesher
 * @param terrace  the terrace outline polygon ("Rotunda" in OSM), or null
 */
export function buildRotunda(bucket, terrain, colliders, terrace, opts = {}) {
  const { x: cx, z: cz } = ROTUNDA;
  const m = bucket(cx, cz);
  const R = 11.75;            // 77 ft diameter
  // Portico fronts and half-widths, per side, from the UVA FM footprint (uva-fm-0001-p1:
  // floor edge at +20.95 m south, -16.4 m north of the drum centre along the Lawn axis;
  // half-widths 7.8-8.6 m south, 7.3-7.5 m north) and the 2015 lidar (portico roof ends
  // at +20.6..21 m south, -17.3 m north, cornice overhang included). The two porticos
  // are not mirror images: the Lawn (south) one is ~4 m deeper.
  const PORTICO = { [1]: { PF: 20.6, PW: 7.9 }, [-1]: { PF: 16.6, PW: 7.1 } };
  const { PF, PW } = PORTICO[1]; // south: sets the Lawn grade and the terrace notch
  const P = frame(cx, cz, AX[0], AX[1]);

  // Levels. Y0 = Lawn grade at the foot of the south stairs.
  const Y0 = terrain.heightAt(...P(0, PF + 7.6));
  // Heights from the 2022 Historic Structure Report (Office of the Architect,
  // documents/rotunda-hsr, printed pp. 274-293 = PDF pp. 288-307) tied to the 2015 lidar (heights above Y0):
  //   lidar: terrace walks 2.62, attic rim 17.5, portico ridge 16.4, oculus curb 24.3
  //   HSR: columns 28'6.5" with base and capital, entablature 6'0", attic wall 12'8.5" +
  //   1'8.25" cornice; 8.70 + 1.83 + 3.87 + 0.51 = 14.91 = 17.5 - 2.59 (lidar floor 2.62)
  const Yt = Y0 + 2.62;       // terrace walk and portico floor (lidar)
  const Ytop = Yt + 8.70;     // column tops (HSR 28'6.5")
  const Ec = Ytop + 1.83;     // top of the entablature (HSR 6'0")
  const Ya = Ec + 3.87 + 0.51; // top of the attic (HSR wall 12'8.5" + cornice 1'8.25")
  const Yd = Y0 + 24.3;       // oculus curb (lidar)
  const pedRise = Y0 + 16.4 - Ec - 0.12; // portico pediment ridge (lidar)
  const ORDER = (Ytop - Yt) / 7.6; // window tiers were proportioned to the old 7.6 m order

  // ---- drum ----
  let gLow = Infinity;
  for (let i = 0; i < 16; i++) gLow = Math.min(gLow, terrain.heightAt(cx + Math.cos(i / 16 * 6.283) * R, cz + Math.sin(i / 16 * 6.283) * R));
  const winGround = Yt + 0.05;
  cylinder(m, cx, cz, R, gLow - 1, Ytop, brick, KIND.BRICK, winGround, Ytop - 0.1 - winGround, 64);
  // Openings, from the restored Jefferson elevations and photos: two tiers. Lower tier
  // (main floor) windows carry pedimented hoods; upper tier (Dome Room) windows are plain.
  // Under each portico: a pedimented door, flanked by windows; outside the porticos three
  // bays on each side, east and west.
  const axA = Math.atan2(AX[1], AX[0]);
  const lowY0 = Yt + 0.55, lowY1 = Yt + 3.3 * ORDER, upY0 = Yt + 4.7 * ORDER, upY1 = Yt + 6.65 * ORDER, ww = 1.2;
  for (const base of [axA, axA + Math.PI]) {
    for (const sOff of [-5.4, -2.7, 0, 2.7, 5.4]) {
      const a = base + Math.asin(sOff / R);
      if (sOff === 0) drumOpening(m, cx, cz, R, a, Yt + 0.02, Yt + 3.55 * ORDER, 1.6, { door: true, hood: true });
      else drumOpening(m, cx, cz, R, a, lowY0, lowY1, ww, { hood: true });
      drumOpening(m, cx, cz, R, a, upY0, upY1, ww);
    }
  }
  for (const side of [Math.PI / 2, -Math.PI / 2])
    for (const off of [-0.55, 0, 0.55]) {
      const a = axA + side + off;
      drumOpening(m, cx, cz, R, a, lowY0, lowY1, ww, { hood: true });
      drumOpening(m, cx, cz, R, a, upY0, upY1, ww);
    }
  // lower (court) storey: where the ground drops into the east and west garden courts the
  // drum's ground floor is exposed, with tall windows and a door onto each court
  for (const side of [Math.PI / 2, -Math.PI / 2])
    for (const off of [-0.55, 0, 0.55]) {
      const a = axA + side + off;
      const g = terrain.heightAt(cx + Math.cos(a) * (R + 1.5), cz + Math.sin(a) * (R + 1.5));
      if (g > Yt - 2.8) continue;
      if (off === 0) drumOpening(m, cx, cz, R, a, g + 0.02, Math.min(g + 2.9, Yt - 0.6), 1.3, { door: true });
      else drumOpening(m, cx, cz, R, a, g + 0.6, Yt - 0.7, ww);
    }
  // entablature band + cornice
  cylinder(m, cx, cz, R + 0.06, Ytop, Ec - 0.4, white, KIND.TRIM, Ytop, 0, 64);
  annulus(m, cx, cz, R, R + 0.06, Ytop, white, KIND.TRIM, -1, 64);
  cylinder(m, cx, cz, R + 0.45, Ec - 0.4, Ec, white, KIND.TRIM, Ytop, 0, 64);
  annulus(m, cx, cz, R + 0.06, R + 0.45, Ec - 0.4, white, KIND.TRIM, -1, 64);
  annulus(m, cx, cz, R + 0.0, R + 0.45, Ec, white, KIND.TRIM, 1, 64);
  // attic (brick) and its coping
  cylinder(m, cx, cz, R - 0.05, Ec, Ya, brick, KIND.BRICK, Ec, 0, 64);
  cylinder(m, cx, cz, R + 0.1, Ya - 0.18, Ya, white, KIND.TRIM, Ec, 0, 64);
  annulus(m, cx, cz, 0, R + 0.1, Ya, white, KIND.TRIM, 1, 64);
  // three stepped rings, then the dome
  let y = Ya, r = R - 0.6;
  for (let k = 0; k < 3; k++) {
    cylinder(m, cx, cz, r, y, y + 0.5, domeCol, KIND.TRIM, y, 0, 64);
    annulus(m, cx, cz, r - 0.55, r, y + 0.5, domeCol, KIND.TRIM, 1, 64);
    y += 0.5; r -= 0.55;
  }
  const DR = r, DH = Yd - 0.45 - y, RINGS = 14, SEG = 64;
  for (let a = 0; a < RINGS; a++) {
    const t0 = (a / RINGS) * (Math.PI / 2), t1 = ((a + 1) / RINGS) * (Math.PI / 2);
    for (let i = 0; i < SEG; i++) {
      const p0 = (i / SEG) * Math.PI * 2, p1 = ((i + 1) / SEG) * Math.PI * 2;
      const V = (t, ph) => {
        const x = Math.cos(t) * Math.cos(ph), z = Math.cos(t) * Math.sin(ph), yy = Math.sin(t);
        const nx = x / DR, ny = yy / DH, nz = z / DR, nl = Math.hypot(nx, ny, nz);
        return [cx + x * DR, y + yy * DH, cz + z * DR, nx / nl, ny / nl, nz / nl, ph * DR, t * DH];
      };
      m.quad(V(t0, p0), V(t0, p1), V(t1, p1), V(t1, p0), domeCol, 0, 0, KIND.ROOF);
    }
  }
  // oculus skylight curb
  cylinder(m, cx, cz, 1.7, Yd - 0.5, Yd, white, KIND.TRIM, Yd, 0, 24);
  annulus(m, cx, cz, 0, 1.7, Yd, new THREE.Color('#9aa3a8'), KIND.TRIM, 1, 24);
  addCollider(colliders, circleRing(cx, cz, R + 0.1, 32), Ya);

  // ---- terrace wings: brick arcade with lunettes, walkway and balustrade on top ----
  // The mapped terrace outline runs straight across both portico fronts (on the north
  // 2.5 m past the portico floor), which would bury the top of the stairs: notch it.
  // `terrace` is either the surveyed wing roofs (UVA basemap: two C-shaped wings, each
  // wrapped around a sunken garden court) or, failing that, the single OSM outline.
  const wingRings = !terrace ? [] : Array.isArray(terrace[0])
    // the wings' inner ends follow the drum's cornice line (r ~ 12.2): tuck those vertices
    // inside the drum so no wall stands just in front of it
    ? terrace.map((r) => {
      const o = r.slice();
      for (let i = 0; i < o.length; i += 2) {
        const dx = o[i] - cx, dz = o[i + 1] - cz, d = Math.hypot(dx, dz);
        if (d < R + 0.9) { o[i] = cx + (dx / d) * (R - 0.4); o[i + 1] = cz + (dz / d) * (R - 0.4); }
      }
      return o;
    })
    : [notchRing(terrace, cx, cz, PW + 0.8, PF + 0.3)]; // (south dimensions: the wider notch)
  const outer = opts.outline;
  const sdOf = (x, z) => [(x - cx) * SD[0] + (z - cz) * SD[1], (x - cx) * AX[0] + (z - cz) * AX[1]];
  const toXZ = (sv, dv) => [cx + SD[0] * sv + AX[0] * dv, cz + SD[1] * sv + AX[1] * dv];
  // the wings' stair-side faces, where a wing runs beside a portico's stairs (|s| at
  // distance d out from the drum, on side sgS; null if no wing is there)
  const wingEdge = (sgS, dv, near) => {
    let best = null;
    for (const r of wingRings) for (const v of crossings(toSD(r), 1, dv))
      if (Math.sign(v) === sgS && Math.abs(Math.abs(v) - near) < 0.8 && (best === null || Math.abs(v) < best)) best = Math.abs(v);
    return best;
  };

  // ---- porticos (south faces the Lawn, north faces University Avenue) ----
  for (const sg of [1, -1]) {
    const { PF, PW } = PORTICO[sg];
    const Q = frame(cx, cz, AX[0] * sg, AX[1] * sg);
    // the slab runs back into the drum far enough to meet its curve at the outer corners
    const dBack = Math.sqrt(R * R - (PW + 0.3) ** 2) - 0.25;
    // floor slab
    const [fx, fz] = Q(0, (dBack + PF + 0.3) / 2);
    box(m, fx, Yt - 0.5, fz, Q.ux, Q.uz, PW * 2 + 0.6, 0.5, PF + 0.3 - dBack, marble, KIND.TRIM);
    addCollider(colliders, rectRing(Q, -PW - 0.3, PW + 0.3, dBack, PF + 0.3), Yt);
    // the mapped wings are not quite symmetric: where one stands back from the slab's
    // side, carry the floor out to its face
    for (const ls of [-1, 1]) {
      const e = wingEdge(sg * ls, sg * (PF - 0.5), PW + 0.3);
      if (e == null || e < PW + 0.32) continue;
      let d0 = PF - 0.5; // back only as far as the wing runs (not over a court)
      while (d0 - 0.25 > dBack && wingEdge(sg * ls, sg * (d0 - 0.25), PW + 0.3) != null) d0 -= 0.25;
      if (d0 - 0.25 <= dBack) d0 = dBack;
      const [gx, gz] = Q(ls * (PW + 0.25 + e + 0.05) / 2, (d0 + PF + 0.3) / 2);
      box(m, gx, Yt - 0.5, gz, Q.ux, Q.uz, e + 0.05 - (PW + 0.25), 0.5, PF + 0.3 - d0, marble, KIND.TRIM);
      addCollider(colliders, rectRing(Q, Math.min(ls * (PW + 0.25), ls * (e + 0.05)), Math.max(ls * (PW + 0.25), ls * (e + 0.05)), d0, PF + 0.3), Yt);
    }
    // six Corinthian columns across the front, returns two deep at the sides
    const cr = 0.46;
    const colAt = (s, d) => {
      const [x, z] = Q(s, d);
      corinthian(m, x, z, Yt, Ytop, cr, white);
      addCollider(colliders, circleRing(x, z, cr + 0.05, 8), Ytop);
    };
    const front = PF - 0.65;
    for (let k = 0; k < 6; k++) colAt(-PW + 0.65 + (k * (PW * 2 - 1.3)) / 5, front);
    // side returns two deep on the south ("ten columns ... projects three bays", HSR p. 277);
    // the north portico is "only one bay deep" (HSR p. 280): front row only
    if (sg === 1) for (const s of [-PW + 0.65, PW - 0.65]) for (const d of [front - 2.9, front - 5.6]) {
      if (Math.hypot(s, d) > R + 0.7) colAt(s, d);
    }
    // entablature: architrave, frieze, cornice
    const [ex, ez] = Q(0, (dBack + PF) / 2);
    box(m, ex, Ytop, ez, Q.ux, Q.uz, PW * 2, Ec - Ytop - 0.4, PF - dBack, white, KIND.TRIM);
    const [kx, kz] = Q(0, (dBack + PF + 0.35) / 2);
    box(m, kx, Ec - 0.4, kz, Q.ux, Q.uz, PW * 2 + 0.7, 0.4, PF + 0.35 - dBack, white, KIND.TRIM);
    // ceiling of the portico and the underside of the cornice overhang
    underside(m, ex, Ytop - 0.005, ez, Q.ux, Q.uz, PW * 2, PF - dBack);
    underside(m, kx, Ec - 0.4, kz, Q.ux, Q.uz, PW * 2 + 0.7, PF + 0.35 - dBack);
    // soffit band under the architrave between the column rows is the box underside
    pediment(m, Q, Ec, PW + 0.35, PF + 0.35, dBack, pedRise, 1, { over: 0.4 });
    // the clock in the south pediment
    if (sg === 1) {
      const [ox, oz] = Q(0, PF + 0.38);
      const n = [Q.fx, 0, Q.fz], yc = Ec + 1.25, segs = 20;
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
        const pt = (a, rr, dd = 0) => [ox + Q.ux * Math.cos(a) * rr + Q.fx * dd, yc + Math.sin(a) * rr, oz + Q.uz * Math.cos(a) * rr + Q.fz * dd];
        ntri(m, pt(a0, 0.62), pt(a1, 0.62), pt(0, 0), n, clockDark, KIND.TRIM);
        ntri(m, pt(a0, 0.5, 0.01), pt(a1, 0.5, 0.01), pt(0, 0, 0.01), n, clockFace, KIND.TRIM);
      }
      // hands
      const hand = (a, len, w) => {
        const pt = (rr, ww) => [ox + Q.ux * (Math.cos(a) * rr - Math.sin(a) * ww) + Q.fx * 0.02, yc + Math.sin(a) * rr + Math.cos(a) * ww, oz + Q.uz * (Math.cos(a) * rr - Math.sin(a) * ww) + Q.fz * 0.02];
        ntri(m, pt(0, -w), pt(len, 0), pt(0, w), n, clockDark, KIND.TRIM);
      };
      hand(Math.PI / 2, 0.42, 0.035);
      hand(Math.PI / 2 - 1.9, 0.3, 0.045);
    }
    // grand stairs down to the ground. The north side falls ~4.5 m more than the Lawn
    // side, so there it is two flights: marble to a landing, then a lower flight between
    // box hedges down to the brick plaza.
    const gFoot = terrain.heightAt(...Q(0, PF + 8));
    if (sg === -1 && Yt - gFoot > 5.5) {
      // North (HSR p. 293): marble flight between cheek walls, 6.5" risers and 1'1" treads,
      // to a brick landing (lidar: 1.1 m below Y0, ending ~27 m out), then sixteen risers
      // down to the intermediate terrace.
      const yLand = Y0 - 1.1;
      const d1 = stairs(m, colliders, terrain, Q, PW + 0.3, PF + 0.3, Yt, { yFoot: yLand, tread: 0.33, maxRise: 0.165,
        edge: (ls) => wingEdge(sg * ls, sg * (PF + 0.8), PW + 0.3) });
      const dl0 = d1, dl1 = d1 + 3;
      const [lx, lz] = Q(0, (dl0 + dl1) / 2);
      const gl = Math.min(terrain.heightAt(lx, lz), yLand) - 0.8;
      box(m, lx, gl, lz, Q.ux, Q.uz, PW * 2 + 1.5, yLand - gl, dl1 - dl0, marble, KIND.TRIM);
      addCollider(colliders, rectRing(Q, -PW - 0.75, PW + 0.75, dl0, dl1), yLand);
      const lowHalf = PW - 1.2;
      const d2 = stairs(m, colliders, terrain, Q, lowHalf, dl1, yLand, { cheekW: 0.5, risers: 16, tread: 0.33 });
      for (const sg of [-1, 1]) {
        const a = Q(sg * (lowHalf + 1.2), dl1 + 0.3), b = Q(sg * (lowHalf + 1.2), d2 + 0.5);
        hedge(m, terrain, a[0], a[1], b[0], b[1], 1.0, 1.0);
      }
    } else {
      // South (HSR p. 277): fifteen marble risers down to the sidewalk; the cheek walls on
      // the Jefferson drawings "were never constructed"
      const foot = {};
      const dEnd = stairs(m, colliders, terrain, Q, PW + 0.3, PF + 0.3, Yt, sg === 1 ? { risers: 15, cheeks: false, tread: 0.33, flatFoot: true, out: foot } : {});
      if (sg === 1) {
        // the brick walk at the foot of the steps (Constantine Path runs across it): level
        // level the ground a little beyond the pad (the DEM is a 2 m grid) and pave it
        const w = PW + 2.5, dep = 3.2, [ax, az] = Q(0, dEnd + dep / 2);
        terrain.flattenRect(ax, az, Q.ux, Q.uz, w + 1.2, dep / 2 + 1.2, foot.gF);
        opts.groundMap?.pave(rectRing(Q, -w, w, dEnd - 0.2, dEnd + dep));
      }
    }
  }

  for (const wingRing of wingRings) {
    const tm = (x, z) => bucket(x, z);
    const s = Math.sign(ringArea(wingRing)) || 1;
    const [tx, tz] = centroidOf(wingRing);
    const mT = tm(tx, tz);
    const y0 = (x, z) => Math.min(terrain.heightAt(x, z) - 0.8, Yt - 0.5);
    // ---- what is solid and what is open (HSR 2022 pp. 285-290, 306-308) ----
    // Each C-shaped wing is a south wing (Jefferson's gymnasium, nine bays), a Stanford White
    // colonnade (eight bays, Tuscan columns, open both sides) and a north wing. Open under the
    // walk: the south wing's inner end bay (a passage from the steps beside the portico stair
    // through to the court, "arched openings in each wall"), the outer end bays of both wings
    // and the colonnade between them: one covered walk from the Lawn side to University Ave.
    const sd = toSD(wingRing);
    const south = lawnFace(wingRing, sdOf);
    const sg = Math.sign(centroidOf(sd)[0]) || 1;
    const atS = crossings(sd, 1, 0), atD = crossings(sd, 0, sg * 20); // s where d = 0; d where |s| = 20
    const solids = [], covered = [];
    let cuts = [];
    if (south && atS.length >= 2 && atD.length >= 4) {
      const { sIn, sOut, dAt } = south;
      const dCN = Math.max(...atD.filter((v) => v < 0)), dCS = Math.min(...atD.filter((v) => v > 0));
      // the colonnade's court-side line is not quite parallel to the axis: cut at its
      // innermost point so no sliver of wall is left standing along it
      let sCol = Infinity;
      for (let dv = dCN + 0.5; dv < dCS - 0.5; dv += 0.5) for (const v of crossings(sd, 1, dv)) if (Math.abs(v) > 15) sCol = Math.min(sCol, Math.abs(v));
      sCol -= 0.05;
      const sEdge = Math.max(...atS.map(Math.abs));
      const dN = Math.min(...atD), dS = Math.max(...atD);
      const sCut = sIn + (sOut - sIn) / 9; // the inner end bay
      const span = (lo, hi) => (sg > 0 ? [lo, hi] : [-hi, -lo]);
      const piece = (sr, d0, d1) => { const r = clipBox(sd, ...span(...sr), d0, d1); return r && fromSD(r); };
      solids.push(piece([sCut, sCol], 0, Infinity), piece([-Infinity, sCol], -Infinity, 0));
      const inner = piece([-Infinity, sCut], 0, Infinity), outerStrip = piece([sCol, Infinity], -Infinity, Infinity);
      if (inner) covered.push(inner);
      if (outerStrip) covered.push(outerStrip);
      const yC = Yt - 1.0; // ceiling: HSR colonnade 11'7", archways 10'6" above the paving
      const S = (v) => sg * v;
      // inner passage: arches to the Lawn-side steps and to the court; blind wall on the stair side
      arcade(mT, colliders, terrain, toXZ, [S(sIn), dAt(S(sIn))], [S(sCut), dAt(S(sCut))], 1, yC);
      arcade(mT, colliders, terrain, toXZ, [S(sIn), dCS], [S(sCut), dCS], 1, yC);
      { const [x, z] = toXZ(S(sIn + 0.15), (dCS + dAt(S(sIn))) / 2), g = terrain.heightAt(x, z) - 0.6;
        box(mT, x, g, z, AX[0], AX[1], dAt(S(sIn)) - dCS, yC - g, 0.3, brick, KIND.BRICK); }
      addCollider(colliders, sdRect(toXZ, S(sIn), S(sIn + 0.3), dCS, dAt(S(sIn))), yC);
      // outer bays: three arches along the outside, one at the end, a connecting archway
      for (const [d0, d1, dEnd] of [[dCS, dS, dAt(S(sEdge - 0.5))], [dN, dCN, dN]]) {
        arcade(mT, colliders, terrain, toXZ, [S(sEdge), d0], [S(sEdge), d1], 3, yC);
        arcade(mT, colliders, terrain, toXZ, [S(sCol), dEnd], [S(sEdge), dEnd], 1, yC);
        arcade(mT, colliders, terrain, toXZ, [S(sCol), d0 === dCS ? dCS : dCN], [S(sEdge), d0 === dCS ? dCS : dCN], 1, yC);
      }
      // the colonnade: eight bays of Tuscan columns on both sides, white marble soffit above
      const yCol = yC - 0.35;
      for (const sv of [sCol + 0.3, sEdge - 0.3]) {
        for (let k = 1; k < 8; k++) {
          const [x, z] = toXZ(S(sv), dCN + ((dCS - dCN) * k) / 8), g = terrain.heightAt(x, z);
          column(mT, x, z, g - 0.05, yCol, 0.2, white, AX[0], AX[1]);
          addCollider(colliders, sdRect(toXZ, S(sv - 0.22), S(sv + 0.22), dCN + ((dCS - dCN) * k) / 8 - 0.22, dCN + ((dCS - dCN) * k) / 8 + 0.22), yCol);
        }
        const [bx, bz] = toXZ(S(sv), (dCN + dCS) / 2);
        box(mT, bx, yCol, bz, AX[0], AX[1], dCS - dCN, Yt - 0.22 - yCol, 0.68, white, KIND.TRIM);
      }
      for (const cov of covered) {
        cap(mT, cov, yC, white, KIND.TRIM, -1);
        walls(mT, cov, yC, Yt - 0.22, brick, KIND.BRICK, Y0, Yt - 0.22 - Y0, 20);
        colliders.push({ p: cov, h: Yt + 0.02, y0: yC, ...bbOf(cov) });
        opts.groundMap?.pave(cov); // herringbone brick paving (HSR)
      }
      // Lawn face: seven lunettes over a white base between the open end bays
      const bw = (sCol - sCut) / 7;
      for (let k = 0; k < 7; k++) lunette(mT, toXZ, S(sCut + (k + 0.5) * bw), dAt, terrain);
      const sm = S((sCut + sCol) / 2), [bx, bz] = toXZ(sm, dAt(sm) + 0.02);
      box(mT, bx, terrain.heightAt(bx, bz) - 0.4, bz, SD[0], SD[1], sCol - sCut - 0.6, 0.85, 0.12, baseWhite, KIND.TRIM);
      for (const c of covered) {
        const cope = offsetRing(c, 0.1, Math.sign(ringArea(c)) || 1);
        walls(mT, cope, Yt - 0.22, Yt + 0.02, white, KIND.TRIM, Y0, 0, 20);
        strip(mT, c, cope, Yt - 0.22, white, KIND.TRIM, -1);
        cap(mT, cope, Yt + 0.02, walk, KIND.FLAT_ROOF, 1);
      }
      cuts = [sCut, sCol];
      // the sunken garden court, paved since the 2012-16 renovation: brick throughout, a
      // band along the walls edged in light stone, the field inside it a darker brick
      // (no lawn: the basemap's turf patches here predate the paving)
      if (opts.groundMap) {
        const sIn0 = 0, band = 2.4, edge = 0.3;
        const rect = (s0, s1, d0, d1, col) => {
          const [a, b] = sg > 0 ? [s0, s1] : [-s1, -s0];
          opts.groundMap.pave(sdRect(toXZ, a, b, d0, d1), col);
        };
        rect(sIn0, sCol, dCN, dCS);
        const i0 = R + 1.2, i1 = sCol - band, j0 = dCN + band, j1 = dCS - band;
        rect(i0, i1, j0, j1, '#cdc6b6'); // stone edging
        rect(i0 + edge, i1 - edge, j0 + edge, j1 - edge, '#7d4536');
      }
    } else solids.push(wingRing);
    const onCut = (ax, az, bx, bz) => cuts.some((c) => Math.abs(Math.abs(sdOf(ax, az)[0]) - c) < 0.05 && Math.abs(Math.abs(sdOf(bx, bz)[0]) - c) < 0.05);
    // walls: the Lawn face's openings are geometry; the court faces carry the tall arched
    // windows (HSR p. 285: 6/6 sash with fanlights); so does the University Avenue side
    const tall = (ax, az, bx, bz) => {
      if (onCut(ax, az, bx, bz)) return KIND.BRICK;
      const [ms, md] = sdOf((ax + bx) / 2, (az + bz) / 2);
      if (south && md > 14 && Math.abs(ms) < Math.abs(south.sOut) + 0.5) return KIND.BRICK;
      if (Math.abs(md) < 14) return KIND.TERRACE_TALL; // court side
      return terrain.heightAt((ax + bx) / 2, (az + bz) / 2) < Y0 - 1.8 ? KIND.TERRACE_TALL : KIND.TERRACE;
    };
    for (const terrace of solids.filter(Boolean)) {
      const st = Math.sign(ringArea(terrace)) || 1;
      walls(mT, terrace, y0, Yt - 0.22, brick, KIND.TERRACE, Y0, Yt - 0.22 - Y0, 20, tall);
      const cope = offsetRing(terrace, 0.1, st);
      walls(mT, cope, Yt - 0.22, Yt + 0.02, white, KIND.TRIM, Y0, 0, 20);
      strip(mT, terrace, cope, Yt - 0.22, white, KIND.TRIM, -1);
      cap(mT, cope, Yt + 0.02, walk, KIND.FLAT_ROOF, 1);
      addCollider(colliders, terrace, Yt + 0.02);
      // clipped box hedge along the foot of the north (University Avenue) terrace walls
      for (let i = 0, nT = terrace.length / 2; i < nT; i++) {
        const j = (i + 1) % nT;
        const [enx, enz] = edgeNormal(terrace, i, j, st);
        if (-(enx * AX[0] + enz * AX[1]) < 0.7) continue;
        const ax = terrace[i * 2] + enx * 1.1, az = terrace[i * 2 + 1] + enz * 1.1;
        const bx = terrace[j * 2] + enx * 1.1, bz = terrace[j * 2 + 1] + enz * 1.1;
        // leave the stair opening clear, and keep out of the garden courts
        const mid = (x, z) => Math.abs((x - cx) * SD[0] + (z - cz) * SD[1]);
        if (mid((ax + bx) / 2, (az + bz) / 2) < PW + 2) continue;
        if (outer && pointInRing((ax + bx) / 2 + enx * 2, (az + bz) / 2 + enz * 2, outer)) continue;
        hedge(tm((ax + bx) / 2, (az + bz) / 2), terrain, ax, az, bx, bz, 1.2, 1.0);
      }
    }
    // balustrade, inset from the edge, wherever the walk's edge drops away: not where it
    // runs flush into a portico floor, over the stairs, or into the drum
    const inner = offsetRing(wingRing, -0.25, s); // (the passages are under the walk)
    const n = inner.length / 2;
    const skip = (x, z, nx, nz) => {
      if (Math.hypot(x - cx, z - cz) < R + 0.1) return true;
      // what lies just beyond the edge
      const [so, dO] = sdOf(x + nx * 0.6, z + nz * 0.6);
      if (Math.hypot(so, dO) < R) return true;
      const { PF: pf, PW: pw } = PORTICO[Math.sign(dO) || 1];
      // over the stairs (they carry their own cheeks and rails; the north cheeks stand
      // proud of the flight, the south flight has none)
      if (Math.abs(dO) > pf) return Math.abs(so) < (dO > 0 ? pw + 0.55 : pw + 1.2);
      // onto the portico floor, level with the walk
      return Math.abs(so) < pw + 0.35;
    };
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = inner[i * 2], az = inner[i * 2 + 1], bx = inner[j * 2], bz = inner[j * 2 + 1];
      const L = Math.hypot(bx - ax, bz - az);
      const [nx, nz] = edgeNormal(inner, i, j, s);
      // split edges finely so each rail stops where the edge stops dropping away
      const parts = Math.max(1, Math.ceil(L / 0.25));
      let runStart = null;
      for (let k = 0; k <= parts; k++) {
        const t = k / parts, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
        const ok = k < parts ? !skip(ax + (bx - ax) * (t + 0.5 / parts), az + (bz - az) * (t + 0.5 / parts), nx, nz) : false;
        if (ok && runStart === null) runStart = [x, z];
        if (!ok && runStart !== null) {
          balustrade(tm(x, z), runStart[0], runStart[1], x, z, Yt + 0.02, 0.85, colliders); // HSR: 2'9.5"
          runStart = null;
        }
      }
    }
    // where the south wing stops short of the drum, the portico floor's side drops straight
    // into the court: rail it, joining the court-side balustrade
    const near = [];
    for (let i = 0; i < wingRing.length; i += 2) { const [vs, vd] = sdOf(wingRing[i], wingRing[i + 1]); if (vd > 0) near.push([Math.hypot(vs, vd), vs, vd]); }
    near.sort((p, q) => p[0] - q[0]);
    if (near.length && near[0][0] > R + 0.9) {
      const [, vs, vd] = near[0], sgn = Math.sign(vs), x = sgn * (PW + 0.1), dl = vd + 0.25;
      // close the slot under the portico floor between its side, the drum and the wing: a
      // brick pier up to the slab's underside (the floor above stays the portico's marble)
      const sA = sgn * (PW - 0.6), sB = sgn * Math.min(Math.abs(vs), PW + 0.27), dA = Math.sqrt(R * R - PW * PW) - 0.6;
      const ring = sdRect(toXZ, Math.min(sA, sB), Math.max(sA, sB), dA, vd + 0.05);
      walls(mT, ring, y0, Yt - 0.5, brick, KIND.BRICK, Y0, Yt - 0.5 - Y0, 20);
      // one rail along the floor's edge from the drum, turning to meet the court balustrade
      const A = toXZ(x, Math.sqrt(R * R - x * x) - 0.1), B = toXZ(x, dl), Cc = toXZ(vs + sgn * 0.25, dl);
      balustrade(mT, ...A, ...B, Yt + 0.02, 0.85, colliders);
      balustrade(mT, ...B, ...Cc, Yt + 0.02, 0.85, colliders);
    }
  }
  // where the walks and portico floors meet the round drum their straight edges leave
  // slivers open: a narrow paved collar around the drum, only where there is floor
  const onFloor = (x, z) => {
    const sv = (x - cx) * SD[0] + (z - cz) * SD[1], dv = (x - cx) * AX[0] + (z - cz) * AX[1];
    if (Math.abs(sv) < PORTICO[Math.sign(dv) || 1].PW + 0.3) return marble;
    return wingRings.some((r) => pointInRing(x, z, r)) ? walk : null;
  };
  const NC = 160, r0 = R - 0.1, r1 = R + 1.0;
  for (let i = 0; i < NC; i++) {
    const a0 = (i / NC) * Math.PI * 2, a1 = ((i + 1) / NC) * Math.PI * 2, am = (a0 + a1) / 2;
    let col = null;
    for (const rr of [R + 0.3, R + 0.7, R + 1.1]) col = col || onFloor(cx + Math.cos(am) * rr, cz + Math.sin(am) * rr);
    for (const aa of [a0, a1]) col = col || onFloor(cx + Math.cos(aa) * (R + 0.5), cz + Math.sin(aa) * (R + 0.5));
    if (!col) continue;
    const q = [cx + Math.cos(a0) * r0, cz + Math.sin(a0) * r0, cx + Math.cos(a0) * r1, cz + Math.sin(a0) * r1,
      cx + Math.cos(a1) * r1, cz + Math.sin(a1) * r1, cx + Math.cos(a1) * r0, cz + Math.sin(a1) * r0];
    cap(m, q, Yt + 0.01, col, col === walk ? KIND.FLAT_ROOF : KIND.TRIM, 1);
    addCollider(colliders, q, Yt + 0.02);
  }
  return { top: Yd, floor: Yt };
}

// ------------------------------------------------------------------ Rotunda terrace wings
const dtri = (m, a, b, c, n, col, kind, e = 0, t = 0) => ntri(m, a, b, c, n, col, kind, e, t); // (Mesher.tri orients by normal)
const baseWhite = new THREE.Color('#e4dfd3');
const archBrick = new THREE.Color(BRICKS[2] ?? BRICKS[1]).multiplyScalar(0.9);

/** The wing's Lawn-facing face: its |side| extent and a lookup of its along-axis position. */
function lawnFace(ring, sdOf) {
  const n = ring.length / 2, edges = [];
  let sIn = Infinity, sOut = -Infinity, sg = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [s0, d0] = sdOf(ring[i * 2], ring[i * 2 + 1]), [s1, d1] = sdOf(ring[j * 2], ring[j * 2 + 1]);
    if (Math.min(d0, d1) < 15 || Math.abs(d1 - d0) > 1.0 || Math.abs(s1 - s0) < 1) continue;
    edges.push([s0, d0, s1, d1]);
    sIn = Math.min(sIn, Math.abs(s0), Math.abs(s1)); sOut = Math.max(sOut, Math.abs(s0), Math.abs(s1));
    sg = Math.sign(s0 + s1);
  }
  if (!edges.length || sOut - sIn < 15) return null;
  const dAt = (sv) => {
    for (const [s0, d0, s1, d1] of edges) if ((sv - s0) * (sv - s1) <= 0) return d0 + ((sv - s0) / (s1 - s0)) * (d1 - d0);
    return edges[0][1];
  };
  return { sIn, sOut, sg, dAt };
}

/** A glazed lunette on the Lawn face: half-round fanlight on the white base, brick arch. */
function lunette(m, toXZ, sc, dAt, terrain) {
  const dF = dAt(sc) + 0.03, [gx, gz] = toXZ(sc, dF), yc = terrain.heightAt(gx, gz) + 0.45, r = 0.98, segs = 14;
  const nrm = (() => { const [ax, az] = toXZ(0, 1), [ox, oz] = toXZ(0, 0); return [ax - ox, 0, az - oz]; })();
  const pt = (a, rr, lift = 0) => { const [x, z] = toXZ(sc + Math.cos(a) * rr, dF + lift); return [x, yc + Math.sin(a) * rr, z]; };
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI, a1 = ((i + 1) / segs) * Math.PI;
    dtri(m, pt(a1, r), pt(a0, r), pt(0, 0), nrm, glassCol, KIND.TRIM);
    for (const [r0, r1, col, lift] of [[r, r + 0.12, white, 0.01], [r + 0.12, r + 0.42, archBrick, 0]]) {
      dtri(m, pt(a1, r0, lift), pt(a0, r0, lift), pt(a0, r1, lift), nrm, col, KIND.TRIM);
      dtri(m, pt(a1, r0, lift), pt(a0, r1, lift), pt(a1, r1, lift), nrm, col, KIND.TRIM);
    }
  }
  // radiating muntins and the sill bar
  for (let k = 1; k < 6; k++) {
    const a = (k / 6) * Math.PI, w = 0.025;
    const p0 = pt(a + w / 0.2, 0.2, 0.01), p1 = pt(a - w / 0.2, 0.2, 0.01), p2 = pt(a - w / r, r, 0.01), p3 = pt(a + w / r, r, 0.01);
    dtri(m, p0, p1, p2, nrm, white, KIND.TRIM); dtri(m, p0, p2, p3, nrm, white, KIND.TRIM);
  }
  const [sx, sz] = toXZ(sc, dF);
  box(m, sx, yc - 0.06, sz, ...(() => { const [ax, az] = toXZ(1, 0), [ox, oz] = toXZ(0, 0); return [ax - ox, az - oz]; })(), r * 2 + 0.3, 0.08, 0.1, white, KIND.TRIM);
}

/** Ring (x, z) -> ring (s, d) in the Lawn frame, and back. */
function toSD(ring) {
  const o = [];
  for (let i = 0; i < ring.length; i += 2) {
    const x = ring[i] - ROTUNDA.x, z = ring[i + 1] - ROTUNDA.z;
    o.push(x * SD[0] + z * SD[1], x * AX[0] + z * AX[1]);
  }
  return o;
}
function fromSD(r) {
  const o = [];
  for (let i = 0; i < r.length; i += 2) o.push(ROTUNDA.x + SD[0] * r[i] + AX[0] * r[i + 1], ROTUNDA.z + SD[1] * r[i] + AX[1] * r[i + 1]);
  return o;
}
/** Where the ring crosses the line (axis 0: s, 1: d) = v: the other coordinate, sorted. */
function crossings(r, axis, v) {
  const o = [], n = r.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, a = r[i * 2 + axis], b = r[j * 2 + axis];
    if ((a - v) * (b - v) < 0) { const t = (v - a) / (b - a); o.push(r[i * 2 + 1 - axis] + (r[j * 2 + 1 - axis] - r[i * 2 + 1 - axis]) * t); }
  }
  return o.sort((p, q) => p - q);
}
/** Sutherland-Hodgman clip of a ring (s, d) to the box s0..s1 x d0..d1 (infinite = open). */
function clipBox(r, s0, s1, d0, d1) {
  let poly = [];
  for (let i = 0; i < r.length; i += 2) poly.push([r[i], r[i + 1]]);
  for (const [ax, v, k] of [[0, s0, 1], [0, s1, -1], [1, d0, 1], [1, d1, -1]]) {
    if (!Number.isFinite(v)) continue;
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const A = poly[i], B = poly[(i + 1) % poly.length];
      const ia = (A[ax] - v) * k >= 0, ib = (B[ax] - v) * k >= 0;
      if (ia) out.push(A);
      if (ia !== ib) { const t = (v - A[ax]) / (B[ax] - A[ax]); out.push([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t]); }
    }
    poly = out.filter((p, i) => i === 0 || Math.hypot(p[0] - out[i - 1][0], p[1] - out[i - 1][1]) > 0.05);
    if (poly.length < 3) return null;
  }
  // a non-convex ring clipped this way can keep zero-width spikes along the cut line
  // (the clip walks out along it and back): drop collinear and back-tracking vertices
  for (let changed = true; changed && poly.length > 3; ) {
    changed = false;
    for (let i = 0; i < poly.length; i++) {
      const A = poly[(i + poly.length - 1) % poly.length], B = poly[i], C = poly[(i + 1) % poly.length];
      const ux = B[0] - A[0], uz = B[1] - A[1], vx = C[0] - B[0], vz = C[1] - B[1];
      if (Math.abs(ux * vz - uz * vx) < 0.02 * (Math.hypot(ux, uz) + Math.hypot(vx, vz))) { poly.splice(i, 1); changed = true; break; }
    }
  }
  return Math.abs(ringArea(poly.flat())) > 1 ? poly.flat() : null;
}
const sdRect = (toXZ, s0, s1, d0, d1) => [...toXZ(s0, d0), ...toXZ(s1, d0), ...toXZ(s1, d1), ...toXZ(s0, d1)];

/**
 * `n` round arches in a row from A to B (Lawn-frame s, d points) under a ceiling at yC:
 * brick piers at the ends and between, Flemish-bond spandrels on both faces, the soffit
 * of each arch, and solid piers for collision. The faces are 0.36 m apart (a brick wall).
 */
function arcade(m, colliders, terrain, toXZ, A, B, n, yC) {
  const L = Math.hypot(B[0] - A[0], B[1] - A[1]), us = (B[0] - A[0]) / L, ud = (B[1] - A[1]) / L;
  const pier = 0.55, t = 0.18, segs = 10;
  const along = (u, off, y) => { const [x, z] = toXZ(A[0] + us * u - ud * off, A[1] + ud * u + us * off); return [x, y, z]; };
  const nrm = (off) => { const [ax, az] = toXZ(-ud * off, us * off), [ox, oz] = toXZ(0, 0); return [ax - ox, 0, az - oz]; };
  const [mx, mz] = toXZ((A[0] + B[0]) / 2, (A[1] + B[1]) / 2), g = terrain.heightAt(mx, mz);
  const bayL = L / n;
  for (let k = 0; k <= n; k++) {
    const u = Math.min(L - pier / 2, Math.max(pier / 2, k * bayL));
    const [px, , pz] = along(u, 0, 0), gp = terrain.heightAt(px, pz) - 0.5;
    const [ux, uz] = (() => { const [ax, az] = toXZ(us, ud), [ox, oz] = toXZ(0, 0); return [ax - ox, az - oz]; })();
    box(m, px, gp, pz, ux, uz, pier, yC - gp, t * 2, brick, KIND.BRICK);
    const [p0x, , p0z] = along(u - pier / 2, -t, 0), [p1x, , p1z] = along(u + pier / 2, -t, 0), [p2x, , p2z] = along(u + pier / 2, t, 0), [p3x, , p3z] = along(u - pier / 2, t, 0);
    addCollider(colliders, [p0x, p0z, p1x, p1z, p2x, p2z, p3x, p3z], yC);
  }
  for (let k = 0; k < n; k++) {
    const u0 = k * bayL + (k === 0 ? pier : pier / 2), u1 = (k + 1) * bayL - (k === n - 1 ? pier : pier / 2);
    const r = (u1 - u0) / 2, uc = (u0 + u1) / 2, yS = Math.max(g + 1.6, yC - 0.25 - r);
    for (const off of [-t, t]) {
      const nn = nrm(Math.sign(off));
      const arc = (a) => along(uc + Math.cos(a) * r, off, yS + Math.sin(a) * r);
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI, a1 = ((i + 1) / segs) * Math.PI;
        const corner = Math.cos((a0 + a1) / 2) > 0 ? along(u1, off, yC) : along(u0, off, yC);
        dtri(m, corner, arc(a1), arc(a0), nn, brick, KIND.PLAIN);
      }
      dtri(m, along(u0, off, yC), along(u1, off, yC), arc(Math.PI / 2), nn, brick, KIND.PLAIN);
      // jambs between spring and floor are the piers; white keystone-less arch band
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI, a1 = ((i + 1) / segs) * Math.PI;
        const q = (a, rr) => along(uc + Math.cos(a) * rr, off * 1.03, yS + Math.sin(a) * rr);
        dtri(m, q(a0, r), q(a1, r), q(a1, r + 0.16), nn, white, KIND.TRIM);
        dtri(m, q(a0, r), q(a1, r + 0.16), q(a0, r + 0.16), nn, white, KIND.TRIM);
      }
    }
    // the arch soffit (intrados), facing down/in
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI, a1 = ((i + 1) / segs) * Math.PI, am = (a0 + a1) / 2;
      const p = (a, off) => along(uc + Math.cos(a) * r, off, yS + Math.sin(a) * r);
      const [cx0, , cz0] = along(uc, 0, 0), [qx, , qz] = along(uc + Math.cos(am), 0, 0);
      const nn = [-(qx - cx0), -Math.sin(am), -(qz - cz0)];
      dtri(m, p(a0, -t), p(a1, -t), p(a1, t), nn, brick, KIND.PLAIN);
      dtri(m, p(a0, -t), p(a1, t), p(a0, t), nn, brick, KIND.PLAIN);
    }
    // the open bay between piers stays clear below the arch (ceiling collider covers above)
  }
}

/** Chinese-Chippendale railing between side offsets s0..s1 at depth d, standing on y. */
function chineseRail(m, P, s0, s1, d, y) {
  const w = s1 - s0;
  if (w < 0.3) return;
  const [rx, rz] = P((s0 + s1) / 2, d);
  box(m, rx, y + 0.86, rz, P.ux, P.uz, w, 0.07, 0.09, white, KIND.TRIM);
  box(m, rx, y + 0.06, rz, P.ux, P.uz, w, 0.06, 0.08, white, KIND.TRIM);
  const bays = Math.max(1, Math.round(w / 1.3)), bw = w / bays;
  for (let q = 0; q <= bays; q++) { const [px, pz] = P(s0 + q * bw, d); box(m, px, y, pz, P.ux, P.uz, 0.09, 0.93, 0.09, white, KIND.TRIM); }
  for (let q = 0; q < bays; q++) {
    for (let dd = 0; dd < 6; dd++) {
      const tq = (dd + 0.5) / 6;
      const [px, pz] = P(s0 + q * bw + tq * bw, d);
      box(m, px, y + 0.12 + Math.abs(tq - 0.5) * 2 * 0.62, pz, P.ux, P.uz, bw / 6 + 0.02, 0.045, 0.045, white, KIND.TRIM);
      box(m, px, y + 0.76 - Math.abs(tq - 0.5) * 2 * 0.62, pz, P.ux, P.uz, bw / 6 + 0.02, 0.045, 0.045, white, KIND.TRIM);
    }
  }
}

// ------------------------------------------------------------------ porticos
/**
 * Temple-front portico on the polygon edge facing `face` (unit x, z).
 * @param E      eave height of the building (absolute)
 * @param opts   { cols, twoStorey, depth, widthFrac, roof }
 */
export function templeFront(bucket, terrain, colliders, poly, E, face, opts = {}) {
  const s = Math.sign(ringArea(poly)) || 1;
  const n = poly.length / 2;
  // Facade edges facing `face`, grouped by how far forward they sit (collinear pieces of
  // one facade merge). The portico goes on the most forward facade at least 6 m wide,
  // e.g. Old Cabell's projecting central bay rather than its wings.
  const tx = -face[1], tz = face[0];
  const groups = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ax = poly[i * 2], az = poly[i * 2 + 1], bx = poly[j * 2], bz = poly[j * 2 + 1];
    const L = Math.hypot(bx - ax, bz - az);
    if (L < 0.5) continue;
    const [nx, nz] = edgeNormal(poly, i, j, s);
    if (nx * face[0] + nz * face[1] < 0.8) continue;
    const fwd = ((ax + bx) / 2) * face[0] + ((az + bz) / 2) * face[1];
    const t0 = Math.min(ax * tx + az * tz, bx * tx + bz * tz), t1 = Math.max(ax * tx + az * tz, bx * tx + bz * tz);
    let g = groups.find((q) => Math.abs(q.fwd - fwd) < 0.8 && t0 < q.t1 + 3 && t1 > q.t0 - 3);
    if (!g) groups.push((g = { fwd, t0, t1, len: 0, maxL: 0 }));
    g.t0 = Math.min(g.t0, t0); g.t1 = Math.max(g.t1, t1); g.len += L;
    if (L > g.maxL) { g.maxL = L; g.nx = nx; g.nz = nz; g.et0 = t0; g.et1 = t1; }
  }
  const wide = groups.filter((g) => g.t1 - g.t0 >= 6);
  let best = (wide.length ? wide : groups).sort((a, b) => b.fwd - a.fwd)[0];
  // edgeOnly: the band spans the longest straight edge only, not a notch beside it
  if (best && opts.edgeOnly) best = { ...best, t0: best.et0, t1: best.et1 };
  if (!best) { console.warn('[uvasim] no portico edge for', opts.name); return false; }
  if (opts.minWidth && best.t1 - best.t0 < opts.minWidth) return false; // e.g. a dorm row's short connector
  // alignToEdge: square the band to the facade's own longest edge, not to `face` (a 35 m
  // dormitory row a degree off the Lawn axis would otherwise leave its outline)
  if (opts.alignToEdge && Math.hypot(best.nx - face[0], best.nz - face[1]) > 1e-4) {
    return templeFront(bucket, terrain, colliders, poly, E, [best.nx, best.nz], { ...opts, alignToEdge: false, edgeOnly: true });
  }
  const L = best.t1 - best.t0, tm = (best.t0 + best.t1) / 2;
  const nx = face[0], nz = face[1];
  // within: the footprint already contains the portico (GIS footprints trace the roof
  // line), so it stands in the front band of the footprint instead of in front of it
  const fwd0 = opts.within ? best.fwd - (opts.depth ?? 3.6) : best.fwd;
  const ax = tx * best.t0 + nx * fwd0, az = tz * best.t0 + nz * fwd0;
  const bx = tx * best.t1 + nx * fwd0, bz = tz * best.t1 + nz * fwd0;
  const mx = (ax + bx) / 2, mz = (az + bz) / 2;
  const P = frame(mx, mz, nx, nz);
  const m = bucket(mx, mz);
  const cols = opts.cols ?? 4;
  const half = opts.within ? (L * (opts.widthFrac ?? 0.96)) / 2 : Math.min(L * (opts.widthFrac ?? 0.6), cols * 2.7) / 2;
  const D = opts.depth ?? 3.6;
  const g = Math.max(terrain.heightAt(...P(0, D)), terrain.heightAt(...P(-half, D)), terrain.heightAt(...P(half, D)));
  const type = opts.type ?? 'temple';
  // Column order: only a Corinthian capital is modelled; Doric and Ionic use the plain
  // Tuscan column, which is much closer to either than an acanthus bell.
  const order = (x, z, y0, y1, r) => (opts.order === 'corinthian' || !opts.order ? corinthian(m, x, z, y0, y1, r, white, P.ux, P.uz) : column(m, x, z, y0, y1, r, white, P.ux, P.uz));

  // ---- one-storey Lawn colonnade (or arcade) running across the front band ----
  // Pavilions VI, VIII and IX have no temple portico: the Tuscan colonnade passes in front,
  // a railed walkway on its roof. VII has a brick arcade there, with its portico above.
  let floor = g + 0.54, Etop = E;
  if (type === 'colonnade' || type === 'arcade') {
    floor = g + 0.15;
    const slabTop = g + (opts.colonnadeH ?? 3.3);
    const front = D - 0.65; // the FM outline is the roof edge: slab and columns stay inside it
    COVERED.push(rectRing(P, -half, half, 0, D)); // basemap stair flights in here are this walk's own steps
    if (type === 'colonnade') {
      const nc = Math.max(2, Math.round((half * 2) / 2.7) + 1);
      const cs = Array.from({ length: nc }, (_, k) => -half + 0.3 + (k * (half * 2 - 0.6)) / (nc - 1));
      // paved walk, bay by bay on the ground under each bay, so it steps down with the
      // Lawn's terraces (HALS VA-63: the colonnade walks are granolithic concrete)
      const dF = front + 0.4, bayY = [];
      for (let k = 0; k < nc - 1; k++) {
        const s0 = k === 0 ? -half : cs[k], s1 = k === nc - 2 ? half : cs[k + 1];
        let gHi = -Infinity, gLo = Infinity;
        for (const ss of [s0, s1]) for (const dd of [0.3, dF]) { const h = terrain.heightAt(...P(ss, dd)); gHi = Math.max(gHi, h); gLo = Math.min(gLo, h); }
        const fy = gHi + 0.12;
        bayY.push(fy);
        const [bx, bz] = P((s0 + s1) / 2, dF / 2);
        box(m, bx, gLo - 0.4, bz, P.ux, P.uz, s1 - s0, fy - gLo + 0.4, dF, walk, KIND.TRIM);
        addCollider(colliders, rectRing(P, s0, s1, 0, dF), fy);
      }
      for (let k = 0; k < nc; k++) {
        const [x, z] = P(cs[k], front);
        const base = Math.max(bayY[Math.max(0, k - 1)], bayY[Math.min(nc - 2, k)]);
        column(m, x, z, base, slabTop - 0.5, 0.24, white, P.ux, P.uz);
        addCollider(colliders, circleRing(x, z, 0.3, 8), slabTop - 0.5);
      }
    } else {
      // pier / bay / crown: measured Range arcade (opts from the factory); else Pavilion VII
      const pw = opts.pier ?? 0.9;
      const arches = opts.arches ?? (opts.bay ? Math.max(1, Math.round((half * 2 - pw) / opts.bay)) : 5);
      const span = (half * 2 - pw * (arches + 1)) / arches, r = span / 2;
      const crown = opts.crown != null ? floor + opts.crown : slabTop - 0.8;
      const top = opts.eaveFront != null ? Math.max(crown + 0.3, g + opts.eaveFront) : crown + 0.3, yc = crown - r; // round-headed openings
      for (let k = 0; k <= arches; k++) {
        const sx = -half + pw / 2 + k * (span + pw);
        const [x, z] = P(sx, front);
        box(m, x, floor, z, P.ux, P.uz, pw, top - floor, 0.8, brick, KIND.BRICK);
        addCollider(colliders, rectRing(P, sx - pw / 2, sx + pw / 2, front - 0.4, front + 0.4), Math.max(slabTop, top));
        if (k === arches) continue;
        const sc = sx + pw / 2 + r;
        const [ax, az] = P(sc, front);
        box(m, ax, crown, az, P.ux, P.uz, span, top - crown, 0.8, brick, KIND.BRICK);
        // spandrels: brick between the arch and the square bay, on both faces, plus a white
        // arch band; fanned from the two upper corners of the bay
        const segs = 10;
        for (const fd of [0.4, -0.4]) {
          const n = [P.fx * Math.sign(fd), 0, P.fz * Math.sign(fd)];
          const at = (ss, y) => { const q = P(ss, front + fd); return [q[0], y, q[1]]; };
          const arc = (a, rr) => at(sc + Math.cos(a) * rr, yc + Math.sin(a) * rr);
          for (let i = 0; i < segs; i++) {
            const a0 = (i / segs) * Math.PI, a1 = ((i + 1) / segs) * Math.PI;
            const corner = a0 < Math.PI / 2 ? at(sc + r, crown) : at(sc - r, crown);
            const tri = fd > 0 ? [corner, arc(a1, r), arc(a0, r)] : [corner, arc(a0, r), arc(a1, r)];
            ntri(m, ...tri, n, brick, KIND.BRICK);
            const q = fd > 0 ? [arc(a0, r), arc(a1, r), arc(a1, r - 0.16), arc(a0, r - 0.16)] : [arc(a1, r), arc(a0, r), arc(a0, r - 0.16), arc(a1, r - 0.16)];
            if (fd > 0) { ntri(m, q[0], q[3], q[2], [n[0], 0, n[2]], white, KIND.TRIM); ntri(m, q[0], q[2], q[1], [n[0], 0, n[2]], white, KIND.TRIM); }
          }
        }
      }
    }
    if (opts.shed) {
      // Range arcade: no walkway; its roof slopes down from the rooms' wall head to the
      // arcade's front eave (HABS VA-193-M p.6), with a plastered ceiling under it
      const yF = opts.eaveFront != null ? Math.max(g + opts.eaveFront, floor + opts.crown + 0.3) : slabTop - 0.5;
      const yB = Math.max(yF + 0.3, opts.shed.yBack);
      const w = half, over = 0; // the FM outline is this roof's edge
      const q = (s, d, y) => { const [x, z] = P(s, d); return [x, y, z]; };
      const tilt = Math.atan2(yB - yF, D + over), n = [P.fx * Math.sin(tilt), Math.cos(tilt), P.fz * Math.sin(tilt)];
      const a = q(-w, 0, yB), b = q(w, 0, yB), c = q(w, D + over, yF - over * Math.tan(tilt)), d = q(-w, D + over, yF - over * Math.tan(tilt));
      ntri(m, a, d, c, n, opts.shed.col, KIND.ROOF); ntri(m, a, c, b, n, opts.shed.col, KIND.ROOF);
      // side gables of the sloped band (closed against the neighbouring part)
      for (const sg of [-1, 1]) {
        const ns = [P.ux * sg, 0, P.uz * sg];
        ntri(m, q(sg * w, 0, yF), q(sg * w, 0, yB), q(sg * w, D, yF), ns, brick, KIND.BRICK);
      }
      const [cx0, cz0] = P(0, D / 2);
      underside(m, cx0, yF - 0.02, cz0, P.ux, P.uz, half * 2, D);
      // white wood cornice along the arcade front
      const [kx0, kz0] = P(0, D - 0.12);
      box(m, kx0, yF - 0.3, kz0, P.ux, P.uz, half * 2, 0.3, 0.3, white, KIND.TRIM);
      return { fwd: best.fwd, back: fwd0, depth: D, half, mid: tm, face: [nx, nz] };
    }
    // roof slab of the colonnade, with the Chinese railing along its front edge
    const Ds = D - 0.3, [sx0, sz0] = P(0, Ds / 2);
    box(m, sx0, slabTop - 0.5, sz0, P.ux, P.uz, half * 2 - 0.4, 0.5, Ds, white, KIND.TRIM);
    underside(m, sx0, slabTop - 0.505, sz0, P.ux, P.uz, half * 2 - 0.4, Ds);
    chineseRail(m, P, -half + 0.3, half - 0.3, Ds - 0.15, slabTop);
    floor = slabTop; // anything above stands on the walkway
    if (opts.walkwayOnly) return { fwd: best.fwd, back: fwd0, depth: D, half, mid: tm, face: [nx, nz] };
  }
  if (type === 'colonnade') {
    // Pavilion VIII: two Corinthian columns in antis in a recessed upper loggia
    if (opts.antis) for (const sg of [-1, 1]) {
      const [x, z] = P(sg * opts.antis, 0.45);
      corinthian(m, x, z, floor, E - 0.7, 0.3, white);
    }
    // Pavilion IX: the exedra, a half-round niche whose arch rises above the walkway
    if (opts.exedra) {
      const r = opts.exedra, [cx, cz] = P(0, 0.06), segs = 12;
      const n = [P.fx, 0, P.fz];
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI, a1 = ((i + 1) / segs) * Math.PI;
        const pt = (a, rr) => [cx + P.ux * Math.cos(a) * rr, floor + Math.sin(a) * rr, cz + P.uz * Math.cos(a) * rr];
        ntri(m, pt(a0, r), pt(a1, r), pt(0, 0), n, glassCol, KIND.TRIM);
        const b0 = pt(a0, r + 0.32), b1 = pt(a1, r + 0.32), c0 = pt(a0, r), c1 = pt(a1, r);
        ntri(m, b0, b1, c1, n, white, KIND.TRIM);
        ntri(m, b0, c1, c0, n, white, KIND.TRIM);
      }
      for (const sg of [-1, 1]) {
        const [x, z] = P(sg * (r * 0.55), 0.35);
        column(m, x, z, g + 0.15, floor - 0.5, 0.22, white, P.ux, P.uz); // the two Ionic columns in antis
      }
    }
    // Pavilion VI: a pediment flush with the wall (no columns)
    if (opts.pediment) pediment(m, P, E, half, 0.3, -0.6, Math.min(half * 0.42, 3.4), 1, { over: 0.35, roof: opts.roof });
    return { fwd: best.fwd, back: fwd0, depth: D, half, mid: tm, face: [nx, nz] };
  }

  // ---- temple portico (full height, or above the arcade) ----
  // colH: measured column height (HABS); peak: ground to pediment apex (HABS)
  let entH = Math.min(1.2, (E - floor) * 0.12);
  let colTop = E - entH;
  if (opts.colH) { colTop = floor + opts.colH; entH = Math.min(1.2, opts.colH * 0.16); Etop = colTop + entH; }
  const cr = Math.min(0.42, (colTop - floor) / 18);
  if (type === 'temple') {
    // floor + steps
    const [fx, fz] = P(0, D / 2);
    box(m, fx, g - 0.6, fz, P.ux, P.uz, half * 2 + 0.6, floor - g + 0.6, D, marble, KIND.TRIM);
    addCollider(colliders, rectRing(P, -half - 0.3, half + 0.3, 0, D), floor);
    stairs(m, colliders, terrain, P, half - 0.2, D, floor, { cheeks: false });
  }
  // columns
  const front = D - (opts.within ? 0.95 : 0.55); // within: capitals stay inside the footprint
  const xs = [];
  for (let k = 0; k < cols; k++) xs.push(-half + 0.55 + (k * (half * 2 - 1.1)) / (cols - 1));
  for (const sx of xs) {
    const [x, z] = P(sx, front);
    order(x, z, floor, colTop, cr);
    addCollider(colliders, circleRing(x, z, cr + 0.05, 8), colTop);
  }
  // pilasters against the wall behind the outer columns
  for (const sx of [xs[0], xs[xs.length - 1]]) {
    const [x, z] = P(sx, 0.12);
    box(m, x, floor, z, P.ux, P.uz, cr * 2, colTop - floor, 0.24, white, KIND.TRIM);
  }
  // upper gallery with Chippendale railing (two-storey Lawn pavilions)
  if (type === 'temple' && opts.twoStorey && colTop - floor > 6) {
    const yb = floor + (colTop - floor) * 0.47;
    const [gx, gz] = P(0, D / 2 - 0.1);
    box(m, gx, yb - 0.3, gz, P.ux, P.uz, half * 2, 0.3, D - 0.4, white, KIND.TRIM);
    for (let k = 0; k < xs.length - 1; k++) chineseRail(m, P, xs[k] + cr, xs[k + 1] - cr, front, yb);
  }
  // entablature + pediment
  const [ex, ez] = P(0, D / 2);
  box(m, ex, colTop, ez, P.ux, P.uz, half * 2, entH - 0.25, D, white, KIND.TRIM);
  // within: the FM outline traces the roof edge, so the cornice and pediment overhang end
  // at it (they used to sit above the eave, where the footprint check allows overhang)
  const lip = opts.within ? -0.3 : 0.3, side = opts.within ? 0 : 0.25;
  const [kx, kz] = P(0, (D + lip) / 2);
  box(m, kx, Etop - 0.25, kz, P.ux, P.uz, half * 2 + side * 2, 0.25, D + lip, white, KIND.TRIM);
  underside(m, ex, colTop - 0.005, ez, P.ux, P.uz, half * 2, D);
  underside(m, kx, Etop - 0.25, kz, P.ux, P.uz, half * 2 + side * 2, D + lip);
  const rise = opts.peak ? Math.max(0.8, g + opts.peak - Etop) : Math.min(half * 0.42, 3.4);
  pediment(m, P, Etop, half + side, D + lip - 0.05, -0.4, rise, 1, { over: opts.within ? 0.2 : 0.35, roof: opts.roof });
  return { fwd: best.fwd, back: fwd0, depth: D, half, mid: tm, face: [nx, nz] };
}

// ------------------------------------------------------------------ surveyed outdoor stairs
const concrete = new THREE.Color('#a6a197');
const stepBrick = new THREE.Color('#8f4e3c');
const ironCol = new THREE.Color('#25272a');

/** Square bar between two 3D points (handrails). */
function bar(m, a, b, t, col) {
  const dx = b[0] - a[0], dz = b[2] - a[2], L = Math.hypot(dx, dz) || 1;
  const sx = (-dz / L) * t, sz = (dx / L) * t;
  const c = (p, s, u) => [p[0] + sx * s, p[1] + u * t, p[2] + sz * s];
  const A = [c(a, -1, -1), c(a, 1, -1), c(a, 1, 1), c(a, -1, 1)];
  const B = [c(b, -1, -1), c(b, 1, -1), c(b, 1, 1), c(b, -1, 1)];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    m.flatTri(A[i], B[i], B[j], col, KIND.PLAIN, i === 2 ? 1 : -1);
    m.flatTri(A[i], B[j], A[j], col, KIND.PLAIN, i === 2 ? 1 : -1);
  }
}

/**
 * Flights of steps where UVA Facilities surveyed them (Stairs layer + stepped path links).
 * Each flight is centred on its point, runs along its path and climbs toward the higher
 * ground; the rise comes from the terrain so treads sit in the slope.
 * @param list [{x, z, a (path heading), n (steps), w (width m), r (handrails)}]
 * @param blockedAt (x, z) => true inside a building footprint
 */
export function pathStairs(bucket, terrain, colliders, list, blockedAt) {
  let built = 0;
  for (const s of list) {
    if (blockedAt(s.x, s.z)) continue;
    const tread = s.tr || 0.33;
    let fx = Math.sin(s.a), fz = Math.cos(s.a);
    const run = s.n * tread, half = s.w / 2;
    const probe = (d) => terrain.heightAt(s.x + fx * d, s.z + fz * d);
    const hA = probe(-run / 2 - 0.6), hB = probe(run / 2 + 0.6);
    // the 2 m lidar terrain is accurate: no measurable climb means the point sits at a
    // wall or ledge the terrain can't show, and a flight there would float. Skip it.
    // (flights drawn on UVA's basemap, which carry a measured tread `tr`, are real: build
    // them anyway, with a shallow minimum rise)
    if (!s.tr && Math.abs(hB - hA) < 0.25) continue;
    if (hA > hB) { fx = -fx; fz = -fz; } // climb toward the high side
    const P = frame(s.x, s.z, fx, fz);
    // Follow the terrain: the elevation model is smoother than the real slope, so a fixed
    // riser height would leave flights standing proud of the grass as blocks.
    const yLow = Math.min(hA, hB);
    const rise = Math.max(Math.abs(hB - hA), s.n * (s.tr ? 0.08 : 0.05));
    const m = bucket(s.x, s.z);
    const col = s.m === 'b' ? stepBrick : concrete;
    for (let k = 1; k <= s.n; k++) {
      const d0 = -run / 2 + (k - 1) * tread, d1 = d0 + tread;
      const top = yLow + (k * rise) / s.n;
      const [cx, cz] = P(0, (d0 + d1) / 2);
      const bot = Math.min(yLow, terrain.heightAt(cx, cz)) - 0.5;
      box(m, cx, bot, cz, P.ux, P.uz, half * 2, top - bot, tread + 0.02, col, KIND.TRIM);
      addCollider(colliders, rectRing(P, -half, half, d0, d1), top);
    }
    // top landing where the ground falls away below the last step
    const yTop = yLow + rise, gTop = probe(run / 2 + 0.6);
    if (yTop - gTop > 0.08) {
      const [cx, cz] = P(0, run / 2 + 0.6);
      box(m, cx, gTop - 0.5, cz, P.ux, P.uz, half * 2, yTop - gTop + 0.5, 1.2, col, KIND.TRIM);
      addCollider(colliders, rectRing(P, -half, half, run / 2, run / 2 + 1.2), yTop);
    }
    // iron handrails (surveyed ones, and every flight of 4+ steps, which code requires)
    if (s.r || s.n >= 4) {
      for (const sg of [-1, 1]) {
        const so = sg * (half - 0.08);
        const a = [...P(so, -run / 2 + 0.1)], b = [...P(so, run / 2 - 0.1)];
        const ya = yLow + rise / s.n + 0.9, yb = yTop + 0.9;
        bar(m, [a[0], ya, a[1]], [b[0], yb, b[1]], 0.025, ironCol);
        for (const [p, y] of [[a, ya], [b, yb]]) box(m, p[0], y - 0.9 - 0.05, p[1], P.ux, P.uz, 0.045, 0.95, 0.045, ironCol, KIND.PLAIN);
      }
    }
    built++;
  }
  return built;
}

// ------------------------------------------------------------------ garden walls
const wallBrick = new THREE.Color('#8a4636'), wallCope = new THREE.Color('#d8d2c4');
/**
 * Walls from UVA's basemap (thin polygons): stair cheek walls, seat and retaining walls and
 * the serpentine garden walls. The map has no heights: long wavy walls are Jefferson's
 * serpentine walls (~2 m); the rest stand 0.6 m above the higher ground beside them.
 */
export function groundWalls(bucket, terrain, colliders, list, skip) {
  let built = 0;
  for (const f of list) {
    const r = f[0];
    const n = r.length / 2;
    if (n < 3) continue;
    let per = 0, area = 0, cx = 0, cz = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      per += Math.hypot(r[j * 2] - r[i * 2], r[j * 2 + 1] - r[i * 2 + 1]);
      area += r[i * 2] * r[j * 2 + 1] - r[j * 2] * r[i * 2 + 1];
      cx += r[i * 2]; cz += r[i * 2 + 1];
    }
    area = Math.abs(area / 2); cx /= n; cz /= n;
    const len = per / 2, thick = (2 * area) / per;
    if (thick > 2.5 || skip(cx, cz)) continue; // not a wall (or inside a building)
    const serp = len > 12 && n / len > 0.8;
    // HALS VA-63 (LoC va2269) p.443: garden walls today "approximately six feet"; the low
    // stone walls along McCormick Road and the alley entrances "less than three feet"
    const hgt = serp ? 1.83 : 0.6;
    const g = (x, z) => terrain.heightAt(x, z);
    const tops = [];
    for (let i = 0; i < n; i++) {
      const x = r[i * 2], z = r[i * 2 + 1];
      tops.push(Math.max(g(x, z), g(x + 1, z), g(x - 1, z), g(x, z + 1), g(x, z - 1)) + hgt);
    }
    const topAt = new Map();
    for (let i = 0; i < n; i++) topAt.set(`${r[i * 2]},${r[i * 2 + 1]}`, tops[i]);
    const m = bucket(cx, cz);
    let gMin = Infinity, tMax = -Infinity;
    for (let i = 0; i < n; i++) { gMin = Math.min(gMin, g(r[i * 2], r[i * 2 + 1])); tMax = Math.max(tMax, tops[i]); }
    walls(m, r, (x, z) => g(x, z) - 0.4, (x, z) => topAt.get(`${x},${z}`) - 0.06, wallBrick, KIND.BRICK, gMin, 0, 30);
    walls(m, r, (x, z) => topAt.get(`${x},${z}`) - 0.06, (x, z) => topAt.get(`${x},${z}`), wallCope, KIND.TRIM, gMin, 0, 30);
    const contour = [];
    for (let i = 0; i < n; i++) contour.push(new THREE.Vector2(r[i * 2], r[i * 2 + 1]));
    let tris;
    try { tris = THREE.ShapeUtils.triangulateShape(contour, []); } catch { tris = []; }
    for (const [a, b, c] of tris) {
      const V = (k) => [contour[k].x, tops[k], contour[k].y];
      m.flatTri(V(a), V(b), V(c), wallCope, KIND.TRIM, 1);
    }
    addCollider(colliders, r, tMax);
    built++;
  }
  return built;
}

