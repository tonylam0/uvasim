// Circular minimap. The whole map is pre-rendered ONCE to an offscreen canvas;
// each frame we only blit a rotated window of it (one drawImage call).
const PX_PER_M = 1.6;

export class Minimap {
  constructor(canvas, data, bounds) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.northUp = false;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const size = canvas.clientWidth || 176;
    canvas.width = canvas.height = Math.round(size * this.dpr);
    this.size = size;

    const pad = 200;
    this.ox = bounds.minX - pad;
    this.oz = bounds.minZ - pad;
    const w = Math.ceil((bounds.maxX - bounds.minX + pad * 2) * PX_PER_M);
    const h = Math.ceil((bounds.maxZ - bounds.minZ + pad * 2) * PX_PER_M);
    const off = document.createElement('canvas');
    off.width = Math.min(w, 8192);
    off.height = Math.min(h, 8192);
    const c = off.getContext('2d');
    c.fillStyle = '#b7c99a';
    c.fillRect(0, 0, off.width, off.height);

    const path = (p, close) => {
      c.beginPath();
      for (let i = 0; i < p.length; i += 2) {
        const x = (p[i] - this.ox) * PX_PER_M, y = (p[i + 1] - this.oz) * PX_PER_M;
        i ? c.lineTo(x, y) : c.moveTo(x, y);
      }
      if (close) c.closePath();
    };
    const areaFill = { grass: '#9fbf7a', wood: '#86ab66', pitch: '#8fb86b', parking: '#c9c6bd', water: '#86b4d8' };
    for (const a of data.areas) { c.fillStyle = areaFill[a.k] || '#9fbf7a'; path(a.p, true); c.fill(); }
    c.lineCap = c.lineJoin = 'round';
    c.strokeStyle = '#ffffff';
    for (const r of data.roads) { c.lineWidth = r.w * PX_PER_M; path(r.p, false); c.stroke(); }
    c.strokeStyle = '#e8d5bf';
    for (const r of data.paths) { c.lineWidth = r.w * PX_PER_M; path(r.p, false); c.stroke(); }
    c.fillStyle = '#d58c74';
    c.strokeStyle = '#a65f4a';
    c.lineWidth = 1;
    for (const b of data.buildings) { path(b.p, true); c.fill(); c.stroke(); }
    this.map = off;
  }

  draw(px, pz, camYaw, facing) {
    const { ctx, size, dpr } = this;
    const rot = this.northUp ? 0 : camYaw;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
    ctx.clip();
    ctx.translate(size / 2, size / 2);
    ctx.rotate(rot);
    ctx.drawImage(this.map, -(px - this.ox) * PX_PER_M, -(pz - this.oz) * PX_PER_M);
    ctx.restore();

    // player arrow (points along facing, relative to map rotation)
    ctx.save();
    ctx.translate(size / 2, size / 2);
    ctx.rotate(rot - facing);
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(6.5, 7);
    ctx.lineTo(0, 3.5);
    ctx.lineTo(-6.5, 7);
    ctx.closePath();
    ctx.fillStyle = '#e57200';
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fill();
    ctx.restore();

    // north marker on the rim
    const r = size / 2 - 11;
    const nx = size / 2 + Math.sin(rot) * r, ny = size / 2 - Math.cos(rot) * r;
    ctx.fillStyle = '#232d4b';
    ctx.beginPath();
    ctx.arc(nx, ny, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = '600 10px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny + 0.5);
  }
}
