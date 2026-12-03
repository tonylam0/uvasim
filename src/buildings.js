// Buildings from OpenStreetMap Simple 3D Buildings tagging (UVA is mapped in detail:
// building:parts, roof shapes/colours, min levels, every Rotunda column).
//
// Everything is written straight into per-chunk vertex buffers (no intermediate
// THREE geometries), with two extra attributes the facade shader reads:
//   fac  = (u along the wall edge m, height above ground m, edge length m, eave height m)
//   kind = surface type (see KIND), so one material draws brick, windows, glass,
//          roofs and trim, and the whole campus stays a few dozen draw calls.
import * as THREE from 'three';

export const KIND = { PLAIN: 0, BRICK_WIN: 1, WALL_WIN: 2, GLASS: 3, ROOF: 4, TRIM: 5, BRICK: 6, FLAT_ROOF: 7, TERRACE: 8, BRICK_WIN_NS: 9, TERRACE_TALL: 10 };

export const BRICKS = ['#b35a3d', '#b8603f', '#a8533a', '#bd6644', '#a24f37', '#b05a3e'];
const STONES = ['#e6d9bb', '#ddd0b2', '#ece2c8', '#d8cbad'];
const SLATE = '#55606f';
const FLAT = '#8e8d88';
export const WHITE = '#f4efe2';

const tmpC = new THREE.Color();
function colorOf(v, fallback) {
  if (!v) return fallback;
  try {
    tmpC.setStyle(v.replace(/_/g, ''));
    return '#' + tmpC.getHexString();
  } catch {
    return fallback;
  }
}
const hash = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
};

// ---------------- geometry helpers ----------------
export function ringArea(p) {
  let a = 0;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) a += p[j] * p[i + 1] - p[i] * p[j + 1];
  return a / 2; // signed
}
export function centroidOf(p) {
  let x = 0, z = 0;
  const n = p.length / 2;
  for (let i = 0; i < p.length; i += 2) { x += p[i]; z += p[i + 1]; }
  return [x / n, z / n];
}
export function pointInRing(x, z, p) {
  let inside = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const xi = p[i], zi = p[i + 1], xj = p[j], zj = p[j + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Minimum-area oriented bounding box over the polygon's edge directions. */
export function obb(p) {
  let best = null;
  const n = p.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    let ux = p[j * 2] - p[i * 2], uz = p[j * 2 + 1] - p[i * 2 + 1];
    const L = Math.hypot(ux, uz);
    if (L < 0.5) continue;
    ux /= L; uz /= L;
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (let k = 0; k < p.length; k += 2) {
      const a = p[k] * ux + p[k + 1] * uz, b = -p[k] * uz + p[k + 1] * ux;
      a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b);
    }
    const area = (a1 - a0) * (b1 - b0);
    if (!best || area < best.area) {
      const ca = (a0 + a1) / 2, cb = (b0 + b1) / 2;
      best = { area, ux, uz, hu: (a1 - a0) / 2, hv: (b1 - b0) / 2, cx: ca * ux - cb * uz, cz: ca * uz + cb * ux };
    }
  }
  if (best && best.hu < best.hv) {
    // make u the long axis
    best = { ...best, ux: -best.uz, uz: best.ux, hu: best.hv, hv: best.hu };
  }
  return best;
}

/** Ring offset outward by d (miter, clamped). Returns new flat array. */
export function offsetRing(p, d, ccwSign) {
  const n = p.length / 2, out = new Array(p.length);
  for (let i = 0; i < n; i++) {
    const h = (i + n - 1) % n, j = (i + 1) % n;
    const n1 = edgeNormal(p, h, i, ccwSign), n2 = edgeNormal(p, i, j, ccwSign);
    let mx = n1[0] + n2[0], mz = n1[1] + n2[1];
    const ml = Math.hypot(mx, mz) || 1;
    mx /= ml; mz /= ml;
    const cos = Math.max(mx * n2[0] + mz * n2[1], 0.4);
    out[i * 2] = p[i * 2] + (mx * d) / cos;
    out[i * 2 + 1] = p[i * 2 + 1] + (mz * d) / cos;
  }
  return out;
}
export function edgeNormal(p, i, j, s) {
  const dx = p[j * 2] - p[i * 2], dz = p[j * 2 + 1] - p[i * 2 + 1];
  const L = Math.hypot(dx, dz) || 1;
  return s > 0 ? [dz / L, -dx / L] : [-dz / L, dx / L];
}

