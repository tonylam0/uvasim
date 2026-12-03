import { existsSync } from 'node:fs';
import { readPng, readJpeg, writePng, make, blit, resize, text, fitWidth, hstack } from './img.mjs';

const ORDER = { pedestrian: 0, facade: 1, entrance: 2, oblique: 3, manual: 4, route: 5 };

export function contactSheet({ items, title, out, cols = 4, tw = 480 }) {
  const th = Math.round(tw * 0.625);
  const list = [...items].sort((a, b) => (ORDER[a.camera.kind] ?? 9) - (ORDER[b.camera.kind] ?? 9) || a.camera.id.localeCompare(b.camera.id));
  const rows = Math.ceil(list.length / cols);
  const head = 36, gap = 6;
  const sheet = make(cols * (tw + gap) - gap, head + rows * (th + gap), [24, 26, 30, 255]);
  text(sheet, title, 8, 10, [255, 255, 255, 255], 2, null);
  list.forEach((it, i) => {
    const x = (i % cols) * (tw + gap), y = head + Math.floor(i / cols) * (th + gap);
    if (!existsSync(it.file)) return;
    const img = resize(readPng(it.file), tw, th);
    blit(sheet, img, x, y);
    const c = it.camera;
    const short = c.id.split('/').pop();
    text(sheet, short, x + 6, y + 6, [255, 255, 255, 255], 2);
    if (c.occluded) text(sheet, `OCCLUDED ${c.occluded.by}`.slice(0, 36), x + 6, y + th - 22, [255, 120, 120, 255], 2);
    if (c.door) text(sheet, c.door.slice(0, 36), x + 6, y + th - 22, [255, 230, 120, 255], 2);
  });
  writePng(out, sheet);
  return out;
}

export function pairSheet({ left, leftLabel, right, rightLabel, out, w = 900 }) {
  const load = (f) => (/\.jpe?g$/i.test(f) ? readJpeg(f) : readPng(f));
  const a = fitWidth(load(left), w), b = fitWidth(load(right), w);
  const A = { ...a, data: new Uint8ClampedArray(a.data) }, B = { ...b, data: new Uint8ClampedArray(b.data) };
  text(A, leftLabel, 8, 8);
  text(B, rightLabel, 8, 8);
  writePng(out, hstack([A, B]));
  return out;
}
