import * as THREE from 'three';

const enc = new TextEncoder();

async function postPacked(url, meta, bytes) {
  const head = enc.encode(JSON.stringify(meta));
  const len = new Uint8Array(new Uint32Array([head.length]).buffer);
  const body = new Blob([len, head, bytes || new Uint8Array(0)]);
  const r = await fetch(url, { method: 'POST', body });
  if (!r.ok) throw new Error(`${url} -> ${r.status}`);
  return r.json().catch(() => ({}));
}

const postJson = (url, data) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) }).then((r) => r.json().catch(() => ({})));

function fnv(h, v) {
  h ^= v & 0xffff; h = Math.imul(h, 16777619);
  h ^= v >>> 16; h = Math.imul(h, 16777619);
  return h >>> 0;
}

function inRing(x, z, r) {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], zi = r[i + 1], xj = r[j], zj = r[j + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function edgeDist(x, z, r) {
  let best = Infinity;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const ax = r[j], az = r[j + 1], ex = r[i] - ax, ez = r[i + 1] - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1e-9)));
    best = Math.min(best, Math.hypot(ax + ex * t - x, az + ez * t - z));
  }
  return best;
}

export function lookHashes(meshes, area, reach = 4) {
  const recs = area.buildings.map((b) => {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const r of b.footprint.rings) for (let i = 0; i < r.length; i += 2) {
      x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]);
    }
    return { id: b.id, rings: b.footprint.rings, x0: x0 - reach, x1: x1 + reach, z0: z0 - reach, z1: z1 + reach, h1: 2166136261, h2: 3323198485, tris: 0 };
  });
  const G = 16, grid = new Map();
  recs.forEach((r, i) => {
    for (let gx = Math.floor(r.x0 / G); gx <= Math.floor(r.x1 / G); gx++)
      for (let gz = Math.floor(r.z0 / G); gz <= Math.floor(r.z1 / G); gz++) {
        const k = gx * 100000 + gz;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(i);
      }
  });
  for (const mesh of meshes) {
    const pos = mesh.geometry.attributes.position.array, col = mesh.geometry.attributes.color.array;
    for (let t = 0; t < pos.length; t += 9) {
      const cx = (pos[t] + pos[t + 3] + pos[t + 6]) / 3, cz = (pos[t + 2] + pos[t + 5] + pos[t + 8]) / 3;
      const cand = grid.get(Math.floor(cx / G) * 100000 + Math.floor(cz / G));
      if (!cand) continue;
      let best = null, bestD = reach;
      for (const i of cand) {
        const r = recs[i];
        if (cx < r.x0 || cx > r.x1 || cz < r.z0 || cz > r.z1) continue;
        if (r.rings.reduce((a, ring) => (inRing(cx, cz, ring) ? !a : a), false)) { best = r; break; }
        const d = Math.min(...r.rings.map((ring) => edgeDist(cx, cz, ring)));
        if (d < bestD) { bestD = d; best = r; }
      }
      if (!best) continue;
      best.tris++;
      for (let k = 0; k < 9; k++) {
        const q = Math.round(pos[t + k] * 100);
        best.h1 = fnv(best.h1, q); best.h2 = fnv(best.h2 ^ 0x9e3779b9, q);
      }
      for (let k = 0; k < 9; k += 3) {
        const q = (Math.round(col[t + k] * 255) << 16) | (Math.round(col[t + k + 1] * 255) << 8) | Math.round(col[t + k + 2] * 255);
        best.h1 = fnv(best.h1, q); best.h2 = fnv(best.h2 ^ 0x85ebca6b, q);
      }
    }
  }
  const out = {};
  for (const r of recs) out[r.id] = { lookHash: r.h1.toString(16).padStart(8, '0') + r.h2.toString(16).padStart(8, '0'), tris: r.tris };
  return out;
}

const heightMaterial = () => new THREE.ShaderMaterial({
  vertexShader: 'varying float vY; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vY = w.y; gl_Position = projectionMatrix * viewMatrix * w; }',
  fragmentShader: 'varying float vY; void main() { gl_FragColor = vec4(vY, 1.0, 0.0, 1.0); }',
  side: THREE.DoubleSide,
});

