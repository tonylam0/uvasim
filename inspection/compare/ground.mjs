import { readFileSync, existsSync } from 'node:fs';
import { loadDsm, loadTerrain } from '../../scripts/lidar.mjs';
import { readPng, writePng, make, hstack, vstack, resize, text, fillRect, drawPolyline } from './img.mjs';
import { aerialCrop } from './aerial.mjs';
import { inRings, round } from '../lib.mjs';

export const CLASSES = ['none', 'vegetation', 'brick', 'light paving', 'dark paving', 'soil/mulch', 'water'];
const FAMILY = [0, 1, 2, 3, 3, 5, 6];
const SWATCH = [[0, 0, 0], [70, 150, 60], [178, 72, 50], [235, 232, 222], [95, 98, 104], [110, 78, 50], [60, 130, 200]];
const CELL = 0.5, MIN_ZONE = 4, MIN_SHARE = 0.55;

let dsm = null, ground = null;
const init = () => { dsm ??= loadDsm(); ground ??= loadTerrain(); };

export function classify(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), v = mx / 255;
  if (v < 0.3) return 0;
  const s = mx ? (mx - mn) / mx : 0;
  if (v > 0.92 && s < 0.05) return 0;
  let h = 0;
  if (mx !== mn) {
    if (mx === r) h = ((g - b) / (mx - mn)) * 60;
    else if (mx === g) h = (2 + (b - r) / (mx - mn)) * 60;
    else h = (4 + (r - g) / (mx - mn)) * 60;
    if (h < 0) h += 360;
  }
  if (b > g + 10 && b > r + 30 && s > 0.3) return 6;
  if (s < 0.14) return v > 0.56 ? 3 : 4;
  if (h >= 45 && h <= 170 && s > 0.15) return 1;
  if ((h >= 340 || h <= 35) && s >= 0.17) return v < 0.36 && h > 15 ? 5 : 2;
  if (h > 35 && h < 45) return v < 0.42 ? 5 : s < 0.3 ? 3 : 0;
  return 0;
}

