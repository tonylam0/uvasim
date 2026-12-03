import { readPng, writePng, edges, distanceTransform, hstack, resize, text, drawPolyline, make } from './img.mjs';
import { aerialCrop, isCanopy } from './aerial.mjs';
import { round, inRings, ringsEdgeDist } from '../lib.mjs';

const BAND_M = 3, MATCH_M = 0.5, SEARCH_M = 2;

export function bandMask(rings, b, m, w, h, band = BAND_M) {
  const mask = new Uint8Array(w * h);
  const bpx = band / m;
  for (const r of rings)
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const ax = (r[j] - b.x0) / m, ay = (r[j + 1] - b.z0) / m, bx = (r[i] - b.x0) / m, by = (r[i + 1] - b.z0) / m;
      const ex = bx - ax, ey = by - ay, L2 = ex * ex + ey * ey || 1e-9;
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - bpx)), x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx) + bpx));
      const y0 = Math.max(0, Math.floor(Math.min(ay, by) - bpx)), y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by) + bpx));
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const t = Math.max(0, Math.min(1, ((x + 0.5 - ax) * ex + (y + 0.5 - ay) * ey) / L2));
          if (Math.hypot(ax + ex * t - x - 0.5, ay + ey * t - y - 0.5) <= bpx) mask[y * w + x] = 1;
        }
    }
  return mask;
}

function hsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const h = mx === r ? ((g - b) / d + (g < b ? 6 : 0)) * 60 : mx === g ? ((b - r) / d + 2) * 60 : ((r - g) / d + 4) * 60;
  return [h, s, l];
}

export function colourClass([r, g, b]) {
  const [h, s, l] = hsl(r, g, b);
  if (l < 0.2) return { name: 'dark', family: 'neutral' };
  if (s < 0.14 || (h > 170 && h < 260 && s < 0.3)) return { name: l > 0.72 ? 'white' : l > 0.5 ? 'light grey' : h > 170 && h < 260 ? 'blue-grey' : 'grey', family: 'neutral' };
  if (h < 40 || h >= 340) return { name: l < 0.4 ? 'brown' : 'red', family: 'warm' };
  if (h < 70) return { name: 'tan', family: 'warm' };
  if (h < 170) return { name: 'green', family: 'green' };
  if (h < 260) return { name: 'blue', family: 'neutral' };
  return { name: 'purple', family: 'other' };
}

function roofColour(game, aerial, rings, b, m, w, h) {
  const acc = { g: [0, 0, 0], a: [0, 0, 0], n: 0 };
  for (let y = 0; y < h; y += 2)
    for (let x = 0; x < w; x += 2) {
      const wx = b.x0 + (x + 0.5) * m, wz = b.z0 + (y + 0.5) * m;
      if (!inRings(wx, wz, rings) || ringsEdgeDist(wx, wz, rings) < 1.5) continue;
      const k = (y * w + x) * 4;
      if (isCanopy(aerial.data[k], aerial.data[k + 1], aerial.data[k + 2]) || isCanopy(game.data[k], game.data[k + 1], game.data[k + 2])) continue;
      for (let c = 0; c < 3; c++) { acc.g[c] += game.data[k + c]; acc.a[c] += aerial.data[k + c]; }
      acc.n++;
    }
  if (acc.n < 20) return { note: 'roof hidden by canopy' };
  const g = acc.g.map((v) => Math.round(v / acc.n)), a = acc.a.map((v) => Math.round(v / acc.n));
  const gc = colourClass(g), ac = colourClass(a);
  return { game: { rgb: g, ...gc }, aerial: { rgb: a, ...ac }, familyMatch: gc.family === ac.family, samples: acc.n, note: 'hint only: aerial white balance, shade and weathering differ' };
}

