// Paints the OSM ground layers (grass, pitches, water, roads, brick walks, building
// footprints) into ONE canvas. That canvas is both:
//   - the terrain texture (drapes perfectly over hills: no z-fighting, 0 extra draw calls)
//   - the minimap source image
import * as THREE from 'three';
import { PALETTE } from './world.js';

const MAX_TEX = 4096;

const hex = (n) => '#' + n.toString(16).padStart(6, '0');

export function buildGroundMap(data, terrain, renderer) {
  const ox = terrain.minX, oz = terrain.minZ;
  const widthM = terrain.maxX - terrain.minX, heightM = terrain.maxZ - terrain.minZ;
  const maxTex = Math.min(MAX_TEX, renderer.capabilities.maxTextureSize);
  const scale = Math.min(maxTex / widthM, maxTex / heightM); // px per metre
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(widthM * scale);
  canvas.height = Math.round(heightM * scale);
  const c = canvas.getContext('2d');

  const path = (p, close) => {
    c.beginPath();
    for (let i = 0; i < p.length; i += 2) {
      const x = (p[i] - ox) * scale, y = (p[i + 1] - oz) * scale;
      i ? c.lineTo(x, y) : c.moveTo(x, y);
    }
    if (close) c.closePath();
  };

  // Base ground + soft noise so big lawns don't look like flat plastic.
  c.fillStyle = hex(PALETTE.ground);
  c.fillRect(0, 0, canvas.width, canvas.height);
  const noise = makeNoisePattern(c);

  const fills = {
    grass: PALETTE.grass, wood: PALETTE.wood, pitch: PALETTE.pitch,
    parking: PALETTE.parking, water: PALETTE.water,
  };
  // Big areas first so small ones (pitches inside parks) paint over them.
  const areas = [...data.areas].sort((a, b) => b.p.length - a.p.length);
  for (const a of areas) {
    c.fillStyle = hex(fills[a.k] ?? PALETTE.grass);
    path(a.p, true);
    c.fill();
  }
  c.fillStyle = noise;
  c.globalAlpha = 0.5;
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.globalAlpha = 1;

  c.lineCap = c.lineJoin = 'round';
  // Road kerbs, then asphalt, then brick walks on top.
  c.strokeStyle = hex(PALETTE.roadEdge);
  for (const r of data.roads) { c.lineWidth = (r.w + 1) * scale; path(r.p); c.stroke(); }
  c.strokeStyle = hex(PALETTE.road);
  for (const r of data.roads) { c.lineWidth = r.w * scale; path(r.p); c.stroke(); }
  c.strokeStyle = hex(PALETTE.path);
  for (const r of data.paths) { c.lineWidth = Math.max(r.w * scale, 1.5); path(r.p); c.stroke(); }

  // Footprints: a dark halo works as cheap contact shadow / AO at wall bases in 3D,
  // and makes buildings readable on the minimap.
  // Building outlines whose parts don't cover them all (terraces, porches): stone paving.
  c.fillStyle = '#a9a294';
  for (const b of data.outlines || []) { path(b.p, true); c.fill(); }
  c.fillStyle = hex(PALETTE.footprint);
  c.strokeStyle = 'rgba(40, 30, 25, 0.35)';
  c.lineWidth = 2.2 * scale;
  for (const b of data.buildings) { if (b.t === 'roof' || b.m > 0) continue; path(b.p, true); c.stroke(); c.fill(); }

  // Surface mask for detail shaders and grass placement: R = lawn, G = brick walk, B = asphalt.
  const mask = document.createElement('canvas');
  mask.width = canvas.width;
  mask.height = canvas.height;
  const mc = mask.getContext('2d');
  const mpath = (p, close) => {
    mc.beginPath();
    for (let i = 0; i < p.length; i += 2) {
      const x = (p[i] - ox) * scale, y = (p[i + 1] - oz) * scale;
      i ? mc.lineTo(x, y) : mc.moveTo(x, y);
    }
    if (close) mc.closePath();
  };
  mc.fillStyle = '#ff0000';
  mc.fillRect(0, 0, mask.width, mask.height);
  for (const a of data.areas) {
    if (a.k !== 'parking' && a.k !== 'water') continue;
    mc.fillStyle = a.k === 'parking' ? '#0000ff' : '#000000';
    mpath(a.p, true);
    mc.fill();
  }
  mc.lineCap = mc.lineJoin = 'round';
  mc.strokeStyle = '#0000ff';
  for (const r of data.roads) { mc.lineWidth = (r.w + 1) * scale; mpath(r.p); mc.stroke(); }
  mc.strokeStyle = '#00ff00';
  for (const r of data.paths) { mc.lineWidth = Math.max(r.w * scale, 1.5); mpath(r.p); mc.stroke(); }
  mc.fillStyle = '#000000';
  for (const b of data.buildings) { if (b.t === 'roof' || b.m > 0) continue; mpath(b.p, true); mc.fill(); }
  const maskTexture = new THREE.CanvasTexture(mask);
  maskTexture.generateMipmaps = true;
  maskTexture.minFilter = THREE.LinearMipmapLinearFilter;

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  return { canvas, texture, maskTexture, ox, oz, widthM, heightM, scale };
}

function makeNoisePattern(ctx) {
  const n = 256;
  const tile = document.createElement('canvas');
  tile.width = tile.height = n;
  const t = tile.getContext('2d');
  const img = t.createImageData(n, n);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < n * n; i++) {
    const v = rnd();
    const light = v > 0.5;
    img.data[i * 4] = light ? 255 : 20;
    img.data[i * 4 + 1] = light ? 255 : 40;
    img.data[i * 4 + 2] = light ? 230 : 10;
    img.data[i * 4 + 3] = Math.abs(v - 0.5) * 2 > 0.6 ? 26 : 0;
  }
  t.putImageData(img, 0, 0);
  return ctx.createPattern(tile, 'repeat');
}
