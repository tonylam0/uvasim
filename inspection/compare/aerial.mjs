import { existsSync, statSync } from 'node:fs';
import { paths } from '../lib.mjs';
import { make, readJpeg } from './img.mjs';

export const TILE_M = 200, TILE_PX = 1600, TILE_MPP = TILE_M / TILE_PX;

const cache = new Map();
function tile(c, r) {
  const k = `${c}_${r}`;
  if (cache.has(k)) return cache.get(k);
  const file = paths.aerialTile(c, r);
  const img = existsSync(file) ? readJpeg(file) : null;
  if (cache.size > 12) cache.delete(cache.keys().next().value);
  cache.set(k, img);
  return img;
}

export function aerialVersion(b) {
  const parts = [];
  for (let c = Math.floor(b.x0 / TILE_M); c <= Math.floor((b.x1 - 1e-6) / TILE_M); c++)
    for (let r = Math.floor(b.z0 / TILE_M); r <= Math.floor((b.z1 - 1e-6) / TILE_M); r++) {
      const f = paths.aerialTile(c, r);
      parts.push(existsSync(f) ? `${c}_${r}:${statSync(f).mtimeMs}` : `${c}_${r}:missing`);
    }
  return parts.join(',');
}

export function aerialCrop(b, mPerPx) {
  const w = Math.round((b.x1 - b.x0) / mPerPx), h = Math.round((b.z1 - b.z0) / mPerPx);
  const out = make(w, h, [0, 0, 0, 255]);
  const k = Math.max(1, Math.round(mPerPx / TILE_MPP));
  const missing = new Set();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let rr = 0, gg = 0, bb = 0, n = 0;
      for (let sy = 0; sy < k; sy++)
        for (let sx = 0; sx < k; sx++) {
          const wx = b.x0 + x * mPerPx + (sx + 0.5) * TILE_MPP, wz = b.z0 + y * mPerPx + (sy + 0.5) * TILE_MPP;
          const c = Math.floor(wx / TILE_M), r = Math.floor(wz / TILE_M);
          const t = tile(c, r);
          if (!t) { missing.add(`${c}_${r}`); continue; }
          const px = Math.min(TILE_PX - 1, Math.floor((wx - c * TILE_M) / TILE_MPP)), py = Math.min(TILE_PX - 1, Math.floor((wz - r * TILE_M) / TILE_MPP));
          const i = (py * t.w + px) * 4;
          rr += t.data[i]; gg += t.data[i + 1]; bb += t.data[i + 2]; n++;
        }
      if (!n) continue;
      const o = (y * w + x) * 4;
      out.data[o] = rr / n; out.data[o + 1] = gg / n; out.data[o + 2] = bb / n;
    }
  }
  return { img: out, missing: [...missing] };
}

export const isCanopy = (r, g, b) => g > r + 6 && g > b + 4 && 2 * g - r - b > 22;
