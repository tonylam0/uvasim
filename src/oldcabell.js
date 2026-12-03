import * as THREE from 'three';
import { KIND, WHITE, walls, cap, strip, box, offsetRing, ringArea, edgeNormal, pitchedRoof, obb, column } from './buildings.js';
import { ntri, beam, frame, stairs, underside, circleRing, addCollider, LAWN_AXIS } from './landmarks.js';
import { clipHalf } from './procedural/factory.js';
import { STYLE } from './style/palette.js';

export const OLD_CABELL = {
  name: 'Old Cabell Hall',
  src: {
    footprint: 'UVA FM University Facilities 0059 (registered); building frame = portico front edge',
    heights: '2015 lidar DSM profiles along and across the building, metres above the highest ground under the footprint',
    facade: 'photographs: Wikimedia Commons "Old Cabell Hall UVa between Rouss and Cocke 2010", "Old Cabell Hall and Homer University of Virginia"; M. Sullivan (Bluffton Univ.) uvacabell/front.jpg',
    design: 'Stanford White, McKim Mead & White, 1896-98 (HALS VA-63 p.214; UVA Library MMW drawings, North Elevation of Academical Building)',
    pediment: 'relief by George J. Zolnay, 1898 (Clio; Bluffton)',
    pergolas: 'UVA GES basemap Structures, lidar top',
  },
  floor: 1.6,
  portico: { depth: 3.1, half: 7.85, cols: 6, colR: 0.55, colD: 0.95, stepHalf: 8.9 },
  block: { sW: -17.6, sE: 17.78, front: 3.1, back: 20.8, top: 11.85, ent: 2.0, ridge: 14.05, apex: 14.15 },
  wing: { frontW: 4.22, frontE: 4.09, outer: 35.96, eave: 8.6, ridge: 10.8, windows: [20.7, 24.8, 28.9, 33.0], side: [8.5, 12.5, 16.5] },
  apse: { eave: 8.7, apex: 13.9 },
  porticoWindows: { ground: [-5.68, -2.84, 2.84, 5.68], upper: [-5.68, -2.84, 0, 2.84, 5.68] },
  flankDoor: 12.78,
  pilasters: [8.35, 17.2],
  belt: 5.3,
  skylights: { s: 13.0, d: 15.5, hu: 1.6, hv: 1.3, top: 13.4 },
};

const white = new THREE.Color(WHITE);
const stone = new THREE.Color('#c9c3b6');
const relief = new THREE.Color('#e6dfcf');
const glass = new THREE.Color('#1b2024');
const doorWhite = new THREE.Color('#eee9dc');
const brick = new THREE.Color(STYLE.brickDeep);
const slate = new THREE.Color(STYLE.slate);
const flat = new THREE.Color(STYLE.flatRoof);

function frameOf(ring) {
  const n = ring.length / 2, sg = Math.sign(ringArea(ring)) || 1;
  let best = null;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ax = ring[i * 2], az = ring[i * 2 + 1], bx = ring[j * 2], bz = ring[j * 2 + 1];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 12 || len > 20) continue;
    const [nx, nz] = edgeNormal(ring, i, j, sg);
    if (-(nx * LAWN_AXIS[0] + nz * LAWN_AXIS[1]) < 0.95) continue;
    const mx = (ax + bx) / 2, mz = (az + bz) / 2, fwd = mx * LAWN_AXIS[0] + mz * LAWN_AXIS[1];
    if (!best || fwd < best.fwd) best = { fwd, mx, mz, D: [-nx, -nz] };
  }
  if (!best) return null;
  const D = best.D, U = [D[1], -D[0]], O = [best.mx, best.mz];
  const L = (s, d) => [O[0] + U[0] * s + D[0] * d, O[1] + U[1] * s + D[1] * d];
  const ou = O[0] * U[0] + O[1] * U[1], od = O[0] * D[0] + O[1] * D[1];
  const clip = (p, axis, sign, v) => {
    if (!p) return null;
    const a = axis === 's' ? U : D, o = axis === 's' ? ou : od;
    return sign < 0 ? clipHalf(p, a[0], a[1], v + o) : clipHalf(p, -a[0], -a[1], -(v + o));
  };
  const local = (x, z) => [(x - O[0]) * U[0] + (z - O[1]) * U[1], (x - O[0]) * D[0] + (z - O[1]) * D[1]];
  return { U, D, O, L, clip, local };
}

