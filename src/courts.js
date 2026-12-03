import * as THREE from 'three';
import { KIND, box, offsetRing, ringArea, centroidOf, pointInRing } from './buildings.js';
import { addCollider } from './landmarks.js';

const teak = new THREE.Color('#9a7656');
const teakEnd = new THREE.Color('#7d5d42');

const sgn = (r) => Math.sign(ringArea(r)) || 1;
const inset = (r, d) => offsetRing(r, -d, sgn(r));
const outset = (r, d) => offsetRing(r, d, sgn(r));
const perimeter = (r) => { let L = 0; for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; L += Math.hypot(r[j] - r[i], r[j + 1] - r[i + 1]); } return L; };
const circularity = (r) => (4 * Math.PI * Math.abs(ringArea(r))) / perimeter(r) ** 2;

function stripRing(a, b, w) {
  const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1;
  const nx = (-dz / L) * (w / 2), nz = (dx / L) * (w / 2);
  return [a[0] + nx, a[1] + nz, b[0] + nx, b[1] + nz, b[0] - nx, b[1] - nz, a[0] - nx, a[1] - nz];
}

export function findCourts(data, terrace) {
  const G = data.ground;
  if (!G?.walk || !terrace) return [];
  const structures = (G.structures || []).map((f) => f[0]);
  const courts = [];
  for (const f of G.walk) {
    if (f.length < 4 || !pointInRing(...centroidOf(f[0]), terrace.p)) continue;
    const outer = f[0], holes = f.slice(1);
    const fountain = holes.find((h) => { const [hx, hz] = centroidOf(h); return structures.some((s) => { const [sx, sz] = centroidOf(s); return Math.hypot(sx - hx, sz - hz) < 1; }); });
    const circle = holes.find((h) => h !== fountain && circularity(h) > 0.85);
    const beds = holes.filter((h) => h !== fountain && h !== circle);
    const centre = centroidOf(fountain || circle || outer);
    courts.push({ outer, fountain, circle, beds, centre, kind: fountain ? 'east' : 'west' });
  }
  return courts;
}

export function paveCourts(groundMap, courts) {
  if (!groundMap) return;
  for (const c of courts) {
    const holes = [c.fountain, c.circle, ...c.beds].filter(Boolean);
    groundMap.pave([c.outer, ...holes], null, { kind: 'brick' });
    if (c.kind === 'west' && c.beds.length >= 3) {
      const cen = c.beds.map((b) => centroidOf(b)).sort((p, q) => Math.atan2(p[1] - c.centre[1], p[0] - c.centre[0]) - Math.atan2(q[1] - c.centre[1], q[0] - c.centre[0]));
      for (let i = 0; i < cen.length; i++) groundMap.pave(stripRing(cen[i], cen[(i + 1) % cen.length], 0.5), null, { kind: 'stone' });
    }
    if (c.circle) {
      groundMap.pave(c.circle, null, { kind: 'brick' });
      groundMap.pave([c.circle, inset(c.circle, 0.55)], null, { kind: 'stone' });
    }
    if (c.fountain) groundMap.pave(outset(c.fountain, 0.35), null, { kind: 'stone' });
    groundMap.pave([c.outer, inset(c.outer, 0.5)], null, { kind: 'stone' });
    for (const b of c.beds) groundMap.pave([outset(b, 0.45), b], null, { kind: 'stone' });
    for (const b of c.beds) groundMap.pave(b, null, { kind: 'bed' });
  }
}

export function snapToBed(courts, x, z, taken) {
  for (const c of courts) {
    let best = null, bd = 3;
    for (const b of c.beds) {
      const [bx, bz] = centroidOf(b);
      let tx = bx, tz = bz;
      if (c.kind === 'east') {
        const dx = bx - c.centre[0], dz = bz - c.centre[1], L = Math.hypot(dx, dz) || 1;
        tx = bx + (dx / L) * 0.6; tz = bz + (dz / L) * 0.6;
      }
      const d = Math.hypot(tx - x, tz - z);
      if (d < bd && !taken.has(b)) { bd = d; best = { b, x: tx, z: tz }; }
    }
    if (best) { taken.add(best.b); return [best.x, best.z]; }
  }
  return null;
}

