import { writeFileSync, readFileSync, mkdirSync, existsSync, statSync, createReadStream, readdirSync, rmSync } from 'node:fs';
import { resolve, extname } from 'node:path';
import { ROOT, paths, readJson, writeJson } from './lib.mjs';
import { ledgerSummary, reopen } from './ledger.mjs';

export const safeId = (id) => id.replace(/[^A-Za-z0-9._-]+/g, '__');

const readBody = (req) => new Promise((res, rej) => {
  const parts = [];
  req.on('data', (d) => parts.push(d));
  req.on('end', () => res(Buffer.concat(parts)));
  req.on('error', rej);
});

const unpack = (buf) => {
  const n = buf.readUInt32LE(0);
  return { meta: JSON.parse(buf.subarray(4, 4 + n).toString('utf8')), bytes: buf.subarray(4 + n) };
};

const send = (res, code, data) => {
  res.statusCode = code;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(data));
};

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json', '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.md': 'text/markdown' };
const SERVABLE = ['inspection/', 'reference/', 'uva-source-data/', 'reports/'].map((d) => resolve(ROOT, d));

export function planFor(area) {
  const plan = readJson(paths.plan(area));
  const manual = readJson(paths.manualPlan(area), { cameras: [] }).cameras;
  return { ...plan, cameras: [...plan.cameras.filter((c) => c.kind !== 'manual'), ...manual] };
}

export function inspectPlugin() {
  return {
    name: 'uvasim-inspect',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url.startsWith('/__inspect/')) return next();
        const url = new URL(req.url, 'http://x');
        const route = url.pathname.slice('/__inspect/'.length);
        try {
          if (route === 'plan' && req.method === 'GET') {
            const plan = planFor(url.searchParams.get('area'));
            const run = url.searchParams.get('run');
            const dir = run ? paths.captures(run) : null;
            const done = dir && existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json') && !f.startsWith('_')).map((f) => { try { return JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')).camera.id; } catch { return null; } }).filter(Boolean) : [];
            return send(res, 200, { ...plan, done });
          }
          if (route === 'ledger' && req.method === 'GET') return send(res, 200, ledgerSummary(url.searchParams.get('area')));
          if (route === 'file' && req.method === 'GET') {
            const file = resolve(ROOT, url.searchParams.get('path') || '');
            if (!SERVABLE.some((d) => file.startsWith(d + '/')) || !existsSync(file) || !statSync(file).isFile()) return send(res, 404, { error: 'not found' });
            res.setHeader('content-type', MIME[extname(file).toLowerCase()] || 'application/octet-stream');
            res.setHeader('cache-control', 'no-cache');
            return createReadStream(file).pipe(res);
          }
          if (req.method !== 'POST') return send(res, 405, { error: 'method' });
          const body = await readBody(req);
          if (route === 'capture') {
            const { meta, bytes } = unpack(body);
            const dir = paths.captures(meta.run);
            mkdirSync(dir, { recursive: true });
            const base = `${dir}/${safeId(meta.camera.id)}`;
            if (!bytes.length) return send(res, 400, { error: `empty capture for ${meta.camera.id}` });
            writeFileSync(`${base}.${meta.ext}`, bytes);
            writeFileSync(`${base}.json`, JSON.stringify(meta, null, 2));
            return send(res, 200, { ok: true });
          }
          if (route === 'hashes' || route === 'done') {
            const data = JSON.parse(body.toString('utf8'));
            const run = data.run || 'failed-' + Date.now();
            writeJson(`${paths.captures(run)}/_${route}.json`, data);
            if (route === 'done' && data.error && !data.run) writeJson(`${paths.captures('_last-error')}/_done.json`, data);
            if (route === 'done' && data.error && data.run) { rmSync(`${paths.captures(run)}/_done.json`, { force: true }); writeJson(`${paths.captures(run)}/_error.json`, data); }
            return send(res, 200, { ok: true });
          }
          if (route === 'manual') {
            const { meta, bytes } = unpack(body);
            const area = meta.area;
            if (!area) return send(res, 400, { error: 'no area loaded' });
            const file = paths.manualPlan(area);
            const plan = readJson(file, { area, cameras: [] });
            const id = `manual/${meta.timestamp.replace(/[:.]/g, '-')}`;
            const cam = { ...meta.camera, id };
            plan.cameras.push(cam);
            writeJson(file, plan);
            const dir = paths.captures('manual');
            mkdirSync(dir, { recursive: true });
            writeFileSync(`${dir}/${safeId(id)}.png`, bytes);
            writeFileSync(`${dir}/${safeId(id)}.json`, JSON.stringify({ ...meta, camera: cam, run: 'manual', ext: 'png' }, null, 2));
            return send(res, 200, { ok: true, id });
          }
          if (route === 'reopen') {
            const { area, id, note } = JSON.parse(body.toString('utf8'));
            return send(res, 200, reopen(area, id, note));
          }
          return send(res, 404, { error: 'unknown route' });
        } catch (e) {
          console.error(`[inspect] ${req.method} ${req.url}: ${e?.stack || e}`);
          return send(res, 500, { error: String(e?.stack || e) });
        }
      });
    },
  };
}
