// Pulls building heights for the campus from Overture Maps (buildings theme) via
// DuckDB, caches them in data/overture-heights.json keyed by OSM id, and applies
// them to public/data/uva-world.json.
// Usage: npm run fetch-heights   (needs the DuckDB CLI: brew install duckdb)
//
// Note: for UVA, Overture heights come from Microsoft ML Buildings (estimated
// from imagery). Good for small buildings, tends to UNDER-estimate tall ones,
// so OSM height tags and building:levels still take priority.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyHeights, HEIGHTS_FILE } from './heights.mjs';

const BBOX = [38.0265, -78.5165, 38.0425, -78.4925]; // s, w, n, e (matches fetch-osm)

function latestRelease() {
  const xml = execFileSync('curl', ['-s', '-m', '30',
    'https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/?list-type=2&prefix=release/&delimiter=/']).toString();
  const releases = [...xml.matchAll(/<Prefix>release\/([^/<]+)\/<\/Prefix>/g)].map((m) => m[1]).sort();
  if (!releases.length) throw new Error('could not list Overture releases');
  return releases.at(-1);
}

const release = process.env.OVERTURE_RELEASE || latestRelease();
console.log(`Overture release ${release}: querying buildings (streams only the row groups in the bbox) ...`);

const tmp = mkdtempSync(join(tmpdir(), 'uvasim-'));
const outCsv = join(tmp, 'heights.csv');
const sql = `
INSTALL httpfs; LOAD httpfs;
SET s3_region='us-west-2';
COPY (
  SELECT s.record_id AS rid, height, num_floors
  FROM (
    SELECT unnest(sources) AS s, height, num_floors
    FROM read_parquet('s3://overturemaps-us-west-2/release/${release}/theme=buildings/type=building/*', hive_partitioning=1)
    WHERE bbox.xmin > ${BBOX[1]} AND bbox.xmax < ${BBOX[3]} AND bbox.ymin > ${BBOX[0]} AND bbox.ymax < ${BBOX[2]}
      AND (height IS NOT NULL OR num_floors IS NOT NULL)
  )
  WHERE s.dataset = 'OpenStreetMap'
) TO '${outCsv}' (FORMAT csv, HEADER true);
`;

let csv;
try {
  execFileSync('duckdb', ['-no-agent', '-c', sql], { stdio: ['ignore', 'ignore', 'inherit'] });
  csv = readFileSync(outCsv, 'utf8');
  rmSync(tmp, { recursive: true, force: true });
} catch (err) {
  if (err.code === 'ENOENT') throw new Error('DuckDB CLI not found. Install it: brew install duckdb');
  throw err;
}

const heights = {};
for (const line of csv.trim().split('\n').slice(1)) {
  const [rid, h, floors] = line.split(',');
  const id = rid.split('@')[0]; // "w339366929@6" -> "w339366929"
  let height = parseFloat(h);
  if (isNaN(height) && floors) height = parseFloat(floors) * 3.6 + 1;
  if (height > 0) heights[id] = Math.round(height * 10) / 10;
}
mkdirSync(new URL('../data/', import.meta.url), { recursive: true });
writeFileSync(HEIGHTS_FILE, JSON.stringify({ release, source: 'Overture Maps buildings (Microsoft ML Buildings heights)', heights }));
console.log(`Cached ${Object.keys(heights).length} heights -> data/overture-heights.json`);

const worldFile = new URL('../public/data/uva-world.json', import.meta.url);
const world = JSON.parse(readFileSync(worldFile, 'utf8'));
if (!world.buildings[0] || !('hs' in world.buildings[0])) {
  console.log('uva-world.json predates height sources; run `npm run fetch-osm` (it applies the cache automatically).');
} else {
  const n = applyHeights(world);
  writeFileSync(worldFile, JSON.stringify(world));
  const by = {};
  for (const b of world.buildings) by[b.hs] = (by[b.hs] || 0) + 1;
  console.log(`Applied ${n} heights. Height sources now: ${JSON.stringify(by)}`);
}