export function compareOrtho({ capture, camera, rings, out }) {
  const game = readPng(capture);
  const b = camera.ortho, m = b.mPerPx;
  const { w, h } = game;
  const { img: aerial, missing } = aerialCrop(b, m);
  if (missing.length) return { error: `aerial tiles missing: ${missing.join(', ')} (run npm run reference)` };
  const mask = bandMask(rings, b, m, w, h);
  const ge = edges(game, mask), ae = edges(aerial, mask);
  const gd = distanceTransform(ge, w, h), ad = distanceTransform(ae, w, h);
  const tol = MATCH_M / m;
  let gN = 0, gHit = 0, aN = 0, aHit = 0, bandN = 0, canopy = 0;
  for (let i = 0; i < w * h; i++) {
    if (!mask[i]) continue;
    bandN++;
    const k = i * 4;
    if (isCanopy(aerial.data[k], aerial.data[k + 1], aerial.data[k + 2])) canopy++;
    if (ge[i]) { gN++; if (ad[i] <= tol) gHit++; }
    if (ae[i]) { aN++; if (gd[i] <= tol) aHit++; }
  }
  const gPts = [];
  for (let i = 0; i < w * h; i++) if (ge[i]) gPts.push(i % w, Math.floor(i / w));
  const S = Math.round(SEARCH_M / m);
  let best = { dx: 0, dy: 0, score: -1 };
  const step = Math.max(1, Math.round(0.125 / m));
  for (let dy = -S; dy <= S; dy += step)
    for (let dx = -S; dx <= S; dx += step) {
      let s = 0, n = 0;
      for (let p = 0; p < gPts.length; p += 2) {
        const x = gPts[p] + dx, y = gPts[p + 1] + dy;
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        n++;
        if (ad[y * w + x] <= tol) s++;
      }
      const sc = n ? s / n : 0;
      if (sc > best.score + 1e-9 || (Math.abs(sc - best.score) < 1e-9 && Math.hypot(dx, dy) < Math.hypot(best.dx, best.dy))) best = { dx, dy, score: sc };
    }
  const metrics = {
    precision: round(gN ? gHit / gN : null, 3),
    recall: round(aN ? aHit / aN : null, 3),
    f1: round(gN && aN ? (2 * (gHit / gN) * (aHit / aN)) / ((gHit / gN) + (aHit / aN) || 1) : null, 3),
    bestOffset: { east: round(best.dx * m, 3), south: round(best.dy * m, 3), precisionAtBest: round(best.score, 3) },
    canopyBand: round(bandN ? canopy / bandN : null, 3),
    edgePx: { game: gN, aerial: aN },
    mPerPx: m,
    roofColour: roofColour(game, aerial, rings, b, m, w, h),
    limits: 'edges are structural only; VBMP is ground-orthorectified (tall roofs lean), flight date and sun differ from the render; roof colour is a material-family hint, never a similarity score',
  };

  const toPx = (r) => r.map((v, i) => (i % 2 ? (v - b.z0) / m : (v - b.x0) / m));
  const blend = make(w, h);
  const overlay = make(w, h, [16, 16, 16, 255]);
  for (let i = 0; i < w * h; i++) {
    const k = i * 4;
    for (let c = 0; c < 3; c++) blend.data[k + c] = (game.data[k + c] + aerial.data[k + c]) / 2;
    const gy = (aerial.data[k] + aerial.data[k + 1] + aerial.data[k + 2]) / 12;
    overlay.data[k] = overlay.data[k + 1] = overlay.data[k + 2] = gy;
    if (ge[i] && ae[i]) { overlay.data[k] = 255; overlay.data[k + 1] = 255; overlay.data[k + 2] = 255; }
    else if (ge[i]) { overlay.data[k] = 255; overlay.data[k + 1] = 40; overlay.data[k + 2] = 220; }
    else if (ae[i]) { overlay.data[k] = 40; overlay.data[k + 1] = 230; overlay.data[k + 2] = 90; }
  }
  const gameO = { ...game, data: new Uint8ClampedArray(game.data) }, aerialO = { ...aerial, data: new Uint8ClampedArray(aerial.data) };
  for (const r of rings) for (const img of [gameO, aerialO, blend]) drawPolyline(img, toPx(r), [0, 230, 255, 200], true, Math.max(1, Math.round(0.15 / m)));
  const PW = 640;
  const panels = [[gameO, 'GAME FLAT ORTHO'], [aerialO, 'VBMP AERIAL'], [blend, 'BLEND + FOOTPRINT'], [overlay, 'EDGES GAME=MAGENTA AERIAL=GREEN']].map(([img, label]) => {
    const c = resize(img, PW, Math.max(1, Math.round((img.h * PW) / img.w)));
    text(c, label, 8, 8, [255, 255, 255, 255], 2);
    return c;
  });
  const sheet = hstack(panels);
  text(sheet, `P ${metrics.precision} R ${metrics.recall} F1 ${metrics.f1} BEST OFFSET E ${metrics.bestOffset.east} S ${metrics.bestOffset.south} M  CANOPY ${metrics.canopyBand}`, 8, sheet.h - 26, [255, 230, 120, 255], 2);
  writePng(out, sheet);
  return { metrics, composite: out };
}
