// Paints the ground layers (OSM areas, the UVA basemap's lawns, beds, asphalt and walks,
// UVA's surveyed path materials, road paint, building footprints) in one fixed order.
// The same painting runs several times:
//   - colour map (whole extent, 4096 px): minimap image and far-field terrain colour
//   - lawn tint (whole extent): grass colour without the hard surfaces bleeding in
//   - legacy mask (whole extent): R lawn, G brick, B asphalt, for the far field
//   - core surface maps (the study area at ~4 px/m): one channel per material, slightly
//     blurred so the terrain shader can cut crisp, anti-aliased edges at any distance and
//     read the distance to an edge (brick borders, tooled concrete edges) from the slope.
//     Plus a direction map (walk direction, so brick bonds and slab joints follow the
//     walk) and a flag map (chip-seal alleys, banded brick).
import * as THREE from 'three';
import { PALETTE, rotundaParts, pointInRing } from './world.js';

const MAX_TEX = 4096;
const CORE_PX = 4096, CORE_MAX_SCALE = 6, CORE_MARGIN = 220; // px, px/m, m around the area
const DIR_DIV = 2; // direction/flag maps at half the core resolution

const hex = (n) => '#' + n.toString(16).padStart(6, '0');

// what each painted layer is made of (null: no material; the colour map shows through)
const MATERIAL = {
  ground: 'lawn', 'area:grass': 'lawn', 'area:wood': 'lawn', 'area:pitch': 'lawn', 'area:parking': 'asphalt',
  'area:water': null, 'area:plaza': 'brick', turf: 'lawn', groundcover: 'lawn', bed: 'bed', athletic: 'lawn',
  forest: 'lawn', garden: 'lawn', planting: 'lawn', unpaved: 'gravel', trail: 'gravel',
  turfArt: null, turfBlue: null, courtHard: null, courtOrange: null, sand: null, track: null,
  water: null, asphalt: 'asphalt', noParking: 'asphalt', concrete: 'concrete', walkDoc: 'brick', gardenWalk: 'gravel',
  'path:a': 'asphalt', 'path:g': 'gravel', 'path:w': null, 'path:c': 'concrete', 'path:b': 'brick',
  osmRoad: 'asphalt', osmPath: 'brick', paintWhite: 'white', paintYellow: 'yellow', footprint: null, outline: 'concrete',
  stoneDoc: 'stone',
};
const PAVE_LAYER = { brick: 'walkDoc', concrete: 'concrete', bed: 'bed', stone: 'stoneDoc', lawn: 'turf' };
const SOFT = new Set(['ground', 'area:grass', 'area:wood', 'area:pitch', 'turf', 'groundcover', 'forest', 'garden', 'planting', 'athletic', 'area:water', 'water', 'bed']);
const PAINT = new Set(['white', 'yellow']);
const RGB = ['#ff0000', '#00ff00', '#0000ff'];

