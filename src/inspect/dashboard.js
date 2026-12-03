import '@fontsource-variable/inter';
import '@fontsource/libre-caslon-text/400.css';
import './dashboard.css';

const AREA = new URLSearchParams(location.search).get('area') || 'academical-village';
const STATUSES = ['unchecked', 'captured', 'geo-verified', 'referenced', 'reviewed', 'approved'];
const STEP_TEXT = ['Captured from every planned viewpoint', 'Geography verified against UVA GIS', 'Aerial, lidar and a documented reference', 'Reviewed by Claude, no high-severity issue open', 'Approved'];
const css = getComputedStyle(document.documentElement);
const STATUS_COL = STATUSES.map((_, i) => css.getPropertyValue(`--s${i}`).trim());
const KIND_COL = { pedestrian: '#2f5d93', facade: '#567fae', entrance: '#c98a1b', oblique: '#173c6b', route: '#6b7a8c', manual: '#8a3fa0' };
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fileUrl = (path) => `/__inspect/file?path=${encodeURIComponent(path)}`;
const safeId = (id) => id.replace(/[^A-Za-z0-9._-]+/g, '__');
const gameUrl = (c) => `/?view=${[...c.pos, ...c.look].join(',')}&t=${c.time ?? 12}`;

let data = null, selected = null, meta = null;
const layers = { status: true, coverage: false, cameras: false, basemap: true };
const view = { cx: 0, cz: 0, s: 1 };
const canvas = $('#map'), ctx = canvas.getContext('2d');
const tiles = new Map();

async function load() {
  const [d, m] = await Promise.all([
    fetch(`/__inspect/ledger?area=${AREA}`).then((r) => r.json()),
    fetch('/map/meta.json').then((r) => r.json()).catch(() => null),
  ]);
  data = d; meta = m;
  data.byId = Object.fromEntries(data.buildings.map((b) => [b.id, b]));
  data.camsByB = {};
  for (const c of data.cameras) for (const t of c.targets) (data.camsByB[t] ||= []).push(c);
  if (!load.fitted) {
    fit();
    load.fitted = true;
    const pre = new URLSearchParams(location.search).get('b');
    if (pre && data.footprints[pre]) { titleBlock(); legend(); select(pre, true); return; }
  }
  titleBlock();
  legend();
  renderPanel();
  draw();
}

function fit() {
  const pts = data.boundary.flat(2);
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) { x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]); z0 = Math.min(z0, pts[i + 1]); z1 = Math.max(z1, pts[i + 1]); }
  if (!Number.isFinite(x0)) { x0 = -300; x1 = 300; z0 = -200; z1 = 500; }
  const r = canvas.getBoundingClientRect();
  view.cx = (x0 + x1) / 2; view.cz = (z0 + z1) / 2;
  view.s = Math.min(r.width / (x1 - x0 + 80), r.height / (z1 - z0 + 80));
}

const toScreen = (x, z) => [(x - view.cx) * view.s + canvas.clientWidth / 2, (z - view.cz) * view.s + canvas.clientHeight / 2];
const toWorld = (px, py) => [(px - canvas.clientWidth / 2) / view.s + view.cx, (py - canvas.clientHeight / 2) / view.s + view.cz];

function tile(c, r) {
  const k = `${c}_${r}`;
  if (tiles.has(k)) return tiles.get(k);
  const img = new Image();
  img.onload = draw;
  img.src = `/map/l1/${k}.webp`;
  tiles.set(k, img);
  return img;
}

