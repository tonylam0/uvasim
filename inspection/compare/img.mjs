import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import pngjs from 'pngjs';
import jpeg from 'jpeg-js';

const { PNG } = pngjs;

export const make = (w, h, fill = [0, 0, 0, 255]) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = fill[0]; data[i + 1] = fill[1]; data[i + 2] = fill[2]; data[i + 3] = fill[3]; }
  return { w, h, data };
};

export function readPng(file) {
  const png = PNG.sync.read(readFileSync(file));
  return { w: png.width, h: png.height, data: new Uint8ClampedArray(png.data.buffer, png.data.byteOffset, png.data.length) };
}

export function readJpeg(file) {
  const j = jpeg.decode(readFileSync(file), { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 1024 });
  return { w: j.width, h: j.height, data: new Uint8ClampedArray(j.data.buffer, j.data.byteOffset, j.data.length) };
}

export function writePng(file, img) {
  mkdirSync(dirname(file), { recursive: true });
  const png = new PNG({ width: img.w, height: img.h });
  png.data = Buffer.from(img.data.buffer, img.data.byteOffset, img.data.length);
  writeFileSync(file, PNG.sync.write(png));
}

export function writeJpeg(file, img, quality = 82) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, jpeg.encode({ width: img.w, height: img.h, data: Buffer.from(img.data.buffer, img.data.byteOffset, img.data.length) }, quality).data);
}

export function resize(img, w, h) {
  const out = make(w, h);
  const sx = img.w / w, sy = img.h / h;
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      let r = 0, g = 0, b = 0, n = 0;
      for (let yy = y0; yy < y1 && yy < img.h; yy++)
        for (let xx = x0; xx < x1 && xx < img.w; xx++) {
          const k = (yy * img.w + xx) * 4;
          r += img.data[k]; g += img.data[k + 1]; b += img.data[k + 2]; n++;
        }
      const o = (y * w + x) * 4;
      out.data[o] = r / n; out.data[o + 1] = g / n; out.data[o + 2] = b / n; out.data[o + 3] = 255;
    }
  }
  return out;
}

export const fitWidth = (img, w) => (img.w <= w ? img : resize(img, w, Math.max(1, Math.round((img.h * w) / img.w))));

export function blit(dst, src, ox, oy) {
  for (let y = 0; y < src.h; y++) {
    const dy = oy + y;
    if (dy < 0 || dy >= dst.h) continue;
    for (let x = 0; x < src.w; x++) {
      const dx = ox + x;
      if (dx < 0 || dx >= dst.w) continue;
      const s = (y * src.w + x) * 4, d = (dy * dst.w + dx) * 4;
      dst.data[d] = src.data[s]; dst.data[d + 1] = src.data[s + 1]; dst.data[d + 2] = src.data[s + 2]; dst.data[d + 3] = 255;
    }
  }
}

export function gray(img) {
  const g = new Float32Array(img.w * img.h);
  for (let i = 0, k = 0; i < g.length; i++, k += 4) g[i] = 0.299 * img.data[k] + 0.587 * img.data[k + 1] + 0.114 * img.data[k + 2];
  return g;
}

export function sobel(g, w, h) {
  const mag = new Float32Array(w * h), dir = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = -g[i - w - 1] - 2 * g[i - 1] - g[i + w - 1] + g[i - w + 1] + 2 * g[i + 1] + g[i + w + 1];
      const gy = -g[i - w - 1] - 2 * g[i - w] - g[i - w + 1] + g[i + w - 1] + 2 * g[i + w] + g[i + w + 1];
      mag[i] = Math.hypot(gx, gy);
      const a = ((Math.atan2(gy, gx) * 180) / Math.PI + 180) % 180;
      dir[i] = a < 22.5 || a >= 157.5 ? 0 : a < 67.5 ? 1 : a < 112.5 ? 2 : 3;
    }
  return { mag, dir };
}

export function edges(img, mask, pct = 0.8, minMag = 40) {
  const { w, h } = img;
  const g = gray(img);
  const { mag, dir } = sobel(g, w, h);
  const vals = [];
  for (let i = 0; i < mag.length; i++) if (mask[i] && mag[i] > 0) vals.push(mag[i]);
  vals.sort((a, b) => a - b);
  const thr = Math.max(minMag, vals.length ? vals[Math.floor(vals.length * pct)] : minMag);
  const out = new Uint8Array(w * h);
  const off = [[1, 0], [1, -1], [0, 1], [1, 1]];
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!mask[i] || mag[i] < thr) continue;
      const [ox, oy] = dir[i] === 1 ? [1, 1] : dir[i] === 3 ? [1, -1] : off[dir[i]];
      if (mag[i] >= mag[i + oy * w + ox] && mag[i] >= mag[i - oy * w - ox]) out[i] = 1;
    }
  return out;
}

export function distanceTransform(bin, w, h) {
  const INF = 1e9, d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = bin[i] ? 0 : INF;
  const a = 1, b = Math.SQRT2;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (x > 0) d[i] = Math.min(d[i], d[i - 1] + a);
      if (y > 0) {
        d[i] = Math.min(d[i], d[i - w] + a);
        if (x > 0) d[i] = Math.min(d[i], d[i - w - 1] + b);
        if (x < w - 1) d[i] = Math.min(d[i], d[i - w + 1] + b);
      }
    }
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (x < w - 1) d[i] = Math.min(d[i], d[i + 1] + a);
      if (y < h - 1) {
        d[i] = Math.min(d[i], d[i + w] + a);
        if (x < w - 1) d[i] = Math.min(d[i], d[i + w + 1] + b);
        if (x > 0) d[i] = Math.min(d[i], d[i + w - 1] + b);
      }
    }
  return d;
}

