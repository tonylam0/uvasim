import { readFileSync, existsSync } from 'node:fs';
import { loadDsm, loadTerrain } from '../../scripts/lidar.mjs';
import { readPng, writePng, make, hstack, resize, text, diverging, drawPolyline, pct } from './img.mjs';
import { aerialCrop, isCanopy } from './aerial.mjs';
import { inRings, ringsEdgeDist, round } from '../lib.mjs';

let dsm = null, ground = null;
const init = () => { dsm ??= loadDsm(); ground ??= loadTerrain(); };

const SCALE = 3, EDGE_SKIP = 0.6, EAVE_BAND = 2;

export function compareHeight({ capture, camera, rings, record, orthoCapture, out }) {
  init();
  if (!dsm) return { error: 'lidar DSM missing (data/lidar-dsm.bin.gz)' };
  const b = camera.ortho, m = b.mPerPx;
  const w = camera.w, h = camera.h;
  const buf = readFileSync(capture);
  const hgt = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const { img: aerial } = aerialCrop(b, 1);
  const aw = aerial.w;
  const cells = [];
  let gameTop = -Infinity;
  for (const v of hgt) if (!Number.isNaN(v)) gameTop = Math.max(gameTop, v);
  const xs0 = Math.ceil(b.x0 - dsm.X0) + dsm.X0, zs0 = Math.ceil(b.z0 - dsm.Z0) + dsm.Z0;
  for (let cz = zs0; cz + 1 <= b.z1; cz += 1)
    for (let cx = xs0; cx + 1 <= b.x1; cx += 1) {
      const x = cx + 0.5, z = cz + 0.5;
      if (!inRings(x, z, rings)) continue;
      const ed = ringsEdgeDist(x, z, rings);
      if (ed < EDGE_SKIP) continue;
      const d = dsm.at(x, z);
      if (d == null) continue;
      let g = -Infinity, any = false;
      const px0 = Math.floor((cx - b.x0) / m), py0 = Math.floor((cz - b.z0) / m), n = Math.round(1 / m);
      for (let py = py0; py < py0 + n && py < h; py++)
        for (let px = px0; px < px0 + n && px < w; px++) {
          const v = hgt[py * w + px];
          if (!Number.isNaN(v)) { any = true; g = Math.max(g, v); }
        }
      const ground0 = ground(x, z);
      if (!any) g = ground0;
      const ax = Math.floor(cx - b.x0), ay = Math.floor(cz - b.z0);
      const ak = (Math.min(aerial.h - 1, ay) * aw + Math.min(aw - 1, ax)) * 4;
      const green = isCanopy(aerial.data[ak], aerial.data[ak + 1], aerial.data[ak + 2]);
      const canopy = (Number.isFinite(gameTop) && d > gameTop + 1.5) || (green && d > g + 1);
      cells.push({ cx, cz, x, z, ed, dsm: d, game: g, missing: !any, canopy, diff: g - d });
    }
  const used = cells.filter((c) => !c.canopy);
  const diffs = used.map((c) => c.diff).sort((a, b2) => a - b2);
  const abs = used.map((c) => Math.abs(c.diff)).sort((a, b2) => a - b2);
  const med = pct(diffs, 0.5);
  const resid = used.map((c) => Math.abs(c.diff - med)).sort((a, b2) => a - b2);
  const eave = used.filter((c) => c.ed < EAVE_BAND).map((c) => c.diff).sort((a, b2) => a - b2);
  const inner = used.filter((c) => c.ed >= EAVE_BAND).map((c) => c.diff).sort((a, b2) => a - b2);
  const beyond1 = used.length ? used.filter((c) => Math.abs(c.diff) > 1).length / used.length : null;
  const shapeResidual = pct(resid, 0.9);
  const missing = used.length ? used.filter((c) => c.missing).length / used.length : null;
  const metrics = {
    cells: cells.length, used: used.length, canopyExcluded: cells.length - used.length,
    medianDiff: round(med), medianAbs: round(pct(abs, 0.5)), p90Abs: round(pct(abs, 0.9)),
    beyond1m: round(beyond1, 3), eaveBandMedian: round(pct(eave, 0.5)), interiorMedian: round(pct(inner, 0.5)),
    shapeResidualP90: round(shapeResidual), missingMassing: round(missing, 3),
    roofShapeSuspect: shapeResidual != null && shapeResidual > 1 && beyond1 > 0.25,
    sign: 'game minus DSM (m); positive = game higher',
    limits: 'DSM is the 2015 survey (first return, 1 m); inventory eave/ridge already come from it, so this tests the roof form the game builds, not the source heights; canopy cells excluded',
  };

  const base = orthoCapture && existsSync(orthoCapture) ? readPng(orthoCapture) : null;
  const OW = base ? base.w : Math.round((b.x1 - b.x0) / 0.125), OH = base ? base.h : Math.round((b.z1 - b.z0) / 0.125);
  const om = (b.x1 - b.x0) / OW;
  const heat = make(OW, OH, [40, 40, 40, 255]);
  if (base) for (let i = 0; i < OW * OH; i++) {
    const k = i * 4, gy = (base.data[k] + base.data[k + 1] + base.data[k + 2]) / 3;
    heat.data[k] = heat.data[k + 1] = heat.data[k + 2] = 60 + gy * 0.45;
  }
  const lo = Math.min(...used.map((c) => Math.min(c.dsm, c.game)), Infinity), hi = Math.max(...used.map((c) => Math.max(c.dsm, c.game)), -Infinity);
  const gH = make(OW, OH, [20, 20, 24, 255]), dH = make(OW, OH, [20, 20, 24, 255]);
  const shade = (v) => (Number.isFinite(lo) && hi > lo ? 30 + (225 * (v - lo)) / (hi - lo) : 128);
  for (const c of cells) {
    const x0 = Math.floor((c.cx - b.x0) / om), y0 = Math.floor((c.cz - b.z0) / om), n = Math.round(1 / om);
    const col = c.canopy ? [90, 160, 90] : diverging(c.diff, SCALE);
    for (let y = y0; y < y0 + n && y < OH; y++)
      for (let x = x0; x < x0 + n && x < OW; x++) {
        const k = (y * OW + x) * 4;
        heat.data[k] = heat.data[k] * 0.25 + col[0] * 0.75; heat.data[k + 1] = heat.data[k + 1] * 0.25 + col[1] * 0.75; heat.data[k + 2] = heat.data[k + 2] * 0.25 + col[2] * 0.75;
        const gv = shade(c.game), dv = shade(c.dsm);
        gH.data[k] = gH.data[k + 1] = gH.data[k + 2] = gv;
        dH.data[k] = dH.data[k + 1] = dH.data[k + 2] = c.canopy ? 0 : dv;
        if (c.canopy) { dH.data[k + 1] = 120; }
      }
  }
  const toPx = (r) => r.map((v, i) => (i % 2 ? (v - b.z0) / om : (v - b.x0) / om));
  for (const r of rings) for (const img of [heat, gH, dH]) drawPolyline(img, toPx(r), [0, 230, 255, 220], true, 2);
  const PW = 640;
  const panels = [[gH, 'GAME HEIGHT'], [dH, 'LIDAR DSM 2015, GREEN=CANOPY'], [heat, 'GAME MINUS DSM']].map(([img, label]) => {
    const c = resize(img, PW, Math.max(1, Math.round((img.h * PW) / img.w)));
    text(c, label, 8, 8, [255, 255, 255, 255], 2);
    return c;
  });
  const legend = make(60, panels[0].h, [24, 26, 30, 255]);
  for (let y = 20; y < legend.h - 20; y++) {
    const v = SCALE - (2 * SCALE * (y - 20)) / (legend.h - 40);
    const col = diverging(v, SCALE);
    for (let x = 10; x < 30; x++) { const k = (y * 60 + x) * 4; legend.data[k] = col[0]; legend.data[k + 1] = col[1]; legend.data[k + 2] = col[2]; }
  }
  text(legend, `+${SCALE}`, 32, 14, [255, 255, 255, 255], 1, null);
  text(legend, `-${SCALE}`, 32, legend.h - 26, [255, 255, 255, 255], 1, null);
  const sheet = hstack([...panels, legend]);
  text(sheet, `MED ${metrics.medianDiff} MEDABS ${metrics.medianAbs} P90 ${metrics.p90Abs} >1M ${metrics.beyond1m} EAVE ${metrics.eaveBandMedian} SHAPE ${metrics.shapeResidualP90}${metrics.roofShapeSuspect ? ' ROOF SHAPE SUSPECT' : ''}`, 8, sheet.h - 26, [255, 230, 120, 255], 2);
  writePng(out, sheet);
  return { metrics, composite: out };
}