function tube(m, x, z, y0, y1, r0, r1, col, seg = 16) {
  const k = (r0 - r1) / Math.max(y1 - y0, 0.01);
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
    const nl0 = Math.hypot(1, k), N0 = [c0 / nl0, k / nl0, s0 / nl0], N1 = [c1 / nl0, k / nl0, s1 / nl0];
    const V = (c, s, r, y, N) => [x + c * r, y, z + s * r, N[0], N[1], N[2], 0, 0];
    m.tri(V(c0, s0, r0, y0, N0), V(c1, s1, r0, y0, N1), V(c1, s1, r1, y1, N1), col, 0, 0, KIND.TRIM);
    m.tri(V(c0, s0, r0, y0, N0), V(c1, s1, r1, y1, N1), V(c0, s0, r1, y1, N0), col, 0, 0, KIND.TRIM);
    m.flatTri([x, y1, z], [x + c0 * r1, y1, z + s0 * r1], [x + c1 * r1, y1, z + s1 * r1], col, KIND.TRIM, 1);
  }
}

function hcyl(m, c, ax, r, len, col, seg = 12) {
  const up = [0, 1, 0], side = [ax[2], 0, -ax[0]];
  const P = (a, t) => [c[0] + ax[0] * t + (Math.cos(a) * side[0]) * r, c[1] + Math.sin(a) * r, c[2] + ax[2] * t + (Math.cos(a) * side[2]) * r];
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
    const n0 = [Math.cos(a0) * side[0], Math.sin(a0) * up[1], Math.cos(a0) * side[2]], n1 = [Math.cos(a1) * side[0], Math.sin(a1), Math.cos(a1) * side[2]];
    const A = P(a0, -len / 2), B = P(a1, -len / 2), C = P(a1, len / 2), Dd = P(a0, len / 2);
    m.tri([...A, ...n0, 0, 0], [...B, ...n1, 0, 0], [...C, ...n1, 0, 0], col, 0, 0, KIND.TRIM);
    m.tri([...A, ...n0, 0, 0], [...C, ...n1, 0, 0], [...Dd, ...n0, 0, 0], col, 0, 0, KIND.TRIM);
    for (const t of [-1, 1]) {
      const ctr = [c[0] + ax[0] * t * len / 2, c[1], c[2] + ax[2] * t * len / 2];
      ntri(m, ctr, P(a0, (t * len) / 2), P(a1, (t * len) / 2), [ax[0] * t, 0, ax[2] * t], col, KIND.TRIM);
    }
  }
}

function ionic(m, x, z, y0, y1, r, U, D) {
  box(m, x, y0, z, U[0], U[1], r * 2.7, 0.22, r * 2.7, white, KIND.TRIM);
  tube(m, x, z, y0 + 0.22, y0 + 0.36, r * 1.28, r * 1.18, white);
  tube(m, x, z, y0 + 0.36, y0 + 0.44, r * 1.02, r * 1.0, white);
  tube(m, x, z, y0 + 0.44, y0 + 0.56, r * 1.14, r * 1.06, white);
  tube(m, x, z, y0 + 0.56, y1 - 0.5, r, r * 0.84, white, 18);
  tube(m, x, z, y1 - 0.5, y1 - 0.36, r * 0.9, r * 1.05, white);
  box(m, x, y1 - 0.42, z, U[0], U[1], r * 2.3, 0.26, r * 2.0, white, KIND.TRIM);
  for (const sg of [-1, 1]) hcyl(m, [x + U[0] * sg * r * 1.15, y1 - 0.4, z + U[1] * sg * r * 1.15], [D[0], 0, D[1]], r * 0.42, r * 2.05, white);
  box(m, x, y1 - 0.12, z, U[0], U[1], r * 2.55, 0.12, r * 2.55, white, KIND.TRIM);
}