// ---------------- vertex writer ----------------
export class Mesher {
  constructor() {
    this.pos = []; this.nor = []; this.col = []; this.fac = []; this.kind = [];
  }
  /** v = [x, y, z, nx, ny, nz, u, h]; c = THREE.Color; e = edge length; t = eave; k = kind */
  tri(a, b, c, col, e, t, k) {
    // fix winding against the supplied normals so faces always point outward
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
    if (fx * (a[3] + b[3] + c[3]) + fy * (a[4] + b[4] + c[4]) + fz * (a[5] + b[5] + c[5]) < 0) [b, c] = [c, b];
    for (const v of [a, b, c]) {
      this.pos.push(v[0], v[1], v[2]);
      this.nor.push(v[3], v[4], v[5]);
      this.col.push(col.r, col.g, col.b);
      this.fac.push(v[6], v[7], e, t);
      this.kind.push(k);
    }
  }
  quad(a, b, c, d, col, e, t, k) {
    this.tri(a, b, c, col, e, t, k);
    this.tri(a, c, d, col, e, t, k);
  }
  /** Flat triangle with its own face normal (orientation: `up` sign picks side). */
  flatTri(a, b, c, col, k, up = 1, e = 0, t = 0) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    if (ny * up < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const V = (p) => [p[0], p[1], p[2], nx, ny, nz, p[3] ?? 0, p[4] ?? 0];
    this.tri(V(a), V(b), V(c), col, e, t, k);
  }
  get count() { return this.pos.length / 3; }
  toGeometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('fac', new THREE.Float32BufferAttribute(this.fac, 4));
    g.setAttribute('kind', new THREE.Float32BufferAttribute(this.kind, 1));
    g.computeBoundingSphere();
    return g;
  }
}

// ---------------- building pieces ----------------
/** Vertical walls around ring p from y0 to y1 (smooth normals where the corner is shallow). */
export function walls(m, p, y0, y1, col, kind, ground, eave, smoothDeg = 28, edgeKind = null) {
  const n = p.length / 2;
  const s = Math.sign(ringArea(p)) || 1;
  const en = [];
  for (let i = 0; i < n; i++) en.push(edgeNormal(p, i, (i + 1) % n, s));
  const cosLim = Math.cos((smoothDeg * Math.PI) / 180);
  const vn = (i, e) => {
    // normal at vertex i for edge e (smoothed with the neighbouring edge if shallow)
    const other = e === i ? (i + n - 1) % n : (i + 1) % n;
    const a = en[e], b = en[other];
    if (a[0] * b[0] + a[1] * b[1] > cosLim) {
      const x = a[0] + b[0], z = a[1] + b[1], l = Math.hypot(x, z) || 1;
      return [x / l, z / l];
    }
    return a;
  };
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ax = p[i * 2], az = p[i * 2 + 1], bx = p[j * 2], bz = p[j * 2 + 1];
    const L = Math.hypot(bx - ax, bz - az);
    if (L < 0.01) continue;
    const na = vn(i, i), nb = vn(j, i);
    const yA0 = typeof y0 === 'function' ? y0(ax, az) : y0, yB0 = typeof y0 === 'function' ? y0(bx, bz) : y0;
    const yA1 = typeof y1 === 'function' ? y1(ax, az) : y1, yB1 = typeof y1 === 'function' ? y1(bx, bz) : y1;
    m.quad(
      [ax, yA0, az, na[0], 0, na[1], 0, yA0 - ground],
      [bx, yB0, bz, nb[0], 0, nb[1], L, yB0 - ground],
      [bx, yB1, bz, nb[0], 0, nb[1], L, yB1 - ground],
      [ax, yA1, az, na[0], 0, na[1], 0, yA1 - ground],
      col, L, eave, edgeKind ? edgeKind(ax, az, bx, bz) : kind,
    );
  }
}

/** Horizontal polygon cap (triangulated) at height y facing up (dir 1) or down (-1). */
export function cap(m, p, y, col, kind, dir = 1) {
  const contour = [];
  for (let i = 0; i < p.length; i += 2) contour.push(new THREE.Vector2(p[i], p[i + 1]));
  let tris;
  try { tris = THREE.ShapeUtils.triangulateShape(contour, []); } catch { return; }
  for (const [a, b, c] of tris) {
    const A = contour[a], B = contour[b], C = contour[c];
    m.flatTri([A.x, y, A.y, A.x, A.y], [B.x, y, B.y, B.x, B.y], [C.x, y, C.y, C.x, C.y], col, kind, dir);
  }
}

