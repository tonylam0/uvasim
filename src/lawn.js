import { LAWN_AXIS, LAWN_SIDE } from './landmarks.js';

const D0 = 17, D1 = 232, TOP = 17, S0 = -31, S1 = 26, EDGE = 1.5;

const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const median = (a) => { const s = [...a].sort((p, q) => p - q); return s[s.length >> 1]; };

export function levelLawn(terrain) {
  const [ax, az] = LAWN_AXIS, [sx, sz] = LAWN_SIDE;
  const at = (d, s) => terrain.heightAt(ax * d + sx * s, az * d + sz * s);
  const raw = [];
  for (let d = D0; d <= D1 + 4; d++) {
    const v = [];
    for (let s = S0 + 3; s <= S1 - 3; s += 2) v.push(at(d, s));
    raw.push(median(v));
  }
  const med = raw.map((_, i) => median(raw.slice(Math.max(0, i - 4), i + 5)));
  const prof = med.map((_, i) => { let a = 0, n = 0; for (let k = Math.max(0, i - 2); k <= Math.min(med.length - 1, i + 2); k++) { a += med[k]; n++; } return a / n; });
  const level = (d) => {
    const t = Math.min(Math.max(d, TOP), D1 + 4) - D0, i = Math.floor(t), f = t - i;
    return prof[Math.min(i, prof.length - 1)] * (1 - f) + prof[Math.min(i + 1, prof.length - 1)] * f;
  };
  const corners = [[D0 - 3, S0 - 3], [D0 - 3, S1 + 3], [D1 + 3, S0 - 3], [D1 + 3, S1 + 3]].map(([d, s]) => [ax * d + sx * s, az * d + sz * s]);
  const xs = corners.map((c) => c[0]), zs = corners.map((c) => c[1]);
  terrain.reshape(Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs), (x, z, h) => {
    const d = x * ax + z * az, s = x * sx + z * sz;
    const w = smooth(Math.min(s - S0, S1 - s) / EDGE + 1) * smooth(Math.min(d - (D0 - EDGE), D1 + EDGE - d) / EDGE);
    if (w <= 0) return null;
    return h + (level(d) - h) * w;
  });
  return prof;
}

const FRONT = 23.8, FRONT_S0 = -30.05, FRONT_S1 = 26.85;

export function squareLawnFront(groundMap) {
  if (!groundMap) return;
  const [ax, az] = LAWN_AXIS, [sx, sz] = LAWN_SIDE;
  const P = (d, s) => [ax * d + sx * s, az * d + sz * s];
  groundMap.pave([...P(FRONT, FRONT_S0), ...P(FRONT, FRONT_S1), ...P(FRONT + 2.5, FRONT_S1), ...P(FRONT + 2.5, FRONT_S0)], null, { kind: 'lawn' });
}
