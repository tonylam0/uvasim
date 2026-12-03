// Paints the OSM ground layers (grass, pitches, water, roads, brick walks, building
// footprints) into ONE canvas. That canvas is both:
//   - the terrain texture (drapes perfectly over hills: no z-fighting, 0 extra draw calls)
//   - the minimap source image
import * as THREE from 'three';
import { PALETTE, rotundaParts } from './world.js';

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

  const G = data.ground; // UVA basemap (scripts/fetch-uva-basemap.mjs), when present
  const feat = (ctx, rings) => {
    ctx.beginPath();
    for (const p of rings) {
      for (let i = 0; i < p.length; i += 2) {
        const x = (p[i] - ox) * scale, y = (p[i + 1] - oz) * scale;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.closePath();
    }
  };
  const fillAll = (ctx, list, col) => { ctx.fillStyle = col; for (const f of list || []) { feat(ctx, f); ctx.fill('evenodd'); } };
  const segs = (ctx, list, col, w) => {
    if (!list) return;
    ctx.strokeStyle = col; ctx.lineWidth = w; ctx.beginPath();
    for (let i = 0; i < list.length; i += 4) {
      ctx.moveTo((list[i] - ox) * scale, (list[i + 1] - oz) * scale);
      ctx.lineTo((list[i + 2] - ox) * scale, (list[i + 3] - oz) * scale);
    }
    ctx.stroke();
  };
  const ASPHALT = ['roads', 'parking', 'drive'];
  const BED = '#5e4a38', GROUNDCOVER = '#4f6e3a', CONCRETE = '#c3bfb5';

  // Base ground + soft noise so big lawns don't look like flat plastic.
  c.fillStyle = hex(PALETTE.ground);
  c.fillRect(0, 0, canvas.width, canvas.height);
  const noise = makeNoisePattern(c);

  const fills = {
    grass: PALETTE.grass, wood: PALETTE.wood, pitch: PALETTE.pitch,
    parking: PALETTE.parking, water: PALETTE.water, plaza: PALETTE.path,
  };
  // Big areas first so small ones (pitches inside parks) paint over them.
  const areas = [...data.areas].sort((a, b) => b.p.length - a.p.length);
  for (const a of areas) {
    c.fillStyle = hex(fills[a.k] ?? PALETTE.grass);
    path(a.p, true);
    c.fill();
  }
  // UVA basemap ground cover over the OSM areas: exact lawns, planting beds, pitches,
  // water and asphalt
  if (G) {
    fillAll(c, G.turf, hex(PALETTE.grass));
    fillAll(c, G.groundcover, GROUNDCOVER);
    fillAll(c, G.beds, BED);
    fillAll(c, G.athletic, hex(PALETTE.pitch));
    fillAll(c, G.water, hex(PALETTE.water));
    for (const k of ASPHALT) fillAll(c, G[k], hex(PALETTE.road));
    fillAll(c, G.noParking, '#6e7176');
  }
  c.fillStyle = noise;
  c.globalAlpha = 0.5;
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.globalAlpha = 1;

  c.lineCap = c.lineJoin = 'round';
  const uva = data.uvaPaths || [];
  const MATCOL = { a: '#5d6066', g: '#b3a588', w: '#7a5c40', c: '#b9b4aa', b: hex(PALETTE.path) };
  // Walk material inside the basemap's exact walk outlines: concrete by default; brick where
  // OSM maps a brick plaza or UVA's path survey says brick (centre lines, widened to fill
  // the outline, clipped to it).
  const walkMaterial = (ctx, col) => {
    ctx.save();
    ctx.beginPath();
    for (const f of G.walk) for (const p of f) {
      for (let i = 0; i < p.length; i += 2) {
        const x = (p[i] - ox) * scale, y = (p[i + 1] - oz) * scale;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.closePath();
    }
    ctx.clip('evenodd');
    ctx.fillStyle = col.c;
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.fillStyle = col.b;
    for (const a of data.areas) if (a.k === 'plaza') { feat(ctx, [a.p]); ctx.fill(); }
    ctx.lineCap = ctx.lineJoin = 'round';
    for (const k of ['a', 'g', 'w', 'c', 'b']) {
      ctx.strokeStyle = col[k];
      for (const r of uva) if (r.m === k) { ctx.lineWidth = Math.max(r.w * 2 * scale, 3); ctx.beginPath(); for (let i = 0; i < r.p.length; i += 2) { const x = (r.p[i] - ox) * scale, y = (r.p[i + 1] - oz) * scale; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.stroke(); }
    }
    ctx.restore();
  };
  if (G) {
    walkMaterial(c, { ...MATCOL, c: CONCRETE });
    // painted lines: parking stalls, road markings, centre lines, stop bars
    c.lineCap = 'butt';
    segs(c, G.stalls, 'rgba(238, 238, 232, 0.9)', Math.max(0.12 * scale, 0.8));
    segs(c, G.markings, 'rgba(238, 238, 232, 0.9)', Math.max(0.12 * scale, 0.8));
    segs(c, G.stopbars, 'rgba(238, 238, 232, 0.95)', Math.max(0.4 * scale, 1));
    segs(c, G.centerlines, 'rgba(226, 190, 60, 0.9)', Math.max(0.12 * scale, 0.8));
    segs(c, G.sportLines, 'rgba(245, 245, 240, 0.8)', Math.max(0.08 * scale, 0.6));
    c.lineCap = 'round';
  } else {
    // Road kerbs, then asphalt, then brick walks on top.
    c.strokeStyle = hex(PALETTE.roadEdge);
    for (const r of data.roads) { c.lineWidth = (r.w + 1) * scale; path(r.p); c.stroke(); }
    c.strokeStyle = hex(PALETTE.road);
    for (const r of data.roads) { c.lineWidth = r.w * scale; path(r.p); c.stroke(); }
    c.strokeStyle = hex(PALETTE.path);
    for (const r of data.paths) { c.lineWidth = Math.max(r.w * scale, 1.5); path(r.p); c.stroke(); }
    // UVA's surveyed walks, by material (asphalt under concrete under brick where they meet)
    for (const k of ['a', 'g', 'w', 'c', 'b']) {
      c.strokeStyle = MATCOL[k];
      for (const r of uva) if (r.m === k) { c.lineWidth = Math.max(r.w * scale, 1.5); path(r.p); c.stroke(); }
    }
  }
  // crosswalks: zebra bars across the road
  c.strokeStyle = 'rgba(236, 234, 228, 0.85)';
  c.setLineDash([0.6 * scale, 0.6 * scale]);
  c.lineCap = 'butt';
  for (const r of data.crosswalks || []) { c.lineWidth = r.w * scale; path(r.p); c.stroke(); }
  c.setLineDash([]);
  c.lineCap = 'round';

  // Footprints: a dark halo works as cheap contact shadow / AO at wall bases in 3D,
  // and makes buildings readable on the minimap.
  // Building outlines whose parts don't cover them all (terraces, porches): stone paving.
  // (the UVA basemap already paints what lies inside them, e.g. the Rotunda's garden courts)
  c.fillStyle = '#a9a294';
  if (!G) for (const b of data.outlines || []) { path(b.p, true); c.fill(); }
  c.fillStyle = hex(PALETTE.footprint);
  c.strokeStyle = 'rgba(40, 30, 25, 0.35)';
  c.lineWidth = 2.2 * scale;
  const inRotunda = rotundaParts(data);
  for (const b of data.buildings) { if (b.t === 'roof' || b.m > 0 || inRotunda(b)) continue; path(b.p, true); c.stroke(); c.fill(); }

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
  // same painting order as the colour map, so planting beds inside plazas stay lawn
  const MASK = { parking: '#0000ff', water: '#000000', plaza: '#00ff00' };
  for (const a of areas) {
    mc.fillStyle = MASK[a.k] ?? '#ff0000';
    mpath(a.p, true);
    mc.fill();
  }
  mc.lineCap = mc.lineJoin = 'round';
  if (G) {
    fillAll(mc, G.turf, '#ff0000');
    fillAll(mc, G.groundcover, '#ff0000');
    fillAll(mc, G.beds, '#000000');
    fillAll(mc, G.water, '#000000');
    for (const k of ASPHALT) fillAll(mc, G[k], '#0000ff');
    fillAll(mc, G.noParking, '#0000ff');
    // surface mask: brick -> G (brick pattern), asphalt -> B, concrete/gravel/wood -> plain
    walkMaterial(mc, { a: '#0000ff', g: '#000000', w: '#000000', c: '#000000', b: '#00ff00' });
  } else {
    mc.strokeStyle = '#0000ff';
    for (const r of data.roads) { mc.lineWidth = (r.w + 1) * scale; mpath(r.p); mc.stroke(); }
    mc.strokeStyle = '#00ff00';
    for (const r of data.paths) { mc.lineWidth = Math.max(r.w * scale, 1.5); mpath(r.p); mc.stroke(); }
    // surface mask: brick -> G (brick pattern), asphalt -> B, concrete/gravel/wood -> plain (no grass)
    for (const k of ['a', 'g', 'w', 'c', 'b']) {
      mc.strokeStyle = k === 'b' ? '#00ff00' : k === 'a' ? '#0000ff' : '#000000';
      for (const r of uva) if (r.m === k) { mc.lineWidth = Math.max(r.w * scale, 1.5); mpath(r.p); mc.stroke(); }
    }
  }
  mc.fillStyle = '#000000';
  for (const b of data.buildings) { if (b.t === 'roof' || b.m > 0 || inRotunda(b)) continue; mpath(b.p, true); mc.fill(); }
  const maskTexture = new THREE.CanvasTexture(mask);
  maskTexture.generateMipmaps = true;
  maskTexture.minFilter = THREE.LinearMipmapLinearFilter;

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  /** Paints a paved pad (ring in world x, z) into both maps: no grass, brick pattern. `col` (CSS colour) overrides the brick red. */
  const pave = (ring, col = hex(PALETTE.path)) => {
    const trace = (ctx) => { ctx.beginPath(); for (let i = 0; i < ring.length; i += 2) { const x = (ring[i] - ox) * scale, y = (ring[i + 1] - oz) * scale; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.closePath(); };
    c.fillStyle = col; trace(c); c.fill();
    mc.fillStyle = '#00ff00'; trace(mc); mc.fill();
    texture.needsUpdate = true;
    maskTexture.needsUpdate = true;
  };
  return { canvas, texture, maskTexture, ox, oz, widthM, heightM, scale, pave };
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