/** Horizontal strip between ring a and ring b (same vertex count) at height y. */
export function strip(m, a, b, y, col, kind, dir) {
  const n = a.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const A = [a[i * 2], y, a[i * 2 + 1]], B = [a[j * 2], y, a[j * 2 + 1]];
    const C = [b[j * 2], y, b[j * 2 + 1]], D = [b[i * 2], y, b[i * 2 + 1]];
    m.flatTri(A, B, C, col, kind, dir);
    m.flatTri(A, C, D, col, kind, dir);
  }
}

/** Axis-aligned-in-plan box rotated to direction (ux, uz). */
export function box(m, cx, y0, cz, ux, uz, len, h, dep, col, kind) {
  const vx = -uz, vz = ux, a = len / 2, b = dep / 2;
  const P = (su, sv) => [cx + ux * su * a + vx * sv * b, cz + uz * su * a + vz * sv * b];
  const ring = [...P(-1, -1), ...P(1, -1), ...P(1, 1), ...P(-1, 1)];
  walls(m, ring, y0, y0 + h, col, kind, y0, y0 + h, 0);
  cap(m, ring, y0 + h, col, kind, 1);
}

/** Pitched roof on an oriented box. Returns ridge height above eave. */
export function pitchedRoof(m, o, E, rh, shape, roofCol, gableCol, gableKind, over = 0.35) {
  const { cx, cz, ux, uz } = o;
  let { hu, hv } = o;
  const vx = -uz, vz = ux;
  const HU = hu + over, HV = hv + over;
  const P = (su, sv, y) => [cx + ux * su * HU + vx * sv * HV, y, cz + uz * su * HU + vz * sv * HV];
  const at = (a, b, y) => [cx + ux * a + vx * b, y, cz + uz * a + vz * b];
  const top = E + rh;
  // ridge half-length
  let rl = shape === 'gabled' ? HU : shape === 'pyramidal' ? 0 : Math.max(HU - HV, 0);
  // eaves drop slightly with the overhang so the roof plane passes through the wall top
  const Ee = E - (rh * over) / HV;
  const slope = Math.hypot(HV, rh);
  const R = (su) => at(su * rl, 0, top);
  const roofQuad = (a, b, c, d) => {
    // u along the eave for seams, v = slope distance
    const A = [a[0], a[1], a[2]], B = [b[0], b[1], b[2]], C = [c[0], c[1], c[2]], D = d && [d[0], d[1], d[2]];
    const proj = (q) => (q[0] - cx) * ux + (q[2] - cz) * uz;
    const sd = (q) => ((top - q[1]) / Math.max(rh, 0.01)) * slope;
    const T = (q) => [q[0], q[1], q[2], proj(q), sd(q)];
    m.flatTri(T(A), T(B), T(C), roofCol, KIND.ROOF, 1);
    if (D) m.flatTri(T(A), T(C), T(D), roofCol, KIND.ROOF, 1);
  };
  // long sides
  roofQuad(P(-1, 1, Ee), P(1, 1, Ee), R(1), R(-1));
  roofQuad(P(1, -1, Ee), P(-1, -1, Ee), R(-1), R(1));
  if (shape === 'gabled') {
    // gable end walls (under the roof, flush with the wall line)
    for (const su of [-1, 1]) {
      const a = at(su * hu, -hv, E), b = at(su * hu, hv, E), c = at(su * hu, 0, top - (rh * over) / HV * 0);
      const nx = ux * su, nz = uz * su;
      const V = (q) => [q[0], q[1], q[2], nx, 0, nz, (q[0] - cx) * vx + (q[2] - cz) * vz + hv, q[1] - E + 3];
      m.tri(V(a), V(b), V(c), gableCol, hv * 2, 0, gableKind);
    }
  } else {
    // hip ends
    roofQuad(P(1, 1, Ee), P(1, -1, Ee), R(1));
    roofQuad(P(-1, -1, Ee), P(-1, 1, Ee), R(-1));
  }
  // soffit under the overhang
  const s = [P(-1, -1, Ee), P(1, -1, Ee), P(1, 1, Ee), P(-1, 1, Ee)];
  m.flatTri(s[0], s[1], s[2], gableCol === roofCol ? roofCol : tmpWhite, KIND.TRIM, -1);
  m.flatTri(s[0], s[2], s[3], gableCol === roofCol ? roofCol : tmpWhite, KIND.TRIM, -1);
  return rh;
}
const tmpWhite = new THREE.Color(WHITE);

