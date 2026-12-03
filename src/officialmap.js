// UVA's official campus map as rendered by scripts/render-uva-map.mjs: a three-level image
// pyramid on the sim's local metre grid, cut to the campus shape (transparent elsewhere).
//   level 0  public/map/tiles/{i}_{j}.webp  meta.mpp m/px     (1024 px tiles)
//   level 1  public/map/l1/{i}_{j}.webp     meta.l1Mpp m/px   (1024 px tiles)
//   level 2  public/map/base.webp           meta.baseMpp m/px (whole campus, one image)
// draw() paints the region in view onto a context already transformed to world metres.
export class OfficialMap {
  constructor() {
    this.meta = null;
    this.cache = new Map();
    this.onload = null;
    this.ready = fetch('/map/meta.json').then((r) => (r.ok ? r.json() : null)).then((m) => {
      if (!m || !m.valid1) return null;
      this.meta = m;
      this.valid = [new Set(m.valid), new Set(m.valid1)];
      this.base = this.image('/map/base.webp');
      return m;
    }).catch(() => null);
  }

  image(src) {
    let img = this.cache.get(src);
    if (!img) {
      img = new Image();
      img.decoding = 'async';
      img.onload = () => this.onload?.();
      img.src = src;
      this.cache.set(src, img);
      if (this.cache.size > 160) { // forget the oldest tiles
        const k = this.cache.keys().next().value;
        if (k !== '/map/base.webp') this.cache.delete(k);
      }
    }
    return img;
  }

  /** a, b: world-metre corners of the view; ppm: device px per metre. */
  draw(ctx, a, b, ppm) {
    const m = this.meta;
    if (!m) return;
    const ok = (img) => img && img.complete && img.naturalWidth;
    const span0 = m.tile * m.mpp, span1 = m.tile * m.l1Mpp;
    if (ok(this.base)) ctx.drawImage(this.base, m.x0, m.z0, this.base.naturalWidth * m.baseMpp, this.base.naturalHeight * m.baseMpp);
    // the coarsest level that is not magnified much beyond its pixels
    const level = ppm * m.baseMpp <= 1 ? 2 : ppm * m.l1Mpp <= 1 ? 1 : 0;
    if (level === 2) return;
    const span = level ? span1 : span0, nx = level ? m.nx1 : m.nx, nz = level ? m.nz1 : m.nz;
    const i0 = Math.max(0, Math.floor((a.x - m.x0) / span)), i1 = Math.min(nx - 1, Math.floor((b.x - m.x0) / span));
    const j0 = Math.max(0, Math.floor((a.z - m.z0) / span)), j1 = Math.min(nz - 1, Math.floor((b.z - m.z0) / span));
    const dir = level ? 'l1' : 'tiles';
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = `${i}_${j}`;
      if (!this.valid[level].has(k)) continue;
      const img = this.image(`/map/${dir}/${k}.webp`);
      if (ok(img)) ctx.drawImage(img, m.x0 + i * span, m.z0 + j * span, span + 0.02 * span / 128, span + 0.02 * span / 128);
      else if (level === 0) { // level-1 stand-in while the detail loads
        const p = `/map/l1/${Math.floor(i / 4)}_${Math.floor(j / 4)}.webp`, s = this.cache.get(p);
        if (ok(s)) {
          const sx = ((i % 4) * m.tile) / 4, sy = ((j % 4) * m.tile) / 4;
          ctx.drawImage(s, sx, sy, m.tile / 4, m.tile / 4, m.x0 + i * span, m.z0 + j * span, span, span);
        }
      }
    }
  }
}