function opening(m, c, t, n, y0, w, h, o = {}) {
  const at = (u, e) => [c[0] + t[0] * u + n[0] * e, c[1] + t[1] * u + n[1] * e];
  const bx = (u, y, len, hh, dep, e, col, kind = KIND.TRIM) => {
    const [x, z] = at(u, e + dep / 2);
    box(m, x, y, z, t[0], t[1], len, hh, dep, col, kind);
  };
  const fr = o.frame ?? 0.11, tr = o.transom ?? 0;
  const g0 = at(-w / 2, 0.025), g1 = at(w / 2, 0.025), nn = [n[0], 0, n[1]];
  const yG = o.door ? y0 + h - tr : y0;
  ntri(m, [g0[0], yG, g0[1]], [g1[0], yG, g1[1]], [g1[0], y0 + h, g1[1]], nn, glass, KIND.PLAIN);
  ntri(m, [g0[0], yG, g0[1]], [g1[0], y0 + h, g1[1]], [g0[0], y0 + h, g0[1]], nn, glass, KIND.PLAIN);
  if (o.door) {
    bx(0, y0, w, h - tr, 0.06, 0, doorWhite);
    bx(0, y0, 0.05, h - tr, 0.08, 0, new THREE.Color('#bdb6a6'));
    for (const sg of [-1, 1]) for (const yy of [0.25, 0.55]) bx((sg * w) / 4, y0 + (h - tr) * yy, w * 0.34, (h - tr) * 0.24, 0.09, 0, white);
    if (tr) bx(0, yG - 0.06, w, 0.12, 0.1, 0, white);
  }
  bx(-w / 2 - fr / 2, y0, fr, h, 0.1, 0, white);
  bx(w / 2 + fr / 2, y0, fr, h, 0.1, 0, white);
  bx(0, y0 + h, w + fr * 2, fr, 0.1, 0, white);
  if (!o.door) bx(0, y0 - 0.1, w + fr * 2 + 0.12, 0.1, 0.18, 0, stone);
  const cols = o.cols ?? 3, rows = o.rows ?? 4, gy0 = o.door ? yG : y0, gh = o.door ? tr : h;
  if (gh > 0.2) {
    for (let i = 1; i < cols; i++) bx(-w / 2 + (i * w) / cols, gy0, 0.035, gh, 0.05, 0, white);
    const rr = o.door ? 1 : rows;
    for (let j = 1; j < rr; j++) bx(0, gy0 + (j * gh) / rr - 0.02, w, j === rr / 2 && !o.door ? 0.07 : 0.035, 0.05, 0, white);
  }
  if (o.surround) {
    const sw = 0.2, e = 0.12;
    bx(-w / 2 - fr - sw / 2, y0, sw, h + fr, 0.06, e - 0.06, white);
    bx(w / 2 + fr + sw / 2, y0, sw, h + fr, 0.06, e - 0.06, white);
    bx(0, y0 + h + fr, w + 2 * (fr + sw), sw, 0.06, e - 0.06, white);
    if (o.ears) for (const sg of [-1, 1]) bx(sg * (w / 2 + fr + sw + 0.08), y0 + h + fr - 0.25, 0.16, 0.45, 0.06, e - 0.06, white);
  }
  const yTop = y0 + h + fr + (o.surround ? 0.2 : 0);
  if (o.pediment) {
    const half = w / 2 + 0.55, rise = 0.55;
    bx(0, yTop, half * 2, 0.22, 0.32, 0, white);
    const a = at(-half, 0.3), b = at(half, 0.3), cc = at(0, 0.3), nn2 = [n[0], 0, n[1]];
    ntri(m, [a[0], yTop + 0.22, a[1]], [b[0], yTop + 0.22, b[1]], [cc[0], yTop + 0.22 + rise, cc[1]], nn2, white, KIND.TRIM);
    for (const sg of [-1, 1]) {
      const p0 = at(sg * (half + 0.05), 0.17), p1 = at(0, 0.17);
      beam(m, [p0[0], yTop + 0.27, p0[1]], [p1[0], yTop + 0.25 + rise, p1[1]], nn2, 0.34, 0.12, white);
    }
  }
  if (o.urn) {
    bx(0, yTop + 0.12, 0.26, 0.08, 0.12, 0, white);
    bx(0, yTop + 0.2, 0.34, 0.28, 0.1, 0, white);
    bx(0, yTop + 0.48, 0.16, 0.1, 0.08, 0, white);
  }
  if (o.apron) bx(0, y0 - 0.62, w + 0.1, 0.5, 0.05, 0, white);
}