function ringPath(r) {
  ctx.beginPath();
  for (let i = 0; i < r.length; i += 2) {
    const [x, y] = toScreen(r[i], r[i + 1]);
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.closePath();
}

function draw() {
  if (!data) return;
  const dpr = devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = css.getPropertyValue('--sheet');
  ctx.fillRect(0, 0, w, h);
  if (layers.basemap && meta) {
    const span = meta.tile * meta.l1Mpp;
    const [ax, az] = toWorld(0, 0), [bx, bz] = toWorld(w, h);
    const valid = new Set(meta.valid1 || []);
    ctx.globalAlpha = 0.55;
    ctx.imageSmoothingEnabled = true;
    for (let c = Math.floor((ax - meta.x0) / span); c <= Math.floor((bx - meta.x0) / span); c++)
      for (let r = Math.floor((az - meta.z0) / span); r <= Math.floor((bz - meta.z0) / span); r++) {
        if (valid.size && !valid.has(`${c}_${r}`)) continue;
        const img = tile(c, r);
        if (!img.complete || !img.naturalWidth) continue;
        const [sx, sy] = toScreen(meta.x0 + c * span, meta.z0 + r * span);
        ctx.drawImage(img, sx, sy, span * view.s, span * view.s);
      }
    ctx.globalAlpha = 1;
  }
  if (layers.coverage && data.coverage) {
    const cv = data.coverage;
    for (let r = 0; r < cv.rows; r++)
      for (let q = 0; q < cv.cols; q++) {
        const n = cv.counts[r * cv.cols + q];
        const [sx, sy] = toScreen(cv.x0 + q * cv.cell, cv.z0 + r * cv.cell);
        const s = cv.cell * view.s + 0.5;
        if (n === 0) ctx.fillStyle = 'rgba(194,59,42,0.28)';
        else if (n === 1) ctx.fillStyle = 'rgba(201,138,27,0.30)';
        else ctx.fillStyle = `rgba(47,93,147,${Math.min(0.55, 0.12 + n * 0.02)})`;
        ctx.fillRect(sx, sy, s, s);
      }
  }
  ctx.setLineDash([6, 4]);
  ctx.lineWidth = 1.25;
  ctx.strokeStyle = css.getPropertyValue('--ink');
  for (const rings of data.boundary) for (const r of rings) { ringPath(r); ctx.stroke(); }
  ctx.setLineDash([]);
  for (const [id, rings] of Object.entries(data.footprints)) {
    const b = data.byId[id];
    const si = STATUSES.indexOf(b?.status || 'unchecked');
    const reopened = b?.reopened?.some((r) => !r.resolved);
    ctx.beginPath();
    for (const r of rings) {
      for (let i = 0; i < r.length; i += 2) {
        const [x, y] = toScreen(r[i], r[i + 1]);
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.closePath();
    }
    if (layers.status) { ctx.fillStyle = STATUS_COL[si]; ctx.globalAlpha = 0.82; ctx.fill('evenodd'); ctx.globalAlpha = 1; }
    const openHigh = b?.discrepancies?.some((d) => (d.status === 'open' || d.status === 'investigate') && d.severity === 'high');
    ctx.strokeStyle = reopened || openHigh ? css.getPropertyValue('--problem') : css.getPropertyValue('--ink');
    ctx.lineWidth = id === selected ? 3 : reopened || openHigh ? 2 : 0.9;
    ctx.stroke();
  }
  const cams = layers.cameras ? data.cameras : selected ? data.camsByB[selected] || [] : [];
  for (const c of cams) if (!c.ortho) wedge(c);
  scaleBar(w, h);
}

function wedge(c) {
  const [px, py] = toScreen(c.pos[0], c.pos[2]);
  const yaw = Math.atan2(c.look[0] - c.pos[0], c.look[2] - c.pos[2]);
  const hfov = 2 * Math.atan(Math.tan(((c.fov || 50) * Math.PI) / 360) * ((c.w || 16) / (c.h || 10)));
  const len = Math.min(26, Math.max(10, Math.hypot(c.look[0] - c.pos[0], c.look[2] - c.pos[2]) * view.s * 0.35));
  const a = [px + Math.sin(yaw - hfov / 2) * len, py + Math.cos(yaw - hfov / 2) * len];
  const b = [px + Math.sin(yaw + hfov / 2) * len, py + Math.cos(yaw + hfov / 2) * len];
  ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(...a); ctx.lineTo(...b); ctx.closePath();
  ctx.fillStyle = c.occluded ? 'rgba(194,59,42,0.25)' : `${KIND_COL[c.kind] || '#555'}55`;
  ctx.fill();
  ctx.strokeStyle = c.occluded ? css.getPropertyValue('--problem') : KIND_COL[c.kind] || '#555';
  ctx.lineWidth = 1;
  if (c.occluded) ctx.setLineDash([3, 2]);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath(); ctx.arc(px, py, 2.5, 0, Math.PI * 2); ctx.fillStyle = ctx.strokeStyle; ctx.fill();
}

function scaleBar(w) {
  const target = 120 / view.s;
  const nice = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find((n) => n >= target) || 1000;
  const L = nice * view.s;
  const x = w - 30 - L, y = 34;
  ctx.fillStyle = css.getPropertyValue('--ink');
  ctx.strokeStyle = css.getPropertyValue('--ink');
  ctx.lineWidth = 1;
  for (let i = 0; i < 4; i++) {
    ctx[i % 2 ? 'strokeRect' : 'fillRect'](x + (L / 4) * i, y, L / 4, 5);
  }
  ctx.strokeRect(x, y, L, 5);
  ctx.font = '11px Inter Variable, Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('0', x, y + 18);
  ctx.fillText(`${nice} m`, x + L, y + 18);
  const nx = x - 26, ny = y + 4;
  ctx.beginPath(); ctx.moveTo(nx, ny - 14); ctx.lineTo(nx + 6, ny + 6); ctx.lineTo(nx, ny + 2); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(nx, ny - 14); ctx.lineTo(nx - 6, ny + 6); ctx.lineTo(nx, ny + 2); ctx.closePath(); ctx.stroke();
  ctx.fillText('N', nx, ny + 20);
}

function titleBlock() {
  const counts = STATUSES.map((s) => data.buildings.filter((b) => b.status === s).length);
  const total = data.buildings.length || 1;
  const run = data.runs.at(-1);
  const open = data.buildings.reduce((a, b) => a + b.discrepancies.filter((d) => d.status === 'open' || d.status === 'investigate').length, 0);
  const cv = data.coverage;
  $('#titleblock').innerHTML = `
    <div class="tb-name">${esc(AREA.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()))}</div>
    <div class="tb-row"><div class="tb-cell"><div class="tb-k">Buildings</div><div class="tb-v">${data.buildings.length}</div></div><div class="tb-cell"><div class="tb-k">Approved</div><div class="tb-v">${counts[5]} of ${data.buildings.length}</div></div></div>
    <div class="tb-row"><div class="tb-cell"><div class="tb-k">Cameras</div><div class="tb-v">${data.cameras.length} (${data.cameras.filter((c) => c.occluded).length} blocked)</div></div><div class="tb-cell"><div class="tb-k">Open issues</div><div class="tb-v">${open}</div></div></div>
    <div class="tb-row"><div class="tb-cell"><div class="tb-k">Last run</div><div class="tb-v">${run ? esc(run.run.slice(0, 16).replace('T', ' ')) : 'none yet'}</div></div><div class="tb-cell"><div class="tb-k">Seen twice or more</div><div class="tb-v">${cv ? Math.round((100 * cv.coveredByTwo) / cv.areaCells) + '%' : '—'}</div></div></div>
    <div class="ladder" title="${STATUSES.map((s, i) => `${s}: ${counts[i]}`).join(', ')}">${counts.map((n, i) => `<span style="width:${(100 * n) / total}%;background:${STATUS_COL[i]}"></span>`).join('')}</div>`;
}

function legend() {
  const el = $('#legend');
  if (layers.coverage) el.innerHTML = `<div><span class="sw" style="background:rgba(194,59,42,.4)"></span>No camera</div><div><span class="sw" style="background:rgba(201,138,27,.45)"></span>One camera</div><div><span class="sw" style="background:rgba(47,93,147,.45)"></span>Two or more</div>`;
  else el.innerHTML = STATUSES.map((s, i) => `<div><span class="sw" style="background:${STATUS_COL[i]}"></span>${s[0].toUpperCase() + s.slice(1).replace('-', ' ')}</div>`).join('') + `<div><span class="sw" style="background:none;border:2px solid var(--problem)"></span>High-severity issue</div>`;
}

function fmt(v, bad) { return `<span class="v${bad ? ' bad' : ''}">${v ?? '—'}</span>`; }

function renderPanel() {
  const p = $('#panel');
  if (!selected) {
    p.innerHTML = `<h1>Inspection queue</h1><p class="sub">Highest priority first: issues you reopened, then open discrepancies, landmarks, thin references and recent changes.</p>
      <ul class="queue">${data.buildings.map((b) => {
        const last = b.inspections.at(-1);
        const m = last?.metrics || {};
        const open = b.discrepancies.filter((d) => d.status === 'open' || d.status === 'investigate').length;
        return `<li tabindex="0" data-id="${esc(b.id)}"><span class="dot" style="background:${STATUS_COL[STATUSES.indexOf(b.status)]}"></span><span class="nm">${esc(b.name)}</span><span class="meta">${esc(b.status)}${m.height?.p90Abs != null ? ` · height ${m.height.p90Abs} m` : ''}${open ? ` · <span class="bad">${open} open</span>` : ''}</span></li>`;
      }).join('')}</ul>`;
    for (const li of p.querySelectorAll('.queue li')) {
      li.onclick = () => select(li.dataset.id, true);
      li.onkeydown = (e) => { if (e.key === 'Enter') select(li.dataset.id, true); };
    }
    return;
  }
  const b = data.byId[selected];
  if (!b) { p.innerHTML = `<button class="back">All buildings</button><p class="empty">${esc(selected)} has no ledger entry yet. Run <code>npm run inspect</code>.</p>`; $('.back', p).onclick = () => select(null); return; }
  const last = b.inspections.at(-1);
  const m = last?.metrics || {};
  const o = m.ortho || {}, h = m.height || {}, cl = m.clipping, rc = o.roofColour, gr = m.ground, wl = m.walls;
  const zones = (gr?.zones || []).filter((z) => z.dFocus <= 8);
  const chk = b.review?.checklist || {};
  const si = STATUSES.indexOf(b.status);
  const cams = data.camsByB[b.id] || [];
  const first = cams.find((c) => !c.ortho && !c.occluded) || cams[0];
  const comp = last?.composites || {};
  const habs = b.references.filter((r) => r.kind === 'habs-sheet');
  p.innerHTML = `
    <button class="back">All buildings</button>
    <h1>${esc(b.name)}</h1>
    <p class="sub">${esc(b.id)} · built ${esc(b.geo.year ?? '?')} · ${esc(b.geo.archetype ?? '')}${first ? ` · <button class="linkbtn" data-go="${esc(first.id)}">Open in game</button>` : ''}</p>
    <h2>Acceptance</h2>
    <ol class="steps">${STEP_TEXT.map((t, i) => `<li class="${si >= i + 1 ? 'ok' : 'no'}">${t}</li>`).join('')}</ol>
    <div class="metrics" style="margin-top:10px">${['architecture', 'position', 'materials', 'clipping'].map((k) => `<div><span class="k">${k[0].toUpperCase() + k.slice(1)} review</span>${fmt(chk[k] || 'not yet', chk[k] === 'issue')}</div>`).join('')}</div>
    ${b.statusReasons?.length ? `<p class="why">${b.statusReasons.map(esc).join('<br>')}</p>` : ''}
    <h2>Measurements</h2>
    ${last ? `<div class="metrics">
      <div><span class="k">Aerial edge F1</span>${fmt(o.error ? 'error' : o.f1, o.f1 != null && o.f1 < 0.5)}</div>
      <div><span class="k">Best offset east, south</span>${fmt(o.bestOffset ? `${o.bestOffset.east}, ${o.bestOffset.south} m` : null, o.bestOffset && Math.hypot(o.bestOffset.east, o.bestOffset.south) > 1)}</div>
      <div><span class="k">Canopy over outline</span>${fmt(o.canopyBand != null ? Math.round(o.canopyBand * 100) + '%' : null)}</div>
      <div><span class="k">Height vs lidar, median</span>${fmt(h.medianDiff != null ? h.medianDiff + ' m' : h.error ? 'error' : null, Math.abs(h.medianDiff ?? 0) > 1)}</div>
      <div><span class="k">Height, 90th pct error</span>${fmt(h.p90Abs != null ? h.p90Abs + ' m' : null, (h.p90Abs ?? 0) > 2)}</div>
      <div><span class="k">Roof form</span>${fmt(h.roofShapeSuspect ? 'suspect' : h.shapeResidualP90 != null ? 'consistent' : null, h.roofShapeSuspect)}</div>
      <div><span class="k">Useful viewpoints</span>${fmt(last.useful, last.useful < 6)}</div>
      <div><span class="k">Blocked viewpoints</span>${fmt(last.occluded)}</div>
      <div><span class="k">Inspected</span>${fmt(esc(last.run.slice(0, 16).replace('T', ' ')))}</div>
      <div><span class="k">Roof colour, game / aerial</span>${fmt(rc?.game ? `${esc(rc.game.name)} / ${esc(rc.aerial.name)}` : rc?.note ? 'hidden by trees' : null, rc && rc.familyMatch === false)}</div>
      <div><span class="k">Z-fighting faces</span>${fmt(cl?.zFighting, cl?.zFighting > 0)}</div>
      <div><span class="k">Trees through building</span>${fmt(cl ? `${cl.treeClip}${cl.treeWorst ? `, up to ${cl.treeWorst} m` : ''}` : null, cl?.treeClip > 0)}</div>
      <div><span class="k">Outside own footprint</span>${fmt(cl ? `${cl.spill} m` : null, cl?.spill > 0)}</div>
      <div><span class="k">Ground unlike aerial, nearby</span>${fmt(gr ? `${zones.reduce((a, z) => a + z.area, 0)} m²` : null, zones.length > 0)}</div>
      <div><span class="k">Walls, game / documented</span>${fmt(wl?.dominant ? `${esc(wl.dominant)} / ${esc(wl.expected ?? 'unknown')}` : null, wl?.mismatch)}</div>
      <div><span class="k">Wall brick share</span>${fmt(wl?.shares ? Math.round(wl.shares.brick * 100) + '%' : null)}</div>
    </div>
    ${zones.length ? `<ul class="disc" style="margin-top:10px">${zones.map((z, i) => `<li class="medium"><div>${esc(z.game)} in the game where the aerial shows ${esc(z.aerial)}</div><div class="t">${z.area} m² at ${z.x}, ${z.z} · <button data-zone="${i}">Go there</button></div></li>`).join('')}</ul>` : ''}` : '<p class="empty">Not inspected yet. Run <code>npm run inspect -- --only ' + esc(b.id) + '</code>.</p>'}
    <div class="figs">
      ${comp.ortho ? `<h2>Top-down vs aerial</h2><img src="${fileUrl(comp.ortho)}" alt="Game top-down render beside the VBMP aerial, with edge overlay" data-cap="Game flat ortho, VBMP aerial, blend with UVA footprint, edge agreement">` : ''}
      ${comp.ground ? `<h2>Ground and paving vs aerial</h2><img src="${fileUrl(comp.ground)}" alt="Game ground surfaces beside the aerial, with cells whose material differs" data-cap="Each mismatched 0.5 m cell: upper-left triangle is the game's material, lower-right the aerial's. Trees, buildings and shadows are skipped.">` : ''}
      ${comp.height ? `<h2>Height vs lidar</h2><img src="${fileUrl(comp.height)}" alt="Game height map beside the 2015 lidar surface and the difference heatmap" data-cap="Blue: game lower than lidar. Red: game higher. Green: tree canopy, excluded.">` : ''}
      ${comp.sheet ? `<h2>Viewpoints</h2><img src="${fileUrl(comp.sheet)}" alt="Contact sheet of every perspective camera" data-cap="Every perspective camera for this building">` : ''}
    </div>
    <h2>Discrepancies</h2>
    ${b.discrepancies.length ? `<ul class="disc">${b.discrepancies.map((d) => {
      const cam = cams.find((c) => c.id === d.evidence?.camera) || first;
      return `<li class="${esc(d.severity)}${d.status === 'fixed' || d.status === 'wontfix' ? ' done' : ''}"><div>${esc(d.description)}</div><div class="t">${esc(d.id)} · ${esc(d.severity)} · ${d.class === 'geo' ? 'geographic' : 'visual'} / ${esc(d.type)} · ${esc(d.status)}${d.by === 'user' ? ' · from you' : ''}${cam ? ` · <button data-go="${esc(cam.id)}">Go there</button>` : ''}</div>${d.fix?.description ? `<div class="t">Fix: ${esc(d.fix.description)}</div>` : ''}</li>`;
    }).join('')}</ul>` : '<p class="empty">None recorded.</p>'}
    ${b.status === 'approved' ? `<div class="reopen"><h2>Not right?</h2><textarea id="note" placeholder="What looks wrong, and where"></textarea><button id="reopen">Reopen building</button></div>` : ''}
    <h2>References</h2>
    <ul class="refs">${b.references.map((r) => `<li>${r.url || r.path ? `<a href="${esc(r.url || fileUrl(r.path))}" target="_blank" rel="noopener">${esc(r.source)}</a>` : esc(r.source)}<span class="conf">${esc(r.confidence)}</span></li>`).join('')}</ul>
    ${habs.length ? `<div class="thumbs">${habs.map((r) => `<img loading="lazy" src="${fileUrl(r.path)}" alt="${esc(r.source)}" data-cap="${esc(r.source)}">`).join('')}</div>` : ''}
    <h2>Viewpoints in game</h2>
    <ul class="refs">${cams.filter((c) => !c.ortho).map((c) => `<li><button class="linkbtn" data-go="${esc(c.id)}">${esc(c.id.split('/').pop())}</button> <span class="conf">${esc(c.kind)}${c.occluded ? ' · blocked by ' + esc(c.occluded.by) : ''}</span>${last?.cameras?.includes(c.id) ? ` · <button class="linkbtn" data-shot="${esc(c.id)}">capture</button>` : ''}</li>`).join('')}</ul>
    <h2>History</h2>
    <ul class="history">${[...b.inspections].reverse().map((i) => `<li>${esc(i.run.slice(0, 16).replace('T', ' '))} · ${esc(i.commit || '')} · ${i.cameras.length} cameras · F1 ${i.metrics?.ortho?.f1 ?? '—'} · height p90 ${i.metrics?.height?.p90Abs ?? '—'}</li>`).join('') || '<li>No runs yet</li>'}</ul>`;
  $('.back', p).onclick = () => select(null);
  for (const el of p.querySelectorAll('[data-go]')) el.onclick = () => { const c = cams.find((x) => x.id === el.dataset.go) || data.cameras.find((x) => x.id === el.dataset.go); if (c) window.open(gameUrl(c), '_blank'); };
  for (const el of p.querySelectorAll('[data-zone]')) el.onclick = () => {
    const z = zones[+el.dataset.zone];
    const persp = cams.filter((c) => !c.ortho && !c.occluded);
    const near = persp.sort((a, c) => Math.hypot(a.pos[0] - z.x, a.pos[2] - z.z) - Math.hypot(c.pos[0] - z.x, c.pos[2] - z.z))[0];
    if (near) window.open(gameUrl({ ...near, look: [z.x, near.pos[1] - 2.5, z.z] }), '_blank');
  };
  for (const el of p.querySelectorAll('[data-shot]')) el.onclick = () => {
    const run = last.captureRuns?.[el.dataset.shot] || last.run;
    openViewer(fileUrl(`inspection/captures/${run}/${safeId(el.dataset.shot)}.png`), el.dataset.shot);
  };
  for (const img of p.querySelectorAll('.figs img, .thumbs img')) img.onclick = () => openViewer(img.src, img.dataset.cap);
  const btn = $('#reopen', p);
  if (btn) btn.onclick = async () => {
    btn.disabled = true;
    await fetch('/__inspect/reopen', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ area: AREA, id: b.id, note: $('#note', p).value }) });
    await load();
  };
}

