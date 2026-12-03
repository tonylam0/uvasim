import { spawn, execSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { ROOT, paths, readJson, writeJson, parseArgs, listArg, loadArea, geoHash } from './lib.mjs';
import { buildPlan } from './plan.mjs';
import { compareRun } from './compare/index.mjs';
import { applyRun, writeReport, loadEntry } from './ledger.mjs';

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function commitId() {
  try {
    const sha = execSync('git rev-parse --short HEAD', { cwd: ROOT }).toString().trim();
    const dirty = execSync('git status --porcelain', { cwd: ROOT }).toString().trim() ? '-dirty' : '';
    return sha + dirty;
  } catch { return null; }
}

async function capture(base, area, run, query, timeoutMs, log) {
  const url = `${base}?inspect=${encodeURIComponent(area)}&run=${encodeURIComponent(run)}${query}`;
  const profile = mkdtempSync(join(tmpdir(), 'uvasim-inspect-'));
  const chrome = spawn(CHROME, [
    '--headless=new', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist',
    '--window-size=1600,1000', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--enable-logging=stderr', '--v=0', url,
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let errors = [];
  chrome.stderr.on('data', (d) => {
    for (const line of d.toString().split('\n')) {
      const m = line.match(/CONSOLE.*?"(.*)", source/) || line.match(/(\[inspect\].*)/);
      if (!m) continue;
      if (/\[inspect\]/.test(m[1])) log(`  ${m[1]}`);
      else if (/error|failed|uncaught/i.test(m[1])) errors.push(m[1]);
    }
  });
  const done = `${paths.captures(run)}/_done.json`;
  const failed = `${paths.captures(run)}/_error.json`;
  rmSync(failed, { force: true });
  const t0 = Date.now();
  try {
    while (!existsSync(done)) {
      if (Date.now() - t0 > timeoutMs) throw new Error(`capture timed out after ${Math.round(timeoutMs / 1000)} s${errors.length ? `; page errors: ${errors.slice(-3).join(' | ')}` : ''}`);
      if (existsSync(failed)) throw Object.assign(new Error(`page failed: ${readJson(failed).error.split('\n')[0]}`), { retry: true });
      if (chrome.exitCode != null) throw new Error(`Chrome exited (${chrome.exitCode}) before finishing${errors.length ? `: ${errors.slice(-3).join(' | ')}` : ''}`);
      await sleep(500);
    }
  } finally {
    chrome.kill('SIGTERM');
    await sleep(300);
    rmSync(profile, { recursive: true, force: true });
  }
  const d = readJson(done);
  if (d.error) throw Object.assign(new Error(`page failed: ${String(d.error).split('\n')[0]}`), { retry: true });
  return d;
}

export async function inspect(area, opts = {}) {
  const log = opts.log || console.log;
  const planFile = paths.plan(area);
  if (opts.replan || !existsSync(planFile) || statSync(paths.area(area)).mtimeMs > statSync(planFile).mtimeMs) {
    writeJson(planFile, buildPlan(area));
    log('plan regenerated');
  }
  const plan = readJson(planFile);
  const server = await createServer({ root: ROOT, configFile: join(ROOT, 'vite.config.js'), logLevel: 'warn', server: { port: opts.port || 5199, strictPort: false, open: false } });
  await server.listen();
  const base = server.resolvedUrls.local[0];
  const commit = commitId();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const run = opts.run || stamp;
  try {
    let only = opts.only || null;
    let hashes = null;
    if (opts.changed) {
      const hrun = `${stamp}-hashes`;
      await capture(base, area, hrun, '&hashesOnly', 180000, log);
      hashes = readJson(`${paths.captures(hrun)}/_hashes.json`).hashes;
      const areaData = loadArea(area);
      only = areaData.buildings.filter((b) => {
        const e = loadEntry(area, b.id);
        const last = e?.inspections?.at(-1);
        return !last || last.geoHash !== geoHash(b) || last.lookHash !== hashes[b.id]?.lookHash;
      }).map((b) => b.id);
      rmSync(paths.captures(hrun), { recursive: true, force: true });
      log(`changed or never inspected: ${only.length} building(s)${only.length ? ': ' + only.join(', ') : ''}`);
      if (!only.length) return { run: null, results: {} };
    }
    let cams = plan.cameras;
    if (only) cams = cams.filter((c) => c.targets.some((t) => only.includes(t)) || only.includes(c.id));
    if (opts.kinds) cams = cams.filter((c) => opts.kinds.includes(c.kind));
    const q = `${only ? `&only=${only.join(',')}` : ''}${opts.kinds ? `&kinds=${opts.kinds.join(',')}` : ''}${opts.settle ? `&settle=${opts.settle}` : ''}${commit ? `&commit=${commit}` : ''}`;
    log(`capturing ${cams.length} cameras (run ${run}) at ${base}`);
    const t0 = Date.now();
    for (let attempt = 1; ; attempt++) {
      try {
        await capture(base, area, run, q, 180000 + cams.length * 4000, log);
        break;
      } catch (e) {
        if (!e.retry || attempt >= 4) throw e;
        log(`  ${e.message}; resuming (attempt ${attempt + 1})`);
      }
    }
    log(`captured in ${Math.round((Date.now() - t0) / 1000)} s`);
    hashes ??= readJson(`${paths.captures(run)}/_hashes.json`).hashes;
  } finally {
    await server.close();
  }
  log('comparing');
  const results = compareRun(area, run, { log });
  const hashesRun = readJson(`${paths.captures(run)}/_hashes.json`).hashes;
  applyRun(area, run, results, hashesRun, { commit, cameras: Object.values(results).reduce((a, r) => a + r.cameras.length, 0), options: { only: opts.only || null, kinds: opts.kinds || null, changed: !!opts.changed } });
  writeReport(area);
  log(`ledger updated; report: reports/${area}-inspection.md`);
  return { run, results };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = parseArgs(process.argv.slice(2));
  const area = args._[0] || 'academical-village';
  inspect(area, { only: listArg(args.only), kinds: listArg(args.kinds), changed: !!args.changed, settle: args.settle, replan: !!args.replan, run: typeof args.run === "string" ? args.run : undefined, port: args.port ? +args.port : undefined })
    .then(() => process.exit(0))
    .catch((e) => { console.error(e.message || e); process.exit(1); });
}