export async function runInspection(ctx) {
  const { renderer, scene, camera, composer, terrain, world, sky, player, params, stepWorld, area } = ctx;
  const canvas = renderer.domElement;
  const areaName = params.get('inspect');
  const run = params.get('run') || new Date().toISOString().replace(/[:.]/g, '-');
  const only = params.get('only')?.split(',').filter(Boolean) || null;
  const kinds = params.get('kinds')?.split(',').filter(Boolean) || null;
  const settle = +(params.get('settle') || 4);
  const log = (m) => console.info(`[inspect] ${m}`);

  const plan = await fetch(`/__inspect/plan?area=${encodeURIComponent(areaName)}&run=${encodeURIComponent(run)}`).then((r) => r.json());
  const already = new Set(plan.done || []);
  let cams = plan.cameras;
  if (only) cams = cams.filter((c) => c.targets.some((t) => only.includes(t)) || only.includes(c.id));
  if (kinds) cams = cams.filter((c) => kinds.includes(c.kind));
  const order = { game: 0, flat: 1, height: 2 };
  cams = [...cams].sort((a, b) => order[a.style] - order[b.style]);
  const total = cams.length;
  cams = cams.filter((c) => !already.has(c.id));
  log(`run ${run}: ${cams.length} cameras${already.size ? ` (${total - cams.length} already captured, resuming)` : ''}`);

  const gl = renderer.getContext();
  if (!already.size || params.has('hashesOnly')) {
    const hashes = area ? lookHashes(world.buildingMeshes, area) : {};
    const checks = ctx.checks ? ctx.checks() : null;
    await postJson('/__inspect/hashes', { run, area: areaName, hashes, checks, seaLevelOffset: terrain.seaLevelOffset, commit: params.get('commit') || null });
  }
  if (params.has('hashesOnly')) {
    await postJson('/__inspect/done', { run, area: areaName, count: 0 });
    window.__inspectDone = run;
    return;
  }

  player.root.visible = false;
  renderer.setPixelRatio(1);
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 400);
  ortho.up.set(0, 0, -1);
  const hmat = heightMaterial();
  const savedBg = scene.background, savedTone = renderer.toneMapping;
  const ground = (x, z) => terrain.heightAt(x, z);
  let styleNow = null, sizeNow = '';
  const sizeTo = (w, h, composerToo) => {
    const k = `${w}x${h}${composerToo ? 'c' : ''}`;
    if (k === sizeNow) return;
    sizeNow = k;
    renderer.setSize(w, h, false);
    if (composerToo) composer.setSize(w, h);
  };

  const setStyle = (style) => {
    if (style === styleNow) return;
    styleNow = style;
    renderer.toneMapping = style === 'game' ? savedTone : THREE.NeutralToneMapping;
  };

  for (let i = 0; i < cams.length; i++) {
    const c = cams[i];
    const t0 = performance.now();
    sky.timeOverride = c.time ?? 12;
    setStyle(c.style);
    let bytes, ext, extra = {};
    if (!c.ortho) {
      sizeTo(c.w, c.h, true);
      camera.aspect = c.w / c.h;
      camera.fov = c.fov || 50;
      camera.updateProjectionMatrix();
      camera.position.set(c.pos[0], ground(c.pos[0], c.pos[2]) + c.pos[1], c.pos[2]);
      camera.lookAt(c.look[0], ground(c.look[0], c.look[2]) + c.look[1], c.look[2]);
      camera.updateMatrixWorld();
      for (let f = 0; f < settle; f++) {
        stepWorld(1 / 60, c.look[0], ground(c.look[0], c.look[2]), c.look[2]);
        composer.render(1 / 60);
      }
      bytes = await new Promise((res) => canvas.toBlob(res, 'image/png'));
      ext = 'png';
    } else {
      const o = c.ortho;
      sizeTo(c.w, c.h, false);
      const cx = (o.x0 + o.x1) / 2, cz = (o.z0 + o.z1) / 2;
      const top = ground(cx, cz) + 120;
      ortho.left = -(o.x1 - o.x0) / 2; ortho.right = (o.x1 - o.x0) / 2;
      ortho.top = (o.z1 - o.z0) / 2; ortho.bottom = -(o.z1 - o.z0) / 2;
      ortho.near = 1; ortho.far = 400;
      ortho.position.set(cx, top, cz);
      ortho.lookAt(cx, top - 10, cz);
      ortho.updateProjectionMatrix();
      ortho.updateMatrixWorld();
      if (c.style === 'height') {
        const rt = new THREE.WebGLRenderTarget(c.w, c.h, { type: THREE.FloatType, format: THREE.RGBAFormat, depthBuffer: true });
        ortho.layers.set(1);
        scene.overrideMaterial = hmat;
        scene.background = null;
        renderer.setRenderTarget(rt);
        renderer.setClearColor(0x000000, 0);
        renderer.clear();
        renderer.render(scene, ortho);
        const px = new Float32Array(c.w * c.h * 4);
        renderer.readRenderTargetPixels(rt, 0, 0, c.w, c.h, px);
        renderer.setRenderTarget(null);
        scene.overrideMaterial = null;
        scene.background = savedBg;
        ortho.layers.set(0);
        rt.dispose();
        const out = new Float32Array(c.w * c.h);
        for (let y = 0; y < c.h; y++) {
          const src = (c.h - 1 - y) * c.w;
          for (let x = 0; x < c.w; x++) {
            const k = (src + x) * 4;
            out[y * c.w + x] = px[k + 1] > 0.5 ? px[k] + terrain.seaLevelOffset : NaN;
          }
        }
        bytes = out.buffer;
        ext = 'f32';
        extra = { datum: 'NAVD88 m', seaLevelOffset: terrain.seaLevelOffset };
      } else {
        for (let f = 0; f < settle; f++) {
          stepWorld(1 / 60, cx, ground(cx, cz), cz, ortho);
          scene.fog.near = 1e5; scene.fog.far = 1e6;
          renderer.setRenderTarget(null);
          renderer.render(scene, ortho);
        }
        bytes = await new Promise((res) => canvas.toBlob(res, 'image/png'));
        ext = 'png';
      }
    }
    if (gl.isContextLost()) throw new Error(`WebGL context lost at ${c.id}`);
    if (!bytes || (bytes instanceof Blob && !bytes.size)) throw new Error(`empty capture at ${c.id} (canvas ${canvas.width}x${canvas.height})`);
    const buf = bytes instanceof Blob ? new Uint8Array(await bytes.arrayBuffer()) : new Uint8Array(bytes);
    await postPacked('/__inspect/capture', { run, area: areaName, ext, camera: c, timestamp: new Date().toISOString(), ms: Math.round(performance.now() - t0), ...extra }, buf);
    if (i % 25 === 0 || i === cams.length - 1) log(`${i + 1}/${cams.length} ${c.id}`);
  }
  await postJson('/__inspect/done', { run, area: areaName, count: cams.length });
  log(`done ${run}`);
  window.__inspectDone = run;
}