function openViewer(src, cap) {
  const v = $('#viewer');
  $('img', v).src = src;
  $('p', v).textContent = cap || '';
  v.hidden = false;
}
$('#viewer').onclick = () => { $('#viewer').hidden = true; };
addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#viewer').hidden = true; });

function select(id, center = false) {
  selected = id;
  const u = new URL(location.href);
  if (id) u.searchParams.set('b', id); else u.searchParams.delete('b');
  history.replaceState(null, '', u);
  if (id && center) {
    const rings = data.footprints[id];
    if (rings) {
      const r = rings[0];
      let x = 0, z = 0;
      for (let i = 0; i < r.length; i += 2) { x += r[i]; z += r[i + 1]; }
      view.cx = x / (r.length / 2); view.cz = z / (r.length / 2);
      view.s = Math.max(view.s, 2.2);
    }
  }
  renderPanel();
  draw();
  $('#panel').scrollTop = 0;
}

function hitCamera(px, py) {
  const cams = layers.cameras ? data.cameras : selected ? data.camsByB[selected] || [] : [];
  let best = null, bd = 8;
  for (const c of cams) {
    if (c.ortho) continue;
    const [x, y] = toScreen(c.pos[0], c.pos[2]);
    const d = Math.hypot(x - px, y - py);
    if (d < bd) { bd = d; best = c; }
  }
  return best;
}