function bedArc(c, bed) {
  const pts = [];
  for (let i = 0; i < bed.length; i += 2) pts.push([bed[i], bed[i + 1], Math.hypot(bed[i] - c.centre[0], bed[i + 1] - c.centre[1])]);
  const rMin = Math.min(...pts.map((p) => p[2]));
  const arc = pts.filter((p) => p[2] < rMin + 0.35);
  if (arc.length < 4) return null;
  const R = arc.reduce((a, p) => a + p[2], 0) / arc.length;
  const ang = arc.map((p) => Math.atan2(p[1] - c.centre[1], p[0] - c.centre[0]));
  const mid = Math.atan2(ang.reduce((a, t) => a + Math.sin(t), 0), ang.reduce((a, t) => a + Math.cos(t), 0));
  let span = 0;
  for (const t of ang) span = Math.max(span, Math.abs(Math.atan2(Math.sin(t - mid), Math.cos(t - mid))));
  return { R, mid, span };
}

export function courtBenches(bucket, terrain, colliders, courts) {
  for (const c of courts) {
    if (c.kind !== 'east') continue;
    for (const bed of c.beds) {
      const arc = bedArc(c, bed);
      if (!arc) continue;
      const m = bucket(c.centre[0], c.centre[1]);
      const half = arc.span * 0.72, N = 14;
      const rSeat = arc.R - 0.62, rBack = arc.R - 0.4;
      const at = (r, t) => [c.centre[0] + Math.cos(t) * r, c.centre[1] + Math.sin(t) * r];
      for (let k = 0; k < N; k++) {
        const t0 = arc.mid - half + (2 * half * k) / N, t1 = arc.mid - half + (2 * half * (k + 1)) / N, tm = (t0 + t1) / 2;
        const ux = -Math.sin(tm), uz = Math.cos(tm);
        const [sx, sz] = at(rSeat, tm), [bx, bz] = at(rBack, tm);
        const g = terrain.heightAt(sx, sz);
        const lenS = 2 * rSeat * Math.sin((t1 - t0) / 2) + 0.01, lenB = 2 * rBack * Math.sin((t1 - t0) / 2) + 0.01;
        box(m, sx, g + 0.4, sz, ux, uz, lenS, 0.055, 0.46, teak, KIND.PLAIN);
        box(m, bx, g + 0.47, bz, ux, uz, lenB, 0.5, 0.05, teak, KIND.PLAIN);
        box(m, bx, g + 0.99, bz, ux, uz, lenB, 0.05, 0.11, teak, KIND.PLAIN);
        const [a0x, a0z] = at(rSeat - 0.23, t0), [a1x, a1z] = at(rSeat - 0.23, t1), [b0x, b0z] = at(rBack + 0.03, t1), [b1x, b1z] = at(rBack + 0.03, t0);
        addCollider(colliders, [a0x, a0z, a1x, a1z, b0x, b0z, b1x, b1z], g + 0.46);
      }
      for (const t of [arc.mid - half, arc.mid, arc.mid + half]) {
        const [lx, lz] = at((rSeat + rBack) / 2 - 0.05, t);
        const g = terrain.heightAt(lx, lz);
        box(m, lx, g - 0.05, lz, Math.cos(t), Math.sin(t), 0.5, 0.45, 0.07, teakEnd, KIND.PLAIN);
      }
      for (const t of [arc.mid - half, arc.mid + half]) {
        const [lx, lz] = at((rSeat + rBack) / 2 - 0.05, t);
        const g = terrain.heightAt(lx, lz);
        box(m, lx, g + 0.62, lz, Math.cos(t), Math.sin(t), 0.52, 0.05, 0.07, teakEnd, KIND.PLAIN);
        box(m, lx, g + 0.45, lz, Math.cos(t), Math.sin(t), 0.06, 0.17, 0.07, teakEnd, KIND.PLAIN);
      }
    }
  }
}

export function courtShrubs(courts) {
  const pts = [];
  let seed = 4242;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  for (const c of courts) {
    if (c.kind !== 'east') continue;
    for (const bed of c.beds) {
      const inner = inset(bed, 0.55);
      let xs = Infinity, xe = -Infinity, zs = Infinity, ze = -Infinity;
      for (let i = 0; i < inner.length; i += 2) { xs = Math.min(xs, inner[i]); xe = Math.max(xe, inner[i]); zs = Math.min(zs, inner[i + 1]); ze = Math.max(ze, inner[i + 1]); }
      const placed = [];
      for (let tries = 0; tries < 200 && placed.length < 7; tries++) {
        const x = xs + rnd() * (xe - xs), z = zs + rnd() * (ze - zs);
        if (!pointInRing(x, z, inner)) continue;
        const r = 0.45 + rnd() * 0.3;
        if (placed.some(([px, pz, pr]) => Math.hypot(px - x, pz - z) < (pr + r) * 0.85)) continue;
        placed.push([x, z, r]);
        pts.push(x, z, r, Math.floor(rnd() * 3));
      }
    }
  }
  return pts;
}