export function compareGround({ capture, camera, heightCapture, heightCamera, footprints, focus, out, aerialDate }) {
  init();
  const b = camera.ortho, m = b.mPerPx;
  const game = readPng(capture);
  const { img: aerial } = aerialCrop(b, m);
  let hgt = null, hb = null;
  if (heightCapture && existsSync(heightCapture)) {
    const buf = readFileSync(heightCapture);
    hgt = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    hb = heightCamera;
  }
  const gameHeight = (x, z) => {
    if (!hgt) return null;
    const px = Math.floor((x - hb.ortho.x0) / hb.ortho.mPerPx), py = Math.floor((z - hb.ortho.z0) / hb.ortho.mPerPx);
    if (px < 0 || py < 0 || px >= hb.w || py >= hb.h) return null;
    const v = hgt[py * hb.w + px];
    return Number.isNaN(v) ? null : v;
  };
  const W = game.w, H = game.h;
  const cw = Math.floor((b.x1 - b.x0) / CELL), ch = Math.floor((b.z1 - b.z0) / CELL);
  const per = Math.round(CELL / m);
  const cells = new Array(cw * ch).fill(null);
  const G = new Uint8Array(cw * ch), A = new Uint8Array(cw * ch);
  const pairs = {};
  let usable = 0;
  const major = (c, n) => {
    const fam = new Array(7).fill(0);
    for (let k = 1; k < 7; k++) fam[FAMILY[k]] += c[k];
    let best = 0;
    for (let k = 1; k < 7; k++) if (c[k] > (best ? c[best] : 0)) best = k;
    return best && fam[FAMILY[best]] / n >= MIN_SHARE ? best : 0;
  };
  for (let cy = 0; cy < ch; cy++)
    for (let cx = 0; cx < cw; cx++) {
      const x = b.x0 + (cx + 0.5) * CELL, z = b.z0 + (cy + 0.5) * CELL;
      if (inRings(x, z, footprints)) continue;
      const dtm = ground(x, z);
      const surf = dsm?.at(x, z);
      if (surf && surf - dtm > 0.8) continue;
      const gh = gameHeight(x, z);
      if (gh != null && gh - dtm > 0.6) continue;
      const cg = new Array(7).fill(0), ca = new Array(7).fill(0);
      let n = 0;
      for (let py = cy * per; py < (cy + 1) * per && py < H; py++)
        for (let px = cx * per; px < (cx + 1) * per && px < W; px++) {
          const i = (py * W + px) * 4;
          cg[classify(game.data[i], game.data[i + 1], game.data[i + 2])]++;
          ca[classify(aerial.data[i], aerial.data[i + 1], aerial.data[i + 2])]++;
          n++;
        }
      G[cy * cw + cx] = major(cg, n);
      A[cy * cw + cx] = major(ca, n);
    }
  const settled = (M, cx, cy) => {
    const f = FAMILY[M[cy * cw + cx]];
    let k = 0;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= cw || ny >= ch) continue;
        const v = M[ny * cw + nx];
        if (!v) continue;
        if (FAMILY[v] !== f) return false;
        k++;
      }
    return k >= 6;
  };
  for (let cy = 0; cy < ch; cy++)
    for (let cx = 0; cx < cw; cx++) {
      const i = cy * cw + cx, g = G[i], a = A[i];
      if (!g || !a || !settled(G, cx, cy) || !settled(A, cx, cy)) continue;
      usable++;
      const bad = FAMILY[g] !== FAMILY[a];
      cells[i] = { g, a, bad, x: b.x0 + (cx + 0.5) * CELL, z: b.z0 + (cy + 0.5) * CELL };
      if (bad) { const k = `${CLASSES[g]} -> ${CLASSES[a]}`; pairs[k] = round((pairs[k] || 0) + CELL * CELL, 2); }
    }
  const seen = new Uint8Array(cw * ch);
  const zones = [];
  for (let i = 0; i < cells.length; i++) {
    if (!cells[i]?.bad || seen[i]) continue;
    const stack = [i], members = [];
    seen[i] = 1;
    while (stack.length) {
      const j = stack.pop();
      members.push(j);
      const jx = j % cw, jy = (j / cw) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = jx + dx, ny = jy + dy;
        if (nx < 0 || ny < 0 || nx >= cw || ny >= ch) continue;
        const k = ny * cw + nx;
        if (seen[k] || !cells[k]?.bad) continue;
        seen[k] = 1;
        stack.push(k);
      }
    }
    if (members.length * CELL * CELL < MIN_ZONE) continue;
    const tally = (key) => { const t = {}; for (const j of members) t[cells[j][key]] = (t[cells[j][key]] || 0) + 1; return +Object.entries(t).sort((p, q) => q[1] - p[1])[0][0]; };
    let sx = 0, sz = 0;
    for (const j of members) { sx += cells[j].x; sz += cells[j].z; }
    const zx = sx / members.length, zz = sz / members.length;
    const dFocus = focus ? Math.min(...focus.map((r) => { let d = Infinity; for (let k = 0; k < r.length; k += 2) d = Math.min(d, Math.hypot(r[k] - zx, r[k + 1] - zz)); return d; })) : 0;
    zones.push({ x: round(zx, 1), z: round(zz, 1), area: round(members.length * CELL * CELL, 1), game: CLASSES[tally('g')], aerial: CLASSES[tally('a')], dFocus: round(dFocus, 1) });
  }
  zones.sort((p, q) => q.area - p.area);
  const bad = cells.filter((c) => c?.bad).length;
  const metrics = {
    area: round(usable * CELL * CELL, 1), mismatchFrac: usable ? round(bad / usable, 3) : null,
    mismatchArea: round(bad * CELL * CELL, 1), pairs, zones: zones.slice(0, 10),
    note: `ground outside footprints, 0.5 m cells compared only where both images agree with their neighbours (edges skipped), trees/buildings/furniture masked by lidar DSM and the game height pass, shadowed pixels skipped; classes: vegetation, brick, neutral paving (light or dark), soil/mulch, water${aerialDate ? `; aerial ${aerialDate}` : ''}`,
  };
  let composite = null;
  if (out) {
    const over = make(W, H);
    for (let i = 0; i < W * H; i++) {
      const y = (aerial.data[i * 4] * 0.3 + aerial.data[i * 4 + 1] * 0.59 + aerial.data[i * 4 + 2] * 0.11) * 0.55 + 60;
      over.data[i * 4] = over.data[i * 4 + 1] = over.data[i * 4 + 2] = y;
      over.data[i * 4 + 3] = 255;
    }
    for (let cy = 0; cy < ch; cy++)
      for (let cx = 0; cx < cw; cx++) {
        const c = cells[cy * cw + cx];
        if (!c?.bad) continue;
        const sw = SWATCH[c.g], sa = SWATCH[c.a];
        for (let py = cy * per; py < (cy + 1) * per && py < H; py++)
          for (let px = cx * per; px < (cx + 1) * per && px < W; px++) {
            const top = (px - cx * per) + (py - cy * per) < per;
            const s = top ? sw : sa, o = (py * W + px) * 4;
            over.data[o] = s[0]; over.data[o + 1] = s[1]; over.data[o + 2] = s[2];
          }
      }
    for (const r of focus || []) drawPolyline(over, r.map((v, k) => (k % 2 ? (v - b.z0) / m : (v - b.x0) / m)), [0, 230, 255, 220], true, 2);
    const pw = 640;
    const panels = [game, aerial, over].map((im) => resize(im, pw, Math.round((im.h * pw) / im.w)));
    const row = hstack(panels);
    const legend = make(row.w, 64, [24, 26, 30, 255]);
    text(legend, `GROUND: GAME | AERIAL | MISMATCH (UPPER TRIANGLE GAME, LOWER AERIAL)  ${metrics.mismatchArea} OF ${metrics.area} M2 DIFFER`, 8, 8, [235, 238, 242, 255], 2, null);
    let lx = 8;
    for (let k = 1; k < 7; k++) {
      fillRect(legend, lx, 36, 18, 14, [...SWATCH[k], 255]);
      lx += 24 + text(legend, CLASSES[k], lx + 24, 37, [235, 238, 242, 255], 2, null) + 18;
    }
    composite = out;
    writePng(out, vstack([row, legend]));
  }
  return { metrics, composite };
}
