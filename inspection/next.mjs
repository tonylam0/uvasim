import { parseArgs } from './lib.mjs';
import { refreshAll, priority } from './ledger.mjs';

const args = parseArgs(process.argv.slice(2));
const area = args._[0] || 'academical-village';
const n = +(args.n || 15);
const entries = refreshAll(area).map((e) => ({ e, p: priority(e) })).sort((a, b) => b.p - a.p);
console.log(`work queue for ${area} (top ${n} of ${entries.length})`);
for (const { e, p } of entries.slice(0, n)) {
  const last = e.inspections.at(-1);
  const m = last?.metrics || {};
  const open = e.discrepancies.filter((d) => d.status === 'open' || d.status === 'investigate');
  console.log(`${String(p).padStart(6)}  ${e.id.padEnd(16)} ${String(e.name).slice(0, 30).padEnd(30)} ${e.status.padEnd(12)} F1 ${m.ortho?.f1 ?? '—'}  hP90 ${m.height?.p90Abs ?? '—'}${m.height?.roofShapeSuspect ? '*' : ''}  open ${open.length}  ${(e.statusReasons || [])[0] || ''}`);
}