function crossings(ring, U, D, O, s) {
  const out = [];
  const n = ring.length / 2;
  const lo = (i) => [(ring[i * 2] - O[0]) * U[0] + (ring[i * 2 + 1] - O[1]) * U[1], (ring[i * 2] - O[0]) * D[0] + (ring[i * 2 + 1] - O[1]) * D[1]];
  for (let i = 0; i < n; i++) {
    const [s0, d0] = lo(i), [s1, d1] = lo((i + 1) % n);
    if ((s0 <= s) !== (s1 <= s)) out.push(d0 + ((s - s0) / (s1 - s0)) * (d1 - d0));
  }
  return out.sort((a, b) => a - b);
}

function distToRing(x, z, p) {
  let best = Infinity;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const ax = p[j], az = p[j + 1], ex = p[i] - ax, ez = p[i + 1] - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1e-9)));
    best = Math.min(best, Math.hypot(ax + ex * t - x, az + ez * t - z));
  }
  return best;
}

function pergola(bucket, terrain, colliders, st, F, others) {
  const p = st.rings[0];
  let g = -Infinity, cx = 0, cz = 0;
  for (let i = 0; i < p.length; i += 2) { g = Math.max(g, terrain.heightAt(p[i], p[i + 1])); cx += p[i]; cz += p[i + 1]; }
  const m = bucket(cx / (p.length / 2), cz / (p.length / 2));
  const top = g + st.top, beamH = 0.42, colTop = top - beamH - 0.18;
  const sg = Math.sign(ringArea(p)) || 1;
  const n = p.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const len0 = Math.hypot(p[j * 2] - p[i * 2], p[j * 2 + 1] - p[i * 2 + 1]);
    if (len0 < 0.6) continue;
    const [nx, nz] = edgeNormal(p, i, j, sg);
    const ax = p[i * 2] - nx * 0.3, az = p[i * 2 + 1] - nz * 0.3, bx = p[j * 2] - nx * 0.3, bz = p[j * 2 + 1] - nz * 0.3;
    const len = len0, ux = (bx - ax) / len, uz = (bz - az) / len;
    box(m, (ax + bx) / 2, colTop, (az + bz) / 2, ux, uz, len, beamH, 0.3, white, KIND.TRIM);
    const mx = (p[i * 2] + p[j * 2]) / 2, mz = (p[i * 2 + 1] + p[j * 2 + 1]) / 2;
    if (others.some((o) => distToRing(mx, mz, o) < 0.5)) continue;
    const k = Math.max(1, Math.round((len - 0.6) / 2.3));
    for (let q = 0; q <= k; q++) {
      const x = ax + ux * (0.3 + (len - 0.6) * (q / k)), z = az + uz * (0.3 + (len - 0.6) * (q / k));
      const base = terrain.heightAt(x, z);
      column(m, x, z, base, colTop, 0.23, white, ux, uz);
      addCollider(colliders, circleRing(x, z, 0.3, 8), colTop);
    }
  }
  const ss = [];
  for (let i = 0; i < p.length; i += 2) ss.push(F.local(p[i], p[i + 1])[0]);
  for (let s = Math.min(...ss) + 0.35; s < Math.max(...ss) - 0.2; s += 0.62) {
    const xs = crossings(p, F.U, F.D, F.O, s);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const d0 = xs[k] - 0.15, d1 = xs[k + 1] + 0.15;
      const [x, z] = F.L(s, (d0 + d1) / 2);
      box(m, x, colTop + beamH, z, F.U[0], F.U[1], 0.11, 0.2, d1 - d0, white, KIND.TRIM);
    }
  }
}