export function drawPolyline(img, pts, color, closed = true, width = 1) {
  const n = pts.length / 2;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const j = (i + 1) % n;
    line(img, pts[i * 2], pts[i * 2 + 1], pts[j * 2], pts[j * 2 + 1], color, width);
  }
}

export function line(img, x0, y0, x1, y1, color, width = 1) {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
  const r = Math.floor(width / 2);
  for (let s = 0; s <= steps; s++) {
    const x = Math.round(x0 + ((x1 - x0) * s) / steps), y = Math.round(y0 + ((y1 - y0) * s) / steps);
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) setPx(img, x + dx, y + dy, color);
  }
}

export function setPx(img, x, y, c) {
  if (x < 0 || y < 0 || x >= img.w || y >= img.h) return;
  const k = (y * img.w + x) * 4;
  const a = c[3] == null ? 1 : c[3] / 255;
  img.data[k] = img.data[k] * (1 - a) + c[0] * a;
  img.data[k + 1] = img.data[k + 1] * (1 - a) + c[1] * a;
  img.data[k + 2] = img.data[k + 2] * (1 - a) + c[2] * a;
}

export function fillRect(img, x, y, w, h, c) {
  for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) setPx(img, xx, yy, c);
}

const GLYPHS = {
  A: '01110100011000111111100011000110001', B: '11110100011000111110100011000111110', C: '01110100011000010000100001000101110',
  D: '11110100011000110001100011000111110', E: '11111100001000011110100001000011111', F: '11111100001000011110100001000010000',
  G: '01110100011000010111100011000101111', H: '10001100011000111111100011000110001', I: '01110001000010000100001000010001110',
  J: '00111000100001000010000101001001100', K: '10001100101010011000101001001010001', L: '10000100001000010000100001000011111',
  M: '10001110111010110101100011000110001', N: '10001100011100110101100111000110001', O: '01110100011000110001100011000101110',
  P: '11110100011000111110100001000010000', Q: '01110100011000110001101011001001101', R: '11110100011000111110101001001010001',
  S: '01111100001000001110000010000111110', T: '11111001000010000100001000010000100', U: '10001100011000110001100011000101110',
  V: '10001100011000110001100010101000100', W: '10001100011000110101101011010101010', X: '10001100010101000100010101000110001',
  Y: '10001100010101000100001000010000100', Z: '11111000010001000100010001000011111',
  0: '01110100011001110101110011000101110', 1: '00100011000010000100001000010001110', 2: '01110100010000100010001000100011111',
  3: '11111000100010000010000011000101110', 4: '00010001100101010010111110001000010', 5: '11111100001111000001000011000101110',
  6: '00110010001000011110100011000101110', 7: '11111000010001000100010000100001000', 8: '01110100011000101110100011000101110',
  9: '01110100011000101111000010001001100', '-': '00000000000000011111000000000000000', '/': '00001000010001000100010001000010000',
  '.': '00000000000000000000000000110001100', ':': '00000011000110000000011000110000000', _: '00000000000000000000000000000011111',
  '(': '00010001000100001000010000010000010', ')': '01000001000001000010000100010001000', '%': '11000110010001000100010001001100011',
  '+': '00000001000010011111001000010000000', '=': '00000000001111100000111110000000000', ',': '00000000000000000000001100010001000',
  "'": '01100001000100000000000000000000000', '#': '01010010101111101010111110101001010', '>': '10000010000010000010001000100010000',
  '<': '00001000100010001000001000001000001', '|': '00100001000010000100001000010000100', '[': '01110010000100001000010000100001110',
  ']': '01110000100001000010000100001001110', '?': '01110100010000100010001000000000100', '!': '00100001000010000100001000000000100',
};

export function text(img, str, x, y, color = [255, 255, 255, 255], scale = 2, bg = [0, 0, 0, 170]) {
  const s = String(str).toUpperCase();
  const cw = 6 * scale, h = 9 * scale;
  if (bg) fillRect(img, x - scale, y - scale, s.length * cw + scale, h, bg);
  for (let i = 0; i < s.length; i++) {
    const g = GLYPHS[s[i]];
    if (!g) continue;
    for (let r = 0; r < 7; r++)
      for (let c = 0; c < 5; c++)
        if (g[r * 5 + c] === '1') fillRect(img, x + i * cw + c * scale, y + r * scale, scale, scale, color);
  }
  return s.length * cw;
}

export function hstack(panels, gap = 6, bg = [24, 26, 30, 255]) {
  const h = Math.max(...panels.map((p) => p.h));
  const w = panels.reduce((a, p) => a + p.w, 0) + gap * (panels.length - 1);
  const out = make(w, h, bg);
  let x = 0;
  for (const p of panels) { blit(out, p, x, 0); x += p.w + gap; }
  return out;
}

export function vstack(panels, gap = 6, bg = [24, 26, 30, 255]) {
  const w = Math.max(...panels.map((p) => p.w));
  const h = panels.reduce((a, p) => a + p.h, 0) + gap * (panels.length - 1);
  const out = make(w, h, bg);
  let y = 0;
  for (const p of panels) { blit(out, p, 0, y); y += p.h + gap; }
  return out;
}

export function diverging(v, scale) {
  const t = Math.max(-1, Math.min(1, v / scale));
  if (t < 0) return [Math.round(255 * (1 + t)), Math.round(255 * (1 + t * 0.6)), 255];
  return [255, Math.round(255 * (1 - t * 0.8)), Math.round(255 * (1 - t))];
}

export const pct = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))] : null);