export function manualCapture(ctx) {
  const { renderer, camera, terrain, area, sky } = ctx;
  return new Promise((resolve) => renderer.domElement.toBlob(async (blob) => {
    const dir = new THREE.Vector3();
    camera.getWorldDirection(dir);
    const p = camera.position;
    const lx = p.x + dir.x * 25, lz = p.z + dir.z * 25, ly = p.y + dir.y * 25;
    const near = (area?.buildings || []).map((b) => ({ id: b.id, d: Math.hypot(b.footprint.centroid[0] - p.x, b.footprint.centroid[1] - p.z) }))
      .filter((b) => b.d < 60).sort((a, b) => a.d - b.d).slice(0, 3).map((b) => b.id);
    const r2 = (v) => Math.round(v * 100) / 100;
    const cam = {
      kind: 'manual', targets: near, fov: camera.fov, time: sky.timeOverride ?? 12, style: 'game', w: 1600, h: 1000, ortho: null,
      pos: [r2(p.x), r2(p.y - terrain.heightAt(p.x, p.z)), r2(p.z)],
      look: [r2(lx), r2(ly - terrain.heightAt(lx, lz)), r2(lz)],
    };
    try {
      const res = await postPacked('/__inspect/manual', { area: area?.area, camera: cam, timestamp: new Date().toISOString() }, new Uint8Array(await blob.arrayBuffer()));
      resolve(res);
    } catch (e) { resolve({ error: String(e) }); }
  }, 'image/png'));
}