/** Fan roof from the centroid for irregular footprints. */
function fanRoof(m, p, E, rh, roofCol) {
  const [cx, cz] = centroidOf(p);
  const n = p.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    m.flatTri([p[i * 2], E, p[i * 2 + 1], 0, 0], [p[j * 2], E, p[j * 2 + 1], 0, 0], [cx, E + rh, cz, 0, rh], roofCol, KIND.ROOF, 1);
  }
}

/** Jeffersonian stepped dome: three rings, then an ellipsoidal dome. */
function dome(m, p, E, rh, col) {
  const [cx, cz] = centroidOf(p);
  let r = 0;
  for (let i = 0; i < p.length; i += 2) r += Math.hypot(p[i] - cx, p[i + 1] - cz);
  r /= p.length / 2;
  const SEG = 32;
  const ringAt = (rad) => {
    const a = [];
    for (let i = 0; i < SEG; i++) a.push(cx + Math.cos((i / SEG) * Math.PI * 2) * rad, cz + Math.sin((i / SEG) * Math.PI * 2) * rad);
    return a;
  };
  let y = E;
  for (let k = 0; k < 3; k++) {
    const rad = r * (1.02 - k * 0.035), ring = ringAt(rad);
    walls(m, ring, y, y + 0.38, col, KIND.TRIM, E, 0, 40);
    strip(m, ring, ringAt(rad - r * 0.035), y + 0.38, col, KIND.TRIM, 1);
    y += 0.38;
  }
  const R = r * 0.92, H = (rh ?? r) * 0.92, RINGS = 12;
  for (let a = 0; a < RINGS; a++) {
    const t0 = (a / RINGS) * (Math.PI / 2), t1 = ((a + 1) / RINGS) * (Math.PI / 2);
    for (let i = 0; i < SEG; i++) {
      const p0 = (i / SEG) * Math.PI * 2, p1 = ((i + 1) / SEG) * Math.PI * 2;
      const V = (t, ph) => {
        const x = Math.cos(t) * Math.cos(ph), z = Math.cos(t) * Math.sin(ph), yy = Math.sin(t);
        const nx = x / R, ny = yy / H, nz = z / R, nl = Math.hypot(nx, ny, nz);
        return [cx + x * R, y + yy * H, cz + z * R, nx / nl, ny / nl, nz / nl, 0, 0];
      };
      m.quad(V(t0, p0), V(t0, p1), V(t1, p1), V(t1, p0), col, 0, 0, KIND.TRIM);
    }
  }
  return y - E + H;
}

/** A Tuscan column: shaft + square plinth + capital. */
/** Tuscan column. (ux, uz): direction of the colonnade, so plinth and abacus square up with it. */
export function column(m, x, z, yBase, yTop, r, col, ux = 1, uz = 0) {
  const SEG = 10, ring = [];
  for (let i = 0; i < SEG; i++) ring.push(x + Math.cos((i / SEG) * Math.PI * 2) * r, z + Math.sin((i / SEG) * Math.PI * 2) * r);
  walls(m, ring, yBase + 0.28, yTop - 0.3, col, KIND.TRIM, yBase, 0, 50);
  box(m, x, yBase, z, ux, uz, r * 2.7, 0.28, r * 2.7, col, KIND.TRIM);
  box(m, x, yTop - 0.3, z, ux, uz, r * 2.4, 0.12, r * 2.4, col, KIND.TRIM);
  box(m, x, yTop - 0.18, z, ux, uz, r * 2.9, 0.18, r * 2.9, col, KIND.TRIM);
}

// ---------------- main entry ----------------
/**
 * @param data   baked world json
 * @param terrain Terrain
 * @param bucket (cx, cz) => Mesher for that chunk
 * @returns {colliders, landmarks}
 */
