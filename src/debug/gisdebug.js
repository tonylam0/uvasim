// GIS debug mode (G): the source data drawn over the generated world, so any building
// that drifts from its footprint is visible at a glance.
//   cyan     UVA FM footprint (authoritative), as a prism from base to eave
//   orange   ...the same, for buildings the validation flagged
//   red      ...unverified (no height in any source: not built)
//   magenta  VGIN state footprints      yellow  OpenStreetMap footprints
//   white    area boundary (UNESCO)     grey    chunk grid
// Depth test is off so outlines show through walls and roofs.
import * as THREE from 'three';
import { CHUNK } from '../world.js';

const COL = { fm: 0x22e0ff, flag: 0xff9a1f, unverified: 0xff2a2a, vgin: 0xff3df0, osm: 0xffe23d, boundary: 0xffffff, grid: 0x8a8a8a };

export class GisDebug {
  constructor(scene, terrain, area, factory) {
    this.group = new THREE.Group();
    this.group.visible = false;
    this.group.renderOrder = 999;
    scene.add(this.group);
    const lift = 0.25;
    const H = (x, z) => terrain.heightAt(x, z) + lift;
    const byCol = new Map();
    const seg = (col, a, b) => { if (!byCol.has(col)) byCol.set(col, []); byCol.get(col).push(...a, ...b); };
    const ring = (col, p, y = null) => {
      for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2)
        seg(col, [p[j], y ?? H(p[j], p[j + 1]), p[j + 1]], [p[i], y ?? H(p[i], p[i + 1]), p[i + 1]]);
    };
    const recs = new Map(area.buildings.map((b) => [b.id, b]));
    for (const d of factory?.debug || []) {
      const r = recs.get(d.id);
      const col = d.conf === 'unverified' ? COL.unverified : d.flags.length ? COL.flag : COL.fm;
      let g = -Infinity;
      for (const p of d.rings) for (let i = 0; i < p.length; i += 2) g = Math.max(g, terrain.heightAt(p[i], p[i + 1]));
      const top = r.height.eave != null ? g + r.height.eave : null;
      for (const p of d.rings) {
        ring(col, p);
        if (top != null) {
          ring(col, p, top);
          for (let i = 0; i < p.length; i += 2) seg(col, [p[i], H(p[i], p[i + 1]), p[i + 1]], [p[i], top, p[i + 1]]);
        }
      }
    }
    for (const p of area.crossCheck?.vgin || []) ring(COL.vgin, p);
    for (const p of area.crossCheck?.osm || []) ring(COL.osm, p);
    for (const rings of area.boundary) for (const p of rings) ring(COL.boundary, p);
    // chunk grid over the area
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const rings of area.boundary) for (let i = 0; i < rings[0].length; i += 2) {
      x0 = Math.min(x0, rings[0][i]); x1 = Math.max(x1, rings[0][i]); z0 = Math.min(z0, rings[0][i + 1]); z1 = Math.max(z1, rings[0][i + 1]);
    }
    for (let x = Math.floor(x0 / CHUNK) * CHUNK; x <= x1 + CHUNK; x += CHUNK) for (let z = z0 - 40; z < z1 + 40; z += 4) seg(COL.grid, [x, H(x, z), z], [x, H(x, z + 4), z + 4]);
    for (let z = Math.floor(z0 / CHUNK) * CHUNK; z <= z1 + CHUNK; z += CHUNK) for (let x = x0 - 40; x < x1 + 40; x += 4) seg(COL.grid, [x, H(x, z), z], [x + 4, H(x + 4, z), z]);

    for (const [col, arr] of byCol) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
      const mat = new THREE.LineBasicMaterial({ color: col, depthTest: false, transparent: true, opacity: col === COL.grid ? 0.5 : 0.95, fog: false });
      const lines = new THREE.LineSegments(geo, mat);
      lines.renderOrder = 999;
      lines.frustumCulled = false;
      this.group.add(lines);
    }

    // summary panel
    const checks = factory?.checks || [];
    const outside = checks.filter((c) => c.outside > 0.2);
    const measured = area.buildings.filter((b) => b.height.confidence === 'measured').length;
    const el = document.createElement('div');
    el.id = 'gis-debug';
    el.hidden = true;
    el.innerHTML = `<b>GIS debug · ${area.title}</b><br>
      ${area.buildings.length} inventory buildings · ${factory?.built ?? 0} built · ${factory?.skipped.length ?? 0} not built<br>
      heights: ${measured} lidar-measured, ${area.buildings.length - measured} estimated/unverified<br>
      footprint check: ${outside.length ? `<span style="color:#ff9a1f">${outside.length} spill outside</span>` : 'all inside footprint'}<br>
      registration: UVA FM shift ${area.registration.applied['uva-fm'].sx}, ${area.registration.applied['uva-fm'].sz} m<br>
      <span style="color:#22e0ff">■</span> UVA FM  <span style="color:#ff9a1f">■</span> flagged  <span style="color:#ff2a2a">■</span> unverified
      <span style="color:#ff3df0">■</span> VGIN  <span style="color:#ffe23d">■</span> OSM  <span style="color:#fff">■</span> UNESCO<br>
      <span id="gis-near"></span>`;
    document.body.appendChild(el);
    this.panel = el;
    this.near = el.querySelector('#gis-near');
    this.recs = area.buildings;
  }
  toggle(on = !this.group.visible) {
    this.group.visible = on;
    this.panel.hidden = !on;
    return on;
  }
  /** Shows the inventory record of the building nearest the player. */
  update(x, z) {
    if (!this.group.visible) return;
    let best = null, bd = 40;
    for (const b of this.recs) {
      const d = Math.hypot(b.footprint.centroid[0] - x, b.footprint.centroid[1] - z);
      if (d < bd) { bd = d; best = b; }
    }
    if (best === this.last) return;
    this.last = best;
    if (!best) { this.near.textContent = ''; return; }
    const c = best.checks;
    const f = (k) => (c[k]?.match ? `IoU ${c[k].iou}, shift ${c[k].dCentroid} m` : 'no match');
    this.near.innerHTML = `<hr><b>${best.name}</b> <code>${best.id}</code> (${best.year ?? '?'}) · ${best.archetype}<br>
      footprint ${best.footprint.area} m² · ${best.footprint.source}<br>
      eave ${best.height.eave ?? '?'} m, ridge ${best.height.ridge ?? '?'} m · ${best.height.source} (${best.height.confidence})<br>
      VGIN ${f('vgin')} · OSM ${f('osm')}<br>
      ${best.flags.length ? `<span style="color:#ff9a1f">${best.flags.join('<br>')}</span>` : ''}`;
  }
}