function painter(ctx, ox, oz, scale) {
  const trace = (rings, close = true) => {
    for (const p of rings) {
      for (let i = 0; i < p.length; i += 2) {
        const x = (p[i] - ox) * scale, y = (p[i + 1] - oz) * scale;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      if (close) ctx.closePath();
    }
  };
  return {
    ctx, scale,
    fill(rings, col) { if (!col) return; ctx.fillStyle = col; ctx.beginPath(); trace(rings); ctx.fill('evenodd'); },
    fillEach(list, col) { if (col) for (const f of list || []) this.fill(f, col); },
    line(p, w, col) { if (!col) return; ctx.strokeStyle = col; ctx.lineWidth = w; ctx.beginPath(); trace([p], false); ctx.stroke(); },
    segs(list, col, w) {
      if (!list || !col) return;
      ctx.strokeStyle = col; ctx.lineWidth = w; ctx.beginPath();
      for (let i = 0; i < list.length; i += 4) {
        ctx.moveTo((list[i] - ox) * scale, (list[i + 1] - oz) * scale);
        ctx.lineTo((list[i + 2] - ox) * scale, (list[i + 3] - oz) * scale);
      }
      ctx.stroke();
    },
    clip(rings) { ctx.save(); ctx.beginPath(); trace(rings); ctx.clip('evenodd'); },
    clipOut(rings) { ctx.save(); ctx.beginPath(); ctx.rect(0, 0, ctx.canvas.width, ctx.canvas.height); trace(rings); ctx.clip('evenodd'); },
    restore() { ctx.restore(); },
  };
}

export function buildGroundMap(data, terrain, renderer, area = null) {
  const ox = terrain.minX, oz = terrain.minZ;
  const widthM = terrain.maxX - terrain.minX, heightM = terrain.maxZ - terrain.minZ;
  const maxTex = Math.min(MAX_TEX, renderer.capabilities.maxTextureSize);
  const scale = Math.min(maxTex / widthM, maxTex / heightM); // px per metre
  const G = data.ground; // UVA basemap (scripts/fetch-uva-basemap.mjs), when present
  const S = area?.surfaces; // documented surface defaults (pipeline/build-inventory.mjs)
  const boundary = S ? (area.boundary || []).flat() : [];
  const gardens = S?.gardens?.rings || [];
  const uva = data.uvaPaths || [];
  const BED_SCALE = [[-86.2, 154.1, 0.6]];
  const centroid = (r) => { let x = 0, z = 0; for (let i = 0; i < r.length; i += 2) { x += r[i]; z += r[i + 1]; } return [x / (r.length / 2), z / (r.length / 2)]; };
  const beds = [];
  for (const f of G?.beds || []) {
    const [x, z] = centroid(f[0]);
    const e = BED_SCALE.find(([a, b]) => Math.hypot(x - a, z - b) < 2);
    if (!e) { beds.push(f); continue; }
    if (e[2] > 0) beds.push(f.map((r) => r.map((v, i) => (i % 2 ? z + (v - z) * e[2] : x + (v - x) * e[2]))));
  }
  const inRotunda = rotundaParts(data);
  const walkBrick = new Set(), walkMixed = [];
  if (G?.walk?.length && uva.length) {
    const CELLM = 10, grid = new Map();
    for (const r of uva) {
      const p = r.p;
      for (let i = 0; i + 3 < p.length; i += 2) {
        const L = Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]), n = Math.max(1, Math.round(L));
        for (let k = 0; k < n; k++) {
          const t = (k + 0.5) / n, x = p[i] + (p[i + 2] - p[i]) * t, z = p[i + 1] + (p[i + 3] - p[i + 1]) * t;
          const key = `${Math.floor(x / CELLM)},${Math.floor(z / CELLM)}`;
          if (!grid.has(key)) grid.set(key, []);
          grid.get(key).push(x, z, L / n, r.m === 'b' ? 1 : 0, r);
        }
      }
    }
    const inside = (f, x, z) => f.reduce((a, ring) => (pointInRing(x, z, ring) ? !a : a), false);
    const brickGrounds = data.areas.filter((a) => a.n === 'The Lawn').map((a) => a.p);
    for (const f of G.walk) {
      const r = f[0];
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]); }
      let brick = 0, known = 0;
      const lines = new Set();
      for (let cx = Math.floor(x0 / CELLM); cx <= Math.floor(x1 / CELLM); cx++)
        for (let cz = Math.floor(z0 / CELLM); cz <= Math.floor(z1 / CELLM); cz++) {
          const a = grid.get(`${cx},${cz}`);
          if (a) for (let i = 0; i < a.length; i += 5) {
            if (a[i] < x0 || a[i] > x1 || a[i + 1] < z0 || a[i + 1] > z1 || a[i + 4].m === 'u' || !inside(f, a[i], a[i + 1])) continue;
            known += a[i + 2];
            if (a[i + 3]) { brick += a[i + 2]; lines.add(a[i + 4]); }
          }
        }
      if (!known) {
        let cx = 0, cz = 0;
        for (let i = 0; i < r.length; i += 2) { cx += r[i]; cz += r[i + 1]; }
        cx /= r.length / 2; cz /= r.length / 2;
        if (brickGrounds.some((p) => pointInRing(cx, cz, p))) walkBrick.add(f);
        continue;
      }
      if (!brick) continue;
      if (brick / known >= 0.8) walkBrick.add(f);
      else walkMixed.push({ f, lines: [...lines] });
    }
  }
  const paved = []; // pave() calls: painted into every map
  const ASPHALT = ['roads', 'parking', 'drive'];
  const ROUGH = '#93a94f';
  const colours = {
    ground: ROUGH, 'area:grass': ROUGH, 'area:wood': hex(PALETTE.wood), 'area:pitch': hex(PALETTE.pitch),
    'area:parking': hex(PALETTE.parking), 'area:water': hex(PALETTE.water), 'area:plaza': hex(PALETTE.path),
    turf: hex(PALETTE.grass), groundcover: '#4f6e3a', forest: '#5b7a34', garden: '#6c9a3e', planting: '#56703a',
    unpaved: '#a39680', trail: '#a8967a',
    turfArt: '#4c8a43', turfBlue: '#2c6aa6', courtHard: '#4f7e66', courtOrange: '#c4622f', sand: '#dcc79c', track: '#b4513f', bed: '#5e4a38', athletic: hex(PALETTE.pitch), water: hex(PALETTE.water),
    asphalt: hex(PALETTE.road), noParking: '#6e7176', concrete: '#c3bfb5', walkDoc: hex(PALETTE.path), gardenWalk: '#b8a684',
    'path:a': '#5d6066', 'path:g': '#b8a684', 'path:w': '#7a5c40', 'path:c': '#b9b4aa', 'path:b': hex(PALETTE.path),
    osmRoad: hex(PALETTE.road), osmPath: hex(PALETTE.path), paintWhite: 'rgba(238, 238, 232, 0.9)', paintYellow: 'rgba(226, 190, 60, 0.9)',
    footprint: hex(PALETTE.footprint), outline: '#a9a294',
  };

  /**
   * Paints every layer in order. `col(kind)` gives the CSS colour for a layer, or null to
   * leave what lies underneath. `noise` is called after the soft layers (colour maps only).
   */
  const paintAll = (P, col, noise) => {
    const { ctx } = P;
    ctx.fillStyle = col('ground') || '#000';
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    // big areas first so small ones (pitches inside parks) paint over them
    const OSM_ONLY = new Set(['parking', 'plaza', 'pitch', 'water']);
    for (const a of [...data.areas].sort((p, q) => q.p.length - p.p.length)) {
      if (G && OSM_ONLY.has(a.k)) continue;
      P.fill([a.p], col('area:' + a.k) ?? col('area:grass'));
    }
    if (G) {
      P.fillEach(G.turf, col('turf'));
      P.fillEach(G.forest, col('forest'));
      P.fillEach(G.garden, col('garden'));
      P.fillEach(G.groundcover, col('groundcover'));
      P.fillEach(beds, col('bed'));
      P.fillEach(G.planting, col('planting'));
      P.fillEach(G.athletic, col('athletic'));
      for (const k of ['turfArt', 'turfBlue', 'courtHard', 'track', 'sand', 'courtOrange']) P.fillEach(G[k], col(k));
      P.fillEach(G.water, col('water'));
      P.fillEach(G.unpaved, col('unpaved'));
      for (const k of ASPHALT) P.fillEach(G[k], col('asphalt'));
      P.fillEach(G.noParking, col('noParking'));
      if (G.trails?.length) { ctx.lineCap = 'round'; P.segs(G.trails, col('trail'), Math.max(1.2 * P.scale, 1)); }
    }
    noise?.(ctx);
    ctx.lineCap = ctx.lineJoin = 'round';
    if (G?.campus?.length) {
      P.clipOut(G.campus.flat());
      for (const r of data.paths) P.line(r.p, Math.max(r.w * P.scale, 1.5), col('concrete'));
      for (const r of data.roads) P.line(r.p, r.w * P.scale, col('osmRoad'));
      P.restore();
    }
    if (G) {
      for (const f of G.walk) P.fill(f, col(walkBrick.has(f) ? 'walkDoc' : 'concrete'));
      const wb = col('walkDoc');
      if (wb) for (const { f, lines } of walkMixed) {
        P.clip(f);
        for (const r of lines) P.line(r.p, (r.w + 0.6) * P.scale, wb);
        P.restore();
      }
      // painted lines: parking stalls, road markings, centre lines, stop bars
      ctx.lineCap = 'butt';
      const pw = (m) => Math.max(m * P.scale, 0.8);
      P.segs(G.stalls, col('paintWhite'), pw(0.12));
      P.segs(G.markings, col('paintWhite'), pw(0.12));
      P.segs(G.stopbars, col('paintWhite'), pw(0.4));
      P.segs(G.centerlines, col('paintYellow'), pw(0.12));
      P.segs(G.sportLines, col('paintWhite'), pw(0.08));
      ctx.lineCap = 'round';
    } else {
      for (const r of data.roads) P.line(r.p, r.w * P.scale, col('osmRoad'));
      for (const r of data.paths) P.line(r.p, Math.max(r.w * P.scale, 1.5), col('osmPath'));
      for (const k of ['a', 'g', 'w', 'c', 'b']) for (const r of uva) if (r.m === k) P.line(r.p, Math.max(r.w * P.scale, 1.5), col('path:' + k));
    }
    // crosswalks: zebra bars across the road
    const cw = col('paintWhite');
    if (cw) {
      ctx.setLineDash([0.6 * P.scale, 0.6 * P.scale]);
      ctx.lineCap = 'butt';
      for (const r of data.crosswalks || []) P.line(r.p, r.w * P.scale, cw);
      ctx.setLineDash([]);
      ctx.lineCap = 'round';
    }
    if (!G) for (const b of data.outlines || []) P.fill([b.p], col('outline'));
    const fp = col('footprint');
    if (fp) for (const b of data.buildings) { if (b.t === 'roof' || b.m > 0 || inRotunda(b)) continue; P.fill([b.p], fp); }
    for (const v of paved) P.fill(v.rings, col('pave', v));
  };

  // ---- colour map (minimap + far field) ----
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(widthM * scale);
  canvas.height = Math.round(heightM * scale);
  const c = canvas.getContext('2d');
  const noisePat = makeNoisePattern(c);
  const noise = (ctx) => { ctx.fillStyle = noisePat; ctx.globalAlpha = 0.5; ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height); ctx.globalAlpha = 1; };
  const paintColour = () => {
    const P = painter(c, ox, oz, scale);
    paintAll(P, (k, v) => (k === 'pave' ? null : colours[k] ?? null), noise);
    // footprint halo: cheap contact shadow at wall bases, and readable buildings on the minimap
    c.strokeStyle = 'rgba(40, 30, 25, 0.35)';
    c.lineWidth = 2.2 * scale;
    c.lineJoin = 'round';
    for (const b of data.buildings) {
      if (b.t === 'roof' || b.m > 0 || inRotunda(b)) continue;
      c.beginPath();
      for (let i = 0; i < b.p.length; i += 2) { const x = (b.p[i] - ox) * scale, y = (b.p[i + 1] - oz) * scale; i ? c.lineTo(x, y) : c.moveTo(x, y); }
      c.closePath(); c.stroke(); c.fillStyle = colours.footprint; c.fill();
    }
  };
  paintColour();

  // ---- legacy mask (R lawn, G brick, B asphalt) for the far field ----
  const maskOf = (channels) => (k, v) => {
    if (k === 'pave') k = PAVE_LAYER[v?.kind] || 'walkDoc';
    const m = MATERIAL[k];
    if (PAINT.has(m)) return null;
    const i = channels.indexOf(m);
    return i < 0 ? '#000000' : RGB[i];
  };
  const mask = document.createElement('canvas');
  mask.width = canvas.width;
  mask.height = canvas.height;
  const paintMask = () => paintAll(painter(mask.getContext('2d'), ox, oz, scale), maskOf(['lawn', 'brick', 'asphalt']));
  paintMask();
  const maskTexture = new THREE.CanvasTexture(mask);
  maskTexture.generateMipmaps = true;
  maskTexture.minFilter = THREE.LinearMipmapLinearFilter;

  // ---- lawn tint: soft layers only, so lawn colour never picks up a neighbouring walk ----
  const tint = document.createElement('canvas');
  tint.width = Math.round(canvas.width / 2);
  tint.height = Math.round(canvas.height / 2);
  paintAll(painter(tint.getContext('2d'), ox, oz, scale / 2), (k) => (SOFT.has(k) ? colours[k] : null), noise);
  const tintTexture = new THREE.CanvasTexture(tint);
  tintTexture.colorSpace = THREE.SRGBColorSpace;
  tintTexture.minFilter = THREE.LinearMipmapLinearFilter;

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;

  // ---- core surface maps (built once, on first use, after every pave() call) ----
  let core = null;
  const coreBox = (() => {
    let x0 = -400, z0 = -400, x1 = 400, z1 = 400;
    if (boundary.length) {
      x0 = z0 = Infinity; x1 = z1 = -Infinity;
      for (const r of boundary) for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]); }
    }
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const size = Math.max(x1 - x0, z1 - z0) + CORE_MARGIN * 2;
    const px = Math.min(CORE_PX, renderer.capabilities.maxTextureSize);
    const s = Math.min(px / size, CORE_MAX_SCALE);
    const n = Math.round(size * s);
    return { ox: cx - n / s / 2, oz: cz - n / s / 2, size: n / s, scale: s, n };
  })();
  const axis = S?.frame?.axis || [1, 0];
  const dirCol = (dx, dz) => {
    const t = 2 * Math.atan2(dz, dx);
    return `rgb(${Math.round(128 + 127 * Math.cos(t))}, ${Math.round(128 + 127 * Math.sin(t))}, 0)`;
  };
  const buildCore = () => {
    const { ox: cox, oz: coz, scale: cs, n } = coreBox;
    const sharp = document.createElement('canvas'), soft = document.createElement('canvas');
    sharp.width = sharp.height = soft.width = soft.height = n;
    const sctx = sharp.getContext('2d', { willReadFrequently: true });
    const bctx = soft.getContext('2d', { willReadFrequently: true });
    const read = (blur) => {
      if (!blur) return sctx.getImageData(0, 0, n, n).data;
      bctx.filter = `blur(${blur}px)`;
      bctx.clearRect(0, 0, n, n);
      bctx.drawImage(sharp, 0, 0);
      bctx.filter = 'none';
      return bctx.getImageData(0, 0, n, n).data;
    };
    const P = painter(sctx, cox, coz, cs);
    const BLUR = 1.1; // px: smooth edges, and a usable slope for the distance estimate
    paintAll(P, maskOf(['lawn', 'brick', 'asphalt']));
    const pA = read(BLUR);
    if (location.search.includes('surfdump')) { // debug: show a pass full-screen
      const v = document.createElement('canvas'); v.width = v.height = n;
      v.getContext('2d').drawImage(location.search.includes('surfdump=b') ? sharp : soft, 0, 0);
      Object.assign(v.style, { position: 'fixed', inset: '0', width: '100vh', height: '100vh', zIndex: 99999, background: '#000' });
      document.body.appendChild(v);
    }
    const A = new Uint8Array(n * n * 4);
    for (let i = 0; i < n * n; i++) { A[i * 4] = pA[i * 4]; A[i * 4 + 1] = pA[i * 4 + 1]; A[i * 4 + 2] = pA[i * 4 + 2]; }
    paintAll(P, maskOf(['concrete', 'gravel', 'bed']));
    const pB = read(BLUR);
    const B = new Uint8Array(n * n * 4);
    for (let i = 0; i < n * n; i++) { A[i * 4 + 3] = pB[i * 4]; B[i * 4] = pB[i * 4 + 1]; B[i * 4 + 1] = pB[i * 4 + 2]; }
    // road paint: thin lines stay sharp (no blur), footprints blank them
    paintAll(P, (k) => {
      const m = MATERIAL[k];
      return m === 'white' ? '#ff0000' : m === 'yellow' ? '#00ff00' : k === 'ground' || k === 'footprint' ? '#000000' : null;
    });
    const pP = read(0.5);
    for (let i = 0; i < n * n; i++) { B[i * 4 + 2] = pP[i * 4]; B[i * 4 + 3] = pP[i * 4 + 1]; }
    paintAll(P, maskOf(['stone']));
    const pC = read(BLUR);
    const C = new Uint8Array(n * n);
    for (let i = 0; i < n * n; i++) C[i] = pC[i * 4];

    // direction map: R, G = (cos 2θ, sin 2θ) of the walk direction; (128,128) = none
    const dn = Math.round(n / DIR_DIV), ds = cs / DIR_DIV;
    const dcv = document.createElement('canvas');
    dcv.width = dcv.height = dn;
    const d = dcv.getContext('2d', { willReadFrequently: true });
    const DP = painter(d, cox, coz, ds);
    d.fillStyle = dirCol(1, 0);
    d.fillRect(0, 0, dn, dn);
    if (boundary.length) DP.fill(boundary, dirCol(axis[0], axis[1]));
    d.lineCap = 'round'; // segment joints overlap: no gaps where the default would show
    const lines = [...data.paths.map((r) => ({ p: r.p, w: r.w })), ...uva.map((r) => ({ p: r.p, w: r.w }))].sort((a, b) => b.w - a.w);
    for (const r of lines) {
      const p = r.p;
      for (let i = 0; i + 3 < p.length; i += 2) {
        const dx = p[i + 2] - p[i], dz = p[i + 3] - p[i + 1];
        if (dx * dx + dz * dz < 1e-4) continue;
        DP.line([p[i], p[i + 1], p[i + 2], p[i + 3]], (r.w + 3) * ds, dirCol(dx, dz));
      }
    }
    for (const v of paved) if (v.dir) DP.fill(v.rings, dirCol(v.dir[0], v.dir[1]));
    const pD = d.getImageData(0, 0, dn, dn).data;
    // flag map: R chip-seal alleys (drives inside the gardens), G banded brick
    d.fillStyle = '#000';
    d.fillRect(0, 0, dn, dn);
    if (G && S?.alleys) for (const g of gardens) { DP.clip([g]); for (const k of ['drive', 'roads']) DP.fillEach(G[k], '#ff0000'); DP.restore(); }
    for (const v of paved) if (v.bond === 'band') DP.fill(v.rings, '#00ff00');
    const pF = d.getImageData(0, 0, dn, dn).data;
    const D = new Uint8Array(dn * dn * 4);
    for (let i = 0; i < dn * dn; i++) { D[i * 4] = pD[i * 4]; D[i * 4 + 1] = pD[i * 4 + 1]; D[i * 4 + 2] = pF[i * 4]; D[i * 4 + 3] = pF[i * 4 + 1]; }

    const tex = (arr, size, filter = THREE.LinearMipmapLinearFilter, format = THREE.RGBAFormat) => {
      const t = new THREE.DataTexture(arr, size, size, format, THREE.UnsignedByteType);
      if (format === THREE.RedFormat) t.unpackAlignment = 1;
      t.generateMipmaps = filter === THREE.LinearMipmapLinearFilter;
      t.minFilter = filter;
      t.magFilter = THREE.LinearFilter;
      t.anisotropy = 4;
      t.needsUpdate = true;
      t.onUpdate = () => { t.image.data = null; }; // CPU copy not needed once uploaded
      return t;
    };
    core = {
      surfA: tex(A, n), surfB: tex(B, n), surfC: tex(C, n, THREE.LinearMipmapLinearFilter, THREE.RedFormat), dir: tex(D, dn, THREE.LinearFilter),
      box: new THREE.Vector4(cox, coz, coreBox.size, coreBox.size), texel: 1 / cs, axis,
    };
    return core;
  };

  /**
   * Paves a pad (one ring, or a list of rings filled even-odd, in world x, z): no grass.
   * `opts.kind`: 'brick' (default), 'concrete', 'stone' (sawn sandstone or marble) or 'bed'
   * (mulched planting bed). `col` (CSS colour) sets its colour-map tint; `opts.dir`
   * ([x, z]) the bond direction; `opts.bond` 'band' for brick laid flat in bands.
   * Later calls paint over earlier ones. Call before the terrain is built.
   */
  const KIND_COL = { brick: null, concrete: colours.concrete, stone: '#d8ccae', bed: colours.bed, lawn: colours.turf };
  const pave = (ring, col = null, opts = {}) => {
    if (core) console.warn('groundMap.pave() after the surface maps were built: not in the detail maps');
    const rings = Array.isArray(ring[0]) ? ring : [ring];
    const kind = opts.kind || 'brick';
    paved.push({ rings, col, ...opts, kind });
    const P = painter(c, ox, oz, scale);
    P.fill(rings, col || KIND_COL[kind] || colours['area:plaza']);
    painter(mask.getContext('2d'), ox, oz, scale).fill(rings, kind === 'brick' ? RGB[1] : kind === 'lawn' ? RGB[0] : '#000000');
    texture.needsUpdate = true;
    maskTexture.needsUpdate = true;
  };
  return {
    canvas, texture, maskTexture, tintTexture, ox, oz, widthM, heightM, scale, pave,
    core: () => core || buildCore(),
  };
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