export function buildBuildings(data, terrain, bucket) {
  const all = data.buildings;
  const outlines = data.outlines || [];
  const colliders = [];
  const landmarks = [];

  // ground reference: parts use their outline's ground so a building's parts line up
  const groundOf = (p) => {
    let gMin = Infinity, gMax = -Infinity;
    for (let i = 0; i < p.length; i += 2) {
      const g = terrain.heightAt(p[i], p[i + 1]);
      gMin = Math.min(gMin, g); gMax = Math.max(gMax, g);
    }
    return [gMin, gMax];
  };
  const outlineGround = outlines.map((o) => groundOf(o.p));

  // footprint lookup grid to keep colonnade columns/railings off neighbouring walls
  const GRID = 16, grid = new Map();
  const solid = all.filter((b) => b.t !== 'roof' && !(b.m > 0));
  for (const b of solid) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < b.p.length; i += 2) { x0 = Math.min(x0, b.p[i]); x1 = Math.max(x1, b.p[i]); z0 = Math.min(z0, b.p[i + 1]); z1 = Math.max(z1, b.p[i + 1]); }
    b._bb = [x0, z0, x1, z1];
    for (let gx = Math.floor((x0 - 1) / GRID); gx <= Math.floor((x1 + 1) / GRID); gx++)
      for (let gz = Math.floor((z0 - 1) / GRID); gz <= Math.floor((z1 + 1) / GRID); gz++) {
        const k = gx * 73856093 ^ gz * 19349663;
        let a = grid.get(k);
        if (!a) grid.set(k, (a = []));
        a.push(b);
      }
  }
  const nearSolid = (x, z, pad) => {
    const a = grid.get(Math.floor(x / GRID) * 73856093 ^ Math.floor(z / GRID) * 19349663);
    if (!a) return false;
    for (const b of a) {
      const [x0, z0, x1, z1] = b._bb;
      if (x < x0 - pad || x > x1 + pad || z < z0 - pad || z > z1 + pad) continue;
      if (pointInRing(x, z, b.p)) return true;
      const p = b.p;
      for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
        const ax = p[j], az = p[j + 1], dx = p[i] - ax, dz = p[i + 1] - az;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
        if (Math.hypot(x - ax - dx * t, z - az - dz * t) < pad) return true;
      }
    }
    return false;
  };

  const col = new THREE.Color(), roofC = new THREE.Color(), white = new THREE.Color(WHITE);

  for (const b of all) {
    const p = b.p;
    if (p.length < 6) continue;
    const signed = ringArea(p), area = Math.abs(signed);
    if (area < 0.05) continue;
    const [cx, cz] = centroidOf(p);
    const m = bucket(cx, cz);

    // ground
    let gMin, gMax;
    const oi = b.part ? outlines.findIndex((o) => pointInRing(cx, cz, o.p)) : -1;
    if (oi >= 0) [gMin, gMax] = outlineGround[oi];
    else [gMin, gMax] = groundOf(p);
    const ref = gMax; // heights measured from the highest ground under the building
    const mh = b.m || 0;
    const E = ref + b.h; // eave
    const base = mh > 0 ? ref + mh : gMin - 1.2; // sink into slopes

    // ---- style ----
    const mat = b.mat;
    const h0 = hash(b.id || String(cx));
    const isGlass = mat === 'glass';
    const bc = colorOf(b.bc, null);
    const isWhite = bc && new THREE.Color(bc).getHSL({ h: 0, s: 0, l: 0 }).l > 0.85;
    const isBrick = !bc && !isGlass && (mat === 'brick' || (!mat && (b.part || h0 < 0.8)));
    col.set(bc || (isGlass ? '#6d8592' : isBrick ? BRICKS[Math.floor(h0 * BRICKS.length)] : STONES[Math.floor(h0 * STONES.length)]));
    const shape = b.rs === 'mansard' || b.rs === 'half-hipped' || b.rs === 'many' ? 'hipped'
      : b.rs === 'gambrel' || b.rs === 'saltbox' || b.rs === 'double_saltbox' || b.rs === 'round' ? 'gabled'
      : b.rs === 'onion' ? 'dome' : b.rs;
    const pitched = shape && shape !== 'flat' && shape !== 'dome';
    roofC.set(colorOf(b.rc, pitched ? SLATE : shape === 'dome' ? WHITE : FLAT));

    // ---- colonnade roofs (building=roof): slab on columns, railing on top ----
    if (b.t === 'roof') {
      const top = E;
      const slabB = top - 0.5;
      const s = Math.sign(signed) || 1;
      const off = offsetRing(p, 0.12, s);
      walls(m, off, slabB, top, white, KIND.TRIM, ref, 0, 30);
      cap(m, p, slabB, white, KIND.TRIM, -1);
      strip(m, p, off, slabB, white, KIND.TRIM, -1);
      if (pitched) {
        const o = obb(p);
        if (o) pitchedRoof(m, o, top, b.rh ?? Math.min(o.hv * 0.45, 3), shape, roofC, white, KIND.TRIM, 0.1);
      } else {
        cap(m, off, top, roofC, KIND.FLAT_ROOF, 1);
      }
      const n = p.length / 2;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const ax = p[i * 2], az = p[i * 2 + 1], bx = p[j * 2], bz = p[j * 2 + 1];
        const L = Math.hypot(bx - ax, bz - az);
        if (L < 1.5) continue;
        const [nx, nz] = edgeNormal(p, i, j, s);
        const ux = (bx - ax) / L, uz = (bz - az) / L;
        // columns, evenly spaced ~2.7 m, inset from the edge, skipped against walls
        const nc = Math.max(1, Math.round(L / 2.7));
        for (let k = 0; k <= nc; k++) {
          const t = k / nc;
          const x = ax + (bx - ax) * t - nx * 0.35, z = az + (bz - az) * t - nz * 0.35;
          if (nearSolid(x, z, 0.5)) continue;
          column(m, x, z, terrain.heightAt(x, z) - 0.2, slabB, 0.2, white);
        }
        // Chinese-Chippendale railing on flat terrace roofs (the Lawn colonnades)
        if (!pitched && b.h < 6) {
          const mx = (ax + bx) / 2 - nx * 0.6, mz = (az + bz) / 2 - nz * 0.6;
          if (nearSolid(mx, mz, 0.4)) continue;
          const rx = (q) => ax + ux * q - nx * 0.15, rz = (q) => az + uz * q - nz * 0.15;
          box(m, rx(L / 2), top + 0.86, rz(L / 2), ux, uz, L, 0.08, 0.1, white, KIND.TRIM);
          box(m, rx(L / 2), top + 0.1, rz(L / 2), ux, uz, L, 0.06, 0.08, white, KIND.TRIM);
          const bays = Math.max(1, Math.round(L / 1.6)), bw = L / bays;
          for (let q = 0; q <= bays; q++) box(m, rx(q * bw), top, rz(q * bw), ux, uz, 0.1, 0.94, 0.1, white, KIND.TRIM);
          for (let q = 0; q < bays; q++) {
            // two crossing diagonals per bay (approximated by short slanted boxes)
            for (let d = 0; d < 6; d++) {
              const tq = (d + 0.5) / 6, yy = top + 0.16 + Math.abs(tq - 0.5) * 2 * 0.6;
              box(m, rx(q * bw + tq * bw), yy, rz(q * bw + tq * bw), ux, uz, bw / 6 + 0.02, 0.05, 0.05, white, KIND.TRIM);
              box(m, rx(q * bw + tq * bw), top + 0.76 - Math.abs(tq - 0.5) * 2 * 0.6, rz(q * bw + tq * bw), ux, uz, bw / 6 + 0.02, 0.05, 0.05, white, KIND.TRIM);
            }
          }
        }
      }
      continue;
    }

    // ---- columns mapped as tiny round parts (Rotunda portico) ----
    const isColumn = area < 2.5 && p.length / 2 >= 8;
    if (isColumn) {
      let r = 0;
      for (let i = 0; i < p.length; i += 2) r += Math.hypot(p[i] - cx, p[i + 1] - cz);
      r /= p.length / 2;
      column(m, cx, cz, base, E, r, bc ? col : white);
      colliders.push({ p, h: E, minX: cx - r, maxX: cx + r, minZ: cz - r, maxZ: cz + r });
      continue;
    }

    // ---- walls ----
    const tall = b.h - mh;
    const kind = isGlass ? KIND.GLASS : isWhite ? KIND.TRIM
      : tall < 2.4 || area < 6 ? (isBrick ? KIND.BRICK : KIND.PLAIN)
      : isBrick ? KIND.BRICK_WIN : KIND.WALL_WIN;
    walls(m, p, base, E, col, kind, ref, E - ref);

    // white cornice at the eaves (classic UVA trim)
    const s = Math.sign(signed) || 1;
    if (!isGlass && tall > 3.5 && area > 12) {
      const off = offsetRing(p, 0.22, s);
      walls(m, off, E - 0.55, E + 0.06, white, KIND.TRIM, ref, 0);
      strip(m, p, off, E - 0.55, white, KIND.TRIM, -1);
      if (!pitched) strip(m, p, off, E + 0.06, white, KIND.TRIM, 1);
    }

    // ---- roof ----
    let ridge = 0;
    if (shape === 'dome') {
      cap(m, p, E, col, KIND.FLAT_ROOF, 1);
      ridge = dome(m, p, E, b.rh, roofC);
    } else if (pitched) {
      const o = obb(p);
      const rect = o ? area / (4 * o.hu * o.hv) : 0;
      if (o && rect > 0.72) {
        const rh = b.rh ?? Math.min(shape === 'pyramidal' ? Math.min(o.hu, o.hv) * 0.6 : o.hv * 0.5, 6);
        cap(m, p, E - 0.05, col, KIND.FLAT_ROOF, -1);
        ridge = pitchedRoof(m, o, E, rh, shape === 'skillion' ? 'gabled' : shape, roofC, col, isBrick ? KIND.BRICK : KIND.PLAIN);
      } else {
        const rh = Math.min(b.rh ?? 3, Math.sqrt(area / Math.PI) * 0.45);
        fanRoof(m, p, E, rh, roofC);
        ridge = rh;
      }
    } else {
      cap(m, p, E + (tall > 3.5 && area > 12 ? 0.06 : 0), roofC, KIND.FLAT_ROOF, 1);
    }

    if (mh < 0.5) {
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); z0 = Math.min(z0, p[i + 1]); z1 = Math.max(z1, p[i + 1]); }
      colliders.push({ p, h: E + ridge * 0.5, minX: x0, maxX: x1, minZ: z0, maxZ: z1 });
    }
    if (b.n) landmarks.push({ name: b.n, x: cx, z: cz, ring: p, kind: 'building' });
  }

  for (const o of outlines) {
    if (!o.n) continue;
    const [x, z] = centroidOf(o.p);
    landmarks.push({ name: o.n, x, z, ring: o.p, kind: 'building' });
  }

  // ---- brick garden walls (barrier=wall), including Jefferson's serpentine walls ----
  const brick = new THREE.Color(BRICKS[2]);
  const granite = new THREE.Color(0x6f6d6a);
  for (const w of data.walls || []) {
    const stone = w.mat === 'stone';
    const p = w.p, th = stone ? 0.7 : 0.32;
    const wc = stone ? granite : brick, wk = stone ? KIND.PLAIN : KIND.BRICK;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const ax = p[i], az = p[i + 1], bx = p[i + 2], bz = p[i + 3];
      const L = Math.hypot(bx - ax, bz - az);
      if (L < 0.05) continue;
      const ux = (bx - ax) / L, uz = (bz - az) / L, nx = -uz * th / 2, nz = ux * th / 2;
      const ring = [ax + nx, az + nz, bx + nx, bz + nz, bx - nx, bz - nz, ax - nx, az - nz];
      const gA = terrain.heightAt(ax, az), gB = terrain.heightAt(bx, bz);
      const yb = (x, z) => (Math.abs(x - ax) + Math.abs(z - az) < Math.abs(x - bx) + Math.abs(z - bz) ? gA : gB) - 0.4;
      const yt = (x, z) => yb(x, z) + 0.4 + w.h;
      const mm = bucket((ax + bx) / 2, (az + bz) / 2);
      walls(mm, ring, yb, yt, wc, wk, Math.min(gA, gB), 0, 60);
      // brick cap
      mm.quad(
        [ring[0], yt(ring[0], ring[1]), ring[1], 0, 1, 0, 0, 0], [ring[2], yt(ring[2], ring[3]), ring[3], 0, 1, 0, 0, 0],
        [ring[4], yt(ring[4], ring[5]), ring[5], 0, 1, 0, 0, 0], [ring[6], yt(ring[6], ring[7]), ring[7], 0, 1, 0, 0, 0],
        wc, 0, 0, wk,
      );
      const xs = [ring[0], ring[2], ring[4], ring[6]], zs = [ring[1], ring[3], ring[5], ring[7]];
      colliders.push({ p: ring, h: Math.max(gA, gB) + w.h, minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) });
    }
  }

  return { colliders, landmarks };
}
