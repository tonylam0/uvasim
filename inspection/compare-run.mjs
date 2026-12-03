import { readJson, paths, parseArgs } from './lib.mjs';
import { compareRun } from './compare/index.mjs';
import { applyRun, writeReport } from './ledger.mjs';

const args = parseArgs(process.argv.slice(2));
const area = args._[0] || 'academical-village';
const run = args._[1] || readJson(paths.runs(area), []).at(-1)?.run;
if (!run) { console.error('no run given and none recorded'); process.exit(1); }
const results = compareRun(area, run);
if (args.ledger) {
  applyRun(area, run, results, readJson(`${paths.captures(run)}/_hashes.json`).hashes, { commit: readJson(`${paths.captures(run)}/_hashes.json`).commit, options: { recompare: true } });
  writeReport(area);
}