export function buildOldCabell(rec, area, terrain, bucket, colliders) {
  const S = OLD_CABELL;
  const ring = rec.footprint.rings[0];
  const F = frameOf(ring);
  if (!F) { console.warn('[uvasim] Old Cabell Hall: no portico edge'); return false; }
  const { U, D, L, clip } = F;
  let Y0 = -Infinity;
  for (let i = 0; i < ring.length; i += 2) Y0 = Math.max(Y0, terrain.heightAt(ring[i], ring[i + 1]));
  const H = (h) => Y0 + h;
  const [mx, mz] = L(0, 12);
  const m = bucket(mx, mz);
  const groundAt = (x, z) => terrain.heightAt(x, z) - 0.4;
  const B = S.block, W = S.wing, Po = S.portico, fl = S.floor;
  const N = [-D[0], -D[1]];

  const central = clip(clip(clip(clip(ring, 'd', 1, B.front - 0.01), 'd', -1, B.back), 's', 1, B.sW), 's', -1, B.sE);
  const wingW = clip(clip(ring, 's', -1, B.sW), 'd', -1, B.back);
  const wingE = clip(clip(ring, 's', 1, B.sE), 'd', -1, B.back);
  const apse = clip(ring, 'd', 1, B.back);
  const sgn = (p) => Math.sign(ringArea(p)) || 1;
  const pushCollider = (p, h) => {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); z0 = Math.min(z0, p[i + 1]); z1 = Math.max(z1, p[i + 1]); }
    colliders.push({ p, h, minX: x0, maxX: x1, minZ: z0, maxZ: z1, k: 'b', id: rec.id });
  };
  const entablature = (p, top, ent, lip) => {
    const s = sgn(p);
    const a = offsetRing(p, 0.06, s), f = offsetRing(p, 0.02, s), c = offsetRing(p, lip, s);
    walls(m, a, top - ent, top - ent + ent * 0.38, white, KIND.TRIM, Y0, 0);
    walls(m, f, top - ent + ent * 0.38, top - ent * 0.32, white, KIND.TRIM, Y0, 0);
    walls(m, offsetRing(p, lip * 0.5, s), top - ent * 0.32, top - ent * 0.2, white, KIND.TRIM, Y0, 0);
    walls(m, c, top - ent * 0.2, top, white, KIND.TRIM, Y0, 0);
    strip(m, p, a, top - ent, white, KIND.TRIM, -1);
    strip(m, f, offsetRing(p, lip * 0.5, s), top - ent * 0.32, white, KIND.TRIM, -1);
    strip(m, offsetRing(p, lip * 0.5, s), c, top - ent * 0.2, white, KIND.TRIM, -1);
    strip(m, p, c, top, white, KIND.TRIM, 1);
  };
  const plinth = (p) => {
    const o = offsetRing(p, 0.05, sgn(p));
    walls(m, o, H(fl - 0.15), H(fl + 0.35), stone, KIND.TRIM, Y0, 0, 0);
    strip(m, p, o, H(fl + 0.35), stone, KIND.TRIM, 1);
  };

  if (central) {
    walls(m, central, groundAt, H(B.top - B.ent), brick, KIND.BRICK, Y0, H(B.top), 0);
    plinth(central);
    entablature(central, H(B.top), B.ent, 0.38);
    cap(m, central, H(B.top), flat, KIND.FLAT_ROOF, 1);
    pushCollider(central, H(B.top));
  }
  for (const [wing, sd, front] of [[wingW, -1, W.frontW], [wingE, 1, W.frontE]]) {
    if (!wing) continue;
    walls(m, wing, groundAt, H(W.eave - 1.5), brick, KIND.BRICK, Y0, H(W.eave), 0);
    plinth(wing);
    entablature(wing, H(W.eave), 1.5, 0.32);
    const ob = obb(wing);
    pitchedRoof(m, ob, H(W.eave), W.ridge - W.eave, 'hipped', slate, brick, KIND.BRICK, 0.3);
    pushCollider(wing, H(W.ridge));
    for (const s of [18.25, 35.45]) {
      const [x, z] = L(sd * s, front - 0.12);
      box(m, x, H(fl + 0.35), z, U[0], U[1], 0.85, W.eave - 1.5 - fl - 0.35, 0.24, white, KIND.TRIM);
    }
    for (const s of W.windows) opening(m, L(sd * s, front), U, N, H(fl + 0.95), 1.45, 3.0, { cols: 3, rows: 8, urn: true, apron: true });
    const side = [U[0] * sd, U[1] * sd];
    for (const d of W.side) opening(m, L(sd * W.outer, d), D, side, H(fl + 0.95), 1.45, 3.0, { cols: 3, rows: 8, urn: true, apron: true });
    const [kx, kz] = L(sd * (W.outer - 0.12), (front + B.back) / 2);
    box(m, kx, H(fl + 0.35), kz, U[0], U[1], 0.24, W.eave - 1.5 - fl - 0.35, 0.85, white, KIND.TRIM);
  }
  if (apse) {
    walls(m, apse, groundAt, H(S.apse.eave - 0.9), brick, KIND.BRICK, Y0, H(S.apse.eave), 0);
    entablature(apse, H(S.apse.eave), 0.9, 0.3);
    const [ax0, az0] = L(0, B.back), apex = [ax0, H(S.apse.apex), az0];
    const n = apse.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const di = F.local(apse[i * 2], apse[i * 2 + 1])[1], dj = F.local(apse[j * 2], apse[j * 2 + 1])[1];
      if (Math.abs(di - B.back) < 0.05 && Math.abs(dj - B.back) < 0.05) continue;
      const grow = (k) => { const x = apse[k * 2], z = apse[k * 2 + 1], dx = x - ax0, dz = z - az0, l = Math.hypot(dx, dz) || 1; return [x + (dx / l) * 0.3, H(S.apse.eave) - 0.08, z + (dz / l) * 0.3]; };
      const A = grow(i), Bv = grow(j);
      m.flatTri([...A, Math.hypot(A[0] - ax0, A[2] - az0) * Math.atan2(A[2] - az0, A[0] - ax0), 0], [...Bv, Math.hypot(Bv[0] - ax0, Bv[2] - az0) * Math.atan2(Bv[2] - az0, Bv[0] - ax0), 0], [...apex, 0, 17], slate, KIND.ROOF, 1);
    }
    pushCollider(apse, H(S.apse.apex));
  }

  const nave = { cx: L(0, (0.45 + B.back + 0.2) / 2)[0], cz: L(0, (0.45 + B.back + 0.2) / 2)[1], ux: D[0], uz: D[1], hu: (B.back + 0.2 - 0.45) / 2, hv: Po.half };
  pitchedRoof(m, nave, H(B.top), B.ridge - B.top, 'gabled', slate, white, KIND.TRIM, 0);

  const colTop = H(B.top - B.ent);
  const [pfx, pfz] = L(0, Po.depth / 2);
  box(m, pfx, H(0) - 1.5, pfz, U[0], U[1], Po.stepHalf * 2, fl + 1.5, Po.depth, stone, KIND.TRIM);
  addCollider(colliders, [...L(-Po.stepHalf, 0), ...L(Po.stepHalf, 0), ...L(Po.stepHalf, Po.depth), ...L(-Po.stepHalf, Po.depth)], H(fl));
  const P0 = frame(...L(0, 0), N[0], N[1]);
  stairs(m, colliders, terrain, P0, Po.stepHalf, 0, H(fl), { cheeks: false, flatFoot: true, col: stone });
  for (const sd of [-1, 1]) {
    const Pf = frame(...L(sd * S.flankDoor, B.front), N[0], N[1]);
    stairs(m, colliders, terrain, Pf, 1.7, 0, H(fl), { cheeks: false, flatFoot: true, col: stone });
  }

  const xs = [];
  for (let k = 0; k < Po.cols; k++) xs.push(-Po.half + 0.75 + (k * (Po.half * 2 - 1.5)) / (Po.cols - 1));
  for (const s of xs) {
    const [x, z] = L(s, Po.colD);
    ionic(m, x, z, H(fl), colTop, Po.colR, U, D);
    addCollider(colliders, circleRing(x, z, Po.colR + 0.1, 10), colTop);
  }
  for (const s of [xs[0], xs[xs.length - 1], ...S.pilasters.flatMap((v) => [-v, v])]) {
    const [x, z] = L(s, B.front - 0.12);
    box(m, x, H(fl + 0.35), z, U[0], U[1], Math.abs(s) > Po.half ? 0.9 : Po.colR * 2, colTop - H(fl + 0.35), 0.24, white, KIND.TRIM);
    box(m, x, colTop - 0.5, z, U[0], U[1], (Math.abs(s) > Po.half ? 0.9 : Po.colR * 2) + 0.16, 0.5, 0.34, white, KIND.TRIM);
  }
  const [ex, ez] = L(0, (0.5 + B.front) / 2);
  box(m, ex, colTop, ez, U[0], U[1], Po.half * 2, B.ent * 0.68, B.front - 0.5, white, KIND.TRIM);
  underside(m, ex, colTop - 0.005, ez, U[0], U[1], Po.half * 2, B.front - 0.5);
  const [cx2, cz2] = L(0, (0.12 + B.front) / 2);
  box(m, cx2, H(B.top) - B.ent * 0.32, cz2, U[0], U[1], Po.half * 2 + 0.3, B.ent * 0.32, B.front - 0.12, white, KIND.TRIM);
  underside(m, cx2, H(B.top) - B.ent * 0.32 - 0.005, cz2, U[0], U[1], Po.half * 2 + 0.3, B.front - 0.12);
  for (const sd of [-1, 1]) {
    const [bx0, bz0] = L(sd * (S.pilasters[0] + S.pilasters[1]) / 2, B.front);
    box(m, bx0 - N[0] * -0.05, H(fl + S.belt), bz0 - N[1] * -0.05, U[0], U[1], S.pilasters[1] - S.pilasters[0] - 0.9, 0.3, 0.1, white, KIND.TRIM);
  }
  {
    const [bx0, bz0] = L(0, B.front);
    box(m, bx0 + N[0] * 0.05, H(fl + S.belt), bz0 + N[1] * 0.05, U[0], U[1], (xs[xs.length - 1] - Po.colR) * 2, 0.3, 0.1, white, KIND.TRIM);
  }

  const dT = 0.42, rise = B.apex - B.top - 0.3, nn = [N[0], 0, N[1]];
  const tA = L(-Po.half + 0.35, dT), tB = L(Po.half - 0.35, dT), tC = L(0, dT);
  ntri(m, [tA[0], H(B.top), tA[1]], [tB[0], H(B.top), tB[1]], [tC[0], H(B.top) + rise, tC[1]], nn, stone, KIND.TRIM);
  for (const sd of [-1, 1]) {
    const a = L(sd * (Po.half + 0.12), 0.45), b = L(0, 0.45);
    beam(m, [a[0], H(B.top) + 0.12, a[1]], [b[0], H(B.apex), b[1]], [D[0], 0, D[1]], 0.66, 0.42, white);
  }
  const figs = [[0, 0.95, 0.86], [1.2, 0.7, 0.8], [2.2, 0.85, 0.72], [3.3, 0.8, 0.62], [4.35, 0.95, 0.5], [5.4, 0.9, 0.42], [6.35, 0.75, 0.32]];
  const tymH = (s) => rise * (1 - Math.abs(s) / (Po.half - 0.35));
  for (const [s0, w, f] of figs) for (const sd of s0 === 0 ? [1] : [-1, 1]) {
    const s = sd * s0, h = Math.max(0.15, tymH(s) * f - 0.1);
    const [x, z] = L(s, dT - 0.1);
    box(m, x, H(B.top) + 0.05, z, U[0], U[1], w, h * 0.72, 0.2, relief, KIND.TRIM);
    const [hx, hz] = L(s + sd * w * 0.12, dT - 0.08);
    box(m, hx, H(B.top) + 0.05 + h * 0.72, hz, U[0], U[1], w * 0.36, h * 0.26, 0.16, relief, KIND.TRIM);
  }
  {
    const [ax, az] = L(0, 0.55);
    box(m, ax, H(B.apex) + 0.1, az, U[0], U[1], 1.0, 0.35, 0.6, white, KIND.TRIM);
    box(m, ax, H(B.apex) + 0.45, az, U[0], U[1], 0.72, 0.55, 0.4, white, KIND.TRIM);
    box(m, ax, H(B.apex) + 1.0, az, U[0], U[1], 0.36, 0.35, 0.3, white, KIND.TRIM);
    for (const sd of [-1, 1]) {
      const [kx, kz] = L(sd * (Po.half - 0.1), 0.55);
      box(m, kx, H(B.top) + 0.2, kz, U[0], U[1], 0.5, 0.55, 0.5, white, KIND.TRIM);
      box(m, kx, H(B.top) + 0.75, kz, U[0], U[1], 0.3, 0.3, 0.35, white, KIND.TRIM);
    }
  }

  for (const s of S.porticoWindows.ground) opening(m, L(s, B.front), U, N, H(fl + 0.75), 1.0, 2.9, { cols: 2, rows: 6, urn: true });
  opening(m, L(0, B.front), U, N, H(fl), 1.7, 3.5, { door: true, transom: 0.75, cols: 3, surround: true, pediment: true });
  for (const s of S.porticoWindows.upper) opening(m, L(s, B.front), U, N, H(fl + 6.0), 1.15, 1.35, { cols: 3, rows: 2 });
  for (const sd of [-1, 1]) {
    opening(m, L(sd * S.flankDoor, B.front), U, N, H(fl), 1.6, 3.6, { door: true, transom: 0.8, cols: 3, surround: true, ears: true });
    opening(m, L(sd * S.flankDoor, B.front), U, N, H(fl + 6.0), 1.5, 1.3, { cols: 3, rows: 2, surround: true });
  }

  const K = S.skylights;
  for (const sd of [-1, 1]) {
    const [x, z] = L(sd * K.s, K.d);
    box(m, x, H(B.top), z, U[0], U[1], K.hu * 2, 0.5, K.hv * 2, white, KIND.TRIM);
    pitchedRoof(m, { cx: x, cz: z, ux: U[0], uz: U[1], hu: K.hu, hv: K.hv }, H(B.top) + 0.5, K.top - B.top - 0.5, 'hipped', slate, white, KIND.TRIM, 0.12);
  }

  const others = area.buildings.map((b) => b.footprint.rings[0]);
  for (const st of area.structures || []) if (st.top && st.near?.includes(rec.id) && st.area > 50) pergola(bucket, terrain, colliders, st, F, others);
  return true;
}
