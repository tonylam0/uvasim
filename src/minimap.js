// Circular minimap. Reuses the painted ground map canvas (see groundmap.js), so
// there is no second map to render: each frame is one rotated, scaled drawImage.
const VIEW_RADIUS_M = 70;

export class Minimap {
  constructor(canvas, groundMap) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.northUp = false;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const size = canvas.clientWidth || 176;
    canvas.width = canvas.height = Math.round(size * this.dpr);
    this.size = size;
    this.gm = groundMap;
    this.zoom = size / 2 / VIEW_RADIUS_M / groundMap.scale; // screen px per map px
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
    ctx.scale(this.zoom, this.zoom);
    const g = this.gm;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(g.canvas, -(px - g.ox) * g.scale, -(pz - g.oz) * g.scale);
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