function hitBuilding(px, py) {
  const [x, z] = toWorld(px, py);
  for (const [id, rings] of Object.entries(data.footprints)) {
    let inside = false;
    for (const r of rings)
      for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        const xi = r[i], zi = r[i + 1], xj = r[j], zj = r[j + 1];
        if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
      }
    if (inside) return id;
  }
  return null;
}

let drag = null;
canvas.addEventListener('pointerdown', (e) => { drag = { x: e.offsetX, y: e.offsetY, cx: view.cx, cz: view.cz, moved: false }; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', (e) => {
  if (!drag) { canvas.title = (() => { const c = data && hitCamera(e.offsetX, e.offsetY); if (c) return `${c.id}: open in game`; const b = data && hitBuilding(e.offsetX, e.offsetY); return b ? data.byId[b]?.name || b : ''; })(); return; }
  const dx = e.offsetX - drag.x, dy = e.offsetY - drag.y;
  if (Math.hypot(dx, dy) > 3) { drag.moved = true; canvas.classList.add('dragging'); }
  view.cx = drag.cx - dx / view.s; view.cz = drag.cz - dy / view.s;
  draw();
});
canvas.addEventListener('pointerup', (e) => {
  canvas.classList.remove('dragging');
  const d = drag; drag = null;
  if (!d || d.moved) return;
  const c = hitCamera(e.offsetX, e.offsetY);
  if (c) { window.open(gameUrl(c), '_blank'); return; }
  select(hitBuilding(e.offsetX, e.offsetY));
});
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const [wx, wz] = toWorld(e.offsetX, e.offsetY);
  view.s = Math.min(40, Math.max(0.2, view.s * Math.exp(-e.deltaY * 0.0015)));
  const [nx, nz] = toWorld(e.offsetX, e.offsetY);
  view.cx += wx - nx; view.cz += wz - nz;
  draw();
}, { passive: false });
addEventListener('resize', draw);
for (const btn of document.querySelectorAll('#layers button')) btn.onclick = () => {
  const k = btn.dataset.layer;
  layers[k] = !layers[k];
  btn.setAttribute('aria-pressed', String(layers[k]));
  legend();
  draw();
};

load().catch((e) => { $('#panel').innerHTML = `<h1>Inspection queue</h1><p class="empty">Could not load the ledger: ${esc(e.message)}. Start the dev server with <code>npm run dev</code> and run <code>npm run inspect</code>.</p>`; });
