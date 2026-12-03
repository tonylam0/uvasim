// Grounds map popup: UVA's official campus map (rendered and stitched by
// scripts/render-uva-map.mjs onto the sim's local metre grid, cut to the campus shape),
// floating over the blurred game, pannable and zoomable, with the player marked. Names are
// drawn as text (labels.json), so they stay sharp at every zoom. It is also the reference the
// world is checked against: "Compare" lays the sim's own painted ground map over it.
const MIN_PPM = 0.1, MAX_PPM = 24; // screen px per metre

export class FullMap {
  constructor(root, groundMap, official) {
    this.root = root;
    this.gm = groundMap;
    this.canvas = root.querySelector('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.readout = root.querySelector('.fm-readout');
    this.isOpen = false;
    this.compare = false;
    this.map = official;
    this.player = { x: 0, z: 0, facing: 0 };
    this.view = { x: 0, z: 0, ppm: 2 };
    this.ready = official.ready;
    const prev = official.onload;
    official.onload = () => { prev?.(); if (this.isOpen) this.draw(); };
    // names, drawn as text at screen resolution (the map images carry none)
    this.labels = [];
    fetch('/map/labels.json').then((r) => (r.ok ? r.json() : [])).then((l) => { this.labels = l; this.draw(); }).catch(() => {});
    this.bind();
  }

  bind() {
    const c = this.canvas;
    let drag = null;
    c.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, vx: this.view.x, vz: this.view.z }; c.setPointerCapture(e.pointerId); });
    c.addEventListener('pointermove', (e) => {
      if (drag) {
        this.view.x = drag.vx - (e.clientX - drag.x) / this.view.ppm;
        this.view.z = drag.vz - (e.clientY - drag.y) / this.view.ppm;
        this.draw();
      }
      const p = this.toWorld(e.offsetX, e.offsetY);
      this.readout.textContent = `x ${p.x.toFixed(1)}  z ${p.z.toFixed(1)} m`;
    });
    c.addEventListener('pointerup', () => { drag = null; });
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)));
    }, { passive: false });
    c.addEventListener('dblclick', (e) => this.zoomAt(e.offsetX, e.offsetY, 2));
    this.root.querySelector('.fm-close').addEventListener('click', () => this.onClose?.());
    this.root.querySelector('.fm-me').addEventListener('click', () => this.centre());
    const cmp = this.root.querySelector('.fm-compare');
    cmp.addEventListener('click', () => { this.compare = !this.compare; cmp.classList.toggle('on', this.compare); this.draw(); });
    this.root.querySelectorAll('.fm-zoom').forEach((b) =>
      b.addEventListener('click', () => this.zoomAt(this.w / 2, this.h / 2, b.dataset.k === 'in' ? 1.6 : 1 / 1.6)));
    addEventListener('resize', () => this.isOpen && this.resize());
  }

  zoomAt(sx, sy, k) {
    const before = this.toWorld(sx, sy);
    this.view.ppm = Math.min(MAX_PPM, Math.max(MIN_PPM, this.view.ppm * k));
    const after = this.toWorld(sx, sy);
    this.view.x += before.x - after.x;
    this.view.z += before.z - after.z;
    this.draw();
  }

  toWorld(sx, sy) {
    return { x: this.view.x + (sx - this.w / 2) / this.view.ppm, z: this.view.z + (sy - this.h / 2) / this.view.ppm };
  }

  // frame the whole campus
  fit() {
    const m = this.map.meta;
    if (!m) { this.view = { x: this.player.x, z: this.player.z, ppm: 3 }; return; }
    const W = m.nx * m.tile * m.mpp, H = m.nz * m.tile * m.mpp;
    this.view = { x: m.x0 + W / 2, z: m.z0 + H / 2, ppm: Math.min((this.w - 60) / W, (this.h - 150) / H) };
  }

  centre() {
    this.view.ppm = Math.max(this.view.ppm, 3);
    this.view.x = this.player.x;
    this.view.z = this.player.z;
    this.draw();
  }

  resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.w = this.canvas.clientWidth;
    this.h = this.canvas.clientHeight;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.dpr = dpr;
    this.draw();
  }

  open(x, z, facing) {
    this.isOpen = true;
    this.root.classList.remove('hidden');
    this.player = { x, z, facing };
    this.resize();
    this.ready.then(() => { this.fit(); this.draw(); });
  }

  close() {
    this.isOpen = false;
    this.root.classList.add('hidden');
  }

  // Label kinds by zoom (screen px per metre) and priority; overlapping labels are dropped.
  drawLabels() {
    const { ctx, view } = this, ppm = view.ppm;
    const KINDS = [
      ['district', 0, 0.3, '700 19px', 0.12],
      ['area', 0.3, 2.2, '600 13.5px', 0.04],
      ['building', 0.85, 99, '600 12.5px', 0],
      ['road', 1.1, 99, '600 10.5px', 0.1],
      ['small', 2.4, 99, '500 11px', 0],
      ['place', 4, 99, '500 10.5px', 0],
    ];
    const boxes = [];
    const free = (b) => !boxes.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]);
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    for (const [kind, lo, hi, font, track] of KINDS) {
      if (ppm < lo || ppm >= hi) continue;
      ctx.font = `${font} Inter, system-ui, sans-serif`;
      ctx.letterSpacing = `${track}em`;
      for (const l of this.labels) {
        if (l.k !== kind) continue;
        const sx = this.w / 2 + (l.x - view.x) * ppm, sy = this.h / 2 + (l.z - view.z) * ppm;
        if (sx < -200 || sy < -50 || sx > this.w + 200 || sy > this.h + 50) continue;
        const lines = (kind === 'road' ? l.t : l.t).split('\n');
        const lh = parseFloat(font.split(' ')[1]) * 1.15;
        const tw = Math.max(...lines.map((t) => ctx.measureText(t).width));
        if (kind === 'road' && tw > l.len * ppm * 0.8) continue; // longer than the road on screen
        // collision box: axis-aligned bound of the (possibly rotated) text
        let a = l.a || 0;
        if (a > Math.PI / 2) a -= Math.PI; else if (a < -Math.PI / 2) a += Math.PI; // keep upright
        const hw = tw / 2 + 3, hh = (lines.length * lh) / 2 + 2;
        const ex = Math.abs(Math.cos(a)) * hw + Math.abs(Math.sin(a)) * hh, ey = Math.abs(Math.sin(a)) * hw + Math.abs(Math.cos(a)) * hh;
        const box = [sx - ex, sy - ey, sx + ex, sy + ey];
        if (!free(box)) continue;
        boxes.push(box);
        ctx.save();
        ctx.translate(sx, sy);
        if (a) ctx.rotate(a);
        lines.forEach((t, i) => {
          const y = (i - (lines.length - 1) / 2) * lh;
          ctx.lineWidth = kind === 'district' ? 4 : 3;
          ctx.strokeStyle = kind === 'road' ? 'rgba(70,70,70,0.9)' : 'rgba(35,40,50,0.72)';
          ctx.strokeText(t, 0, y);
          ctx.fillStyle = kind === 'road' ? '#f2f2f2' : '#fff';
          ctx.fillText(t, 0, y);
        });
        ctx.restore();
      }
    }
    ctx.restore();
  }

  draw() {
    if (!this.isOpen || !this.w) return;
    const { ctx, dpr, view } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h); // transparent off campus: the blurred game shows through
    // world -> screen
    ctx.save();
    ctx.translate(this.w / 2, this.h / 2);
    ctx.scale(view.ppm, view.ppm);
    ctx.translate(-view.x, -view.z);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const a = this.toWorld(0, 0), b = this.toWorld(this.w, this.h);
    this.map.draw(ctx, a, b, view.ppm * dpr);
    if (this.compare) {
      const g = this.gm;
      ctx.globalAlpha = 0.55;
      ctx.drawImage(g.canvas, g.ox, g.oz, g.canvas.width / g.scale, g.canvas.height / g.scale);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
    this.drawLabels();

    const px = this.w / 2 + (this.player.x - view.x) * view.ppm, py = this.h / 2 + (this.player.z - view.z) * view.ppm;
    ctx.save();
    ctx.translate(px, py);
    ctx.save();
    ctx.rotate(-this.player.facing);
    const cone = ctx.createRadialGradient(0, 0, 6, 0, 0, 46);
    cone.addColorStop(0, 'rgba(229,114,0,0.55)');
    cone.addColorStop(1, 'rgba(229,114,0,0)');
    ctx.fillStyle = cone;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, 46, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5); ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 6; ctx.shadowOffsetY = 1;
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(0, 0, 13, 0, Math.PI * 2); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = '#e57200';
    ctx.beginPath(); ctx.arc(0, 0, 10.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(0, -3.6, 3, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.moveTo(-5.6, 6.2); ctx.quadraticCurveTo(-5.4, 0.6, 0, 0.6); ctx.quadraticCurveTo(5.4, 0.6, 5.6, 6.2); ctx.closePath(); ctx.fill();
    ctx.restore();

    // scale bar
    const nice = [5, 10, 20, 50, 100, 200, 500];
    const m = nice.find((n) => n * view.ppm >= 80) || 500;
    const len = m * view.ppm;
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.fillRect(20, this.h - 30, len, 4);
    ctx.font = '600 12px Inter, system-ui, sans-serif';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`${m} m`, 20, this.h - 34);
  }
}
