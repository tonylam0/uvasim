import { existsSync } from 'node:fs';
import { paths, readJson, writeJson, parseArgs, p } from './lib.mjs';
import { loadEntry, saveEntry, computeStatus, expectedCameras, GEO_TYPES, VISUAL_TYPES, CHECKLIST, writeReport, refreshAll } from './ledger.mjs';
import { readPng, writeJpeg, fitWidth } from './compare/img.mjs';

const USAGE = `npm run inspect:note -- <command> <buildingId> [options] [--area academical-village]
  add <id> --type <${[...GEO_TYPES, ...VISUAL_TYPES].join('|')}> --severity <high|medium|low> --desc "..." [--camera id] [--metric "..."] [--reference "..."]
  close <id> <dN> --status <fixed|wontfix> [--desc "what changed"]
  investigate <id> <dN> [--desc "..."]
  review <id> --architecture <ok|minor|issue> --position <...> --materials <...> --clipping <...> --notes "..."
  approve <id> [--notes "..."]
  flag <id> <flag index> --note "why this pipeline flag is acceptable"
  ref <id> --kind <photo|drawing|map|habs-sheet|...> --source "..." [--url ...] [--path ...] [--date ...] [--confidence documented|unverified] [--pose "x,y,z,lx,ly,lz"]
  resolve-reopen <id> --notes "what was done"
  show <id>
  refresh`;

const args = parseArgs(process.argv.slice(2));
const [cmd, id, dId] = args._;
const area = args.area || 'academical-village';
const plan = readJson(paths.plan(area), { cameras: [] });
const die = (m) => { console.error(m); process.exit(1); };

function evidenceCopy(entry, dId, tag, composites) {
  const out = {};
  for (const [k, file] of Object.entries(composites || {})) {
    if (!file || !existsSync(file)) continue;
    const dest = `${paths.evidence(area)}/${entry.id}-${dId}-${tag}-${k}.jpg`;
    writeJpeg(dest, fitWidth(readPng(file), 1400), 80);
    out[k] = dest.replace(p(''), '');
  }
  return out;
}

const finish = (entry) => {
  const st = computeStatus(entry, { expected: expectedCameras(plan, entry.id) });
  entry.status = st.status;
  entry.statusReasons = st.reasons;
  saveEntry(area, entry);
  writeReport(area);
  console.log(`${entry.id} ${entry.name}: ${entry.status}${st.reasons.length ? ` (${st.reasons.join('; ')})` : ''}`);
};

if (!cmd || cmd === 'help') { console.log(USAGE); process.exit(0); }
if (cmd === 'refresh') { refreshAll(area); writeReport(area); console.log('ledger refreshed'); process.exit(0); }
const entry = loadEntry(area, id);
if (!entry) die(`no ledger entry for ${id} (run npm run inspect first)`);
const last = entry.inspections.at(-1);
const now = new Date().toISOString();

if (cmd === 'show') {
  console.log(JSON.stringify({ id: entry.id, name: entry.name, status: entry.status, reasons: entry.statusReasons, metrics: last?.metrics, composites: last?.composites, discrepancies: entry.discrepancies, references: entry.references.map((r) => `${r.kind}: ${r.source}`), flags: entry.geo.flags, flagNotes: entry.flagNotes }, null, 2));
  process.exit(0);
}
if (cmd === 'add') {
  const type = args.type;
  if (![...GEO_TYPES, ...VISUAL_TYPES].includes(type)) die(`unknown --type ${type}`);
  if (!['high', 'medium', 'low'].includes(args.severity)) die('--severity high|medium|low');
  if (!args.desc) die('--desc required');
  const n = `d${entry.discrepancies.length + 1}`;
  const d = {
    id: n, class: GEO_TYPES.includes(type) ? 'geo' : 'visual', type, severity: args.severity,
    description: args.desc, status: type === 'geo-conflict' ? 'investigate' : 'open', by: 'claude',
    opened: last?.run || now, openedDate: now,
    evidence: { camera: args.camera || null, metric: args.metric || null, reference: args.reference || null, composites: evidenceCopy(entry, n, 'before', last?.composites) },
  };
  entry.discrepancies.push(d);
  console.log(`added ${n}`);
  finish(entry);
} else if (cmd === 'close') {
  const d = entry.discrepancies.find((x) => x.id === dId) || die(`no discrepancy ${dId}`);
  if (d.type === 'geo-conflict' && args.status === 'fixed') die('a geo-conflict is resolved against the sources, not fixed in the model: use --status wontfix with the finding in --desc');
  d.status = args.status === 'wontfix' ? 'wontfix' : 'fixed';
  d.closed = last?.run || now;
  d.closedDate = now;
  d.fix = { description: args.desc || null, commit: last?.commit || null, before: d.evidence?.composites || {}, after: evidenceCopy(entry, d.id, 'after', last?.composites) };
  finish(entry);
} else if (cmd === 'investigate') {
  const d = entry.discrepancies.find((x) => x.id === dId) || die(`no discrepancy ${dId}`);
  d.status = 'investigate';
  if (args.desc) d.investigation = [...(d.investigation || []), { date: now, note: args.desc }];
  finish(entry);
} else if (cmd === 'review') {
  if (!last) die('not inspected yet');
  const checklist = {};
  for (const k of CHECKLIST) {
    if (!['ok', 'minor', 'issue'].includes(args[k])) die(`--${k} ok|minor|issue required (architecture, position, materials, clipping are all reviewed)`);
    checklist[k] = args[k];
  }
  entry.review = { by: 'claude', run: last.run, date: now, geoHash: entry.currentGeoHash, lookHash: entry.currentLookHash ?? last.lookHash, checklist, notes: args.notes || '' };
  finish(entry);
} else if (cmd === 'approve') {
  const st = computeStatus(entry, { expected: expectedCameras(plan, entry.id) });
  if (!['reviewed', 'approved'].includes(st.status)) die(`cannot approve at ${st.status}: ${st.reasons.join('; ')}`);
  entry.approval = { by: 'claude', run: last.run, date: now, geoHash: entry.currentGeoHash, lookHash: entry.currentLookHash ?? last.lookHash, notes: args.notes || '' };
  finish(entry);
} else if (cmd === 'flag') {
  const f = entry.geo.flags[+dId];
  if (f == null) die(`flags: ${entry.geo.flags.map((x, i) => `[${i}] ${x}`).join(' | ') || 'none'}`);
  if (!args.note) die('--note required');
  entry.flagNotes[f] = { note: args.note, date: now };
  finish(entry);
} else if (cmd === 'ref') {
  if (!args.kind || !args.source) die('--kind and --source required');
  const file = paths.references(area);
  const all = readJson(file, {});
  const ref = { kind: args.kind, source: args.source, url: args.url || null, path: args.path || null, date: args.date || null, confidence: args.confidence || 'unverified', cameraPose: args.pose ? args.pose.split(',').map(Number) : null, added: now };
  (all[id] ||= []).push(ref);
  writeJson(file, all);
  refreshAll(area);
  finish(loadEntry(area, id));
} else if (cmd === 'resolve-reopen') {
  for (const r of entry.reopened) if (!r.resolved) { r.resolved = true; r.resolution = args.notes || ''; r.resolvedDate = now; }
  for (const d of entry.discrepancies) if (d.type === 'user' && d.status === 'open') { d.status = 'fixed'; d.closed = last?.run || now; d.fix = { description: args.notes || '', after: evidenceCopy(entry, d.id, 'after', last?.composites) }; }
  finish(entry);
} else die(USAGE);
