// Stage 1b: HABS / HALS measured drawings and data pages for UVA from the Library of
// Congress (public domain). Saves an index, each record's data-page PDF (written history and
// dimensions) and its measured-drawing sheets (reference JPEGs) into
// uva-source-data/<area>/documents/habs/<record>/.
//
// These are used for APPEARANCE (facade composition, storey heights, cornice, column
// orders), never to place or size a footprint: footprints come from GIS.
//
// Usage: node pipeline/fetch-habs.mjs [area]
import { mkdirSync, writeFileSync, existsSync, appendFileSync, readFileSync } from 'node:fs';
import { areaDir } from './areas.mjs';

const area = process.argv[2] || 'academical-village';
const dir = new URL('documents/habs/', areaDir(area));
mkdirSync(dir, { recursive: true });
const UA = { 'User-Agent': 'uvasim-data-pipeline/1.0 (research; non-commercial)' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url, as = 'json') {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(120_000) });
      if (res.status === 404) return null;
      if (res.status === 429) { await sleep(45_000 * attempt); throw new Error('429'); }
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
      return as === 'json' ? res.json() : new Uint8Array(await res.arrayBuffer());
    } catch (err) {
      if (attempt >= 8) { console.warn(`  skip ${url}: ${err.message}`); return null; }
      await sleep(2000 * attempt);
    }
  }
}

// Records in the Academical Village: the Rotunda, pavilions, hotels, ranges, Lawn, and the
// HALS landscape survey. Anything else (Carr's Hill, Brooks Hall...) is another area.
// (The HALS landscape survey is titled "Jefferson's Academical Village", without "University of Virginia".)
const IN_AREA = (t) => (/university of virginia/i.test(t) || /academical village/i.test(t)) && !/birdwood|carr's hill|monroe hill/i.test(t)
  && /pavilion|hotel|range|lawn|rotunda|academical|anatomical|serpentine|crackerbox|pavilions & hotels|historic core/i.test(t);

const ids = new Set();
for (let page = 1; page < 40; page++) {
  const j = await get(`https://www.loc.gov/pictures/search/?q=university%20of%20virginia%20charlottesville&co=hh&fo=json&c=100&sp=${page}`);
  if (!j?.results?.length) break;
  for (const r of j.results) {
    const m = /item\/(va\d+)/.exec(r.links?.item || '');
    if (m) ids.add(m[1]);
  }
  if (page >= (j.pages?.total || 1)) break;
}
// The previous index is kept and merged: a throttled or failed search must never wipe it.
const indexFile = new URL('habs_index.json', dir);
const prev = existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, 'utf8')) : [];
for (const r of prev) ids.add(r.id);
console.log(`${ids.size} HABS/HALS records mention UVA (${prev.length} from previous index)`);
if (!ids.size) { console.error('search failed and no previous index: nothing to do (loc.gov throttling? retry later)'); process.exit(1); }

const byId = new Map(prev.map((r) => [r.id, r]));
const index = [];
for (const id of [...ids].sort()) {
  if (byId.get(id)?.title) { const r = byId.get(id); index.push({ ...r, inArea: IN_AREA(r.title) }); continue; } // already described
  await sleep(1500); // loc.gov rate limit
  const j = await get(`https://www.loc.gov/pictures/collection/hh/item/${id}/?fo=json`);
  if (!j?.item) { console.warn(`  ${id}: item not fetched`); continue; }
  const it = j.item;
  const brief = it.medium_brief || '';
  const sheets = +(/Measured Drawing\(s\):\s*(\d+)/.exec(brief)?.[1] || 0);
  const photos = +(/Photo\(s\):\s*(\d+)/.exec(brief)?.[1] || 0);
  const pdf = (it.resource_links || []).find((u) => u.endsWith('.pdf')) || null;
  const m = /habshaer\/va\/(va\d+)\/(va\d+)\//.exec(it.service_medium || pdf || '');
  const base = m ? `https://tile.loc.gov/storage-services/service/pnp/habshaer/va/${m[1]}/${m[2]}` : null;
  const rec = { id, title: it.title, survey: (it.call_number || '').trim(), brief, sheets, photos, pdf,
    notes: (it.notes || []).map((n) => n.note).filter(Boolean), dates: it.date || null, inArea: IN_AREA(it.title || ''),
    sheetUrls: base ? Array.from({ length: sheets }, (_, i) => `${base}/sheet/${String(i + 1).padStart(5, '0')}r.jpg`) : [] };
  index.push(rec);
  console.log(`  ${id} ${rec.inArea ? '*' : ' '} ${brief.padEnd(40)} ${it.title.slice(0, 70)}`);
}
if (index.length >= prev.length) writeFileSync(indexFile, JSON.stringify(index, null, 1));
else console.warn(`index not written: ${index.length} records < previous ${prev.length}`);

let files = 0, bytes = 0;
for (const rec of index.filter((r) => r.inArea)) {
  const d = new URL(`${rec.id}/`, dir);
  mkdirSync(d, { recursive: true });
  const jobs = [];
  if (rec.pdf) jobs.push([rec.pdf, `${rec.id}_data.pdf`]);
  rec.sheetUrls.forEach((u, i) => jobs.push([u, `sheet_${String(i + 1).padStart(2, '0')}.jpg`]));
  for (const [url, name] of jobs) {
    const f = new URL(name, d);
    if (existsSync(f)) continue;
    const buf = await get(url, 'bytes');
    if (!buf) continue;
    writeFileSync(f, buf);
    files++; bytes += buf.length;
    await sleep(300);
  }
}
console.log(`downloaded ${files} files, ${(bytes / 1e6).toFixed(1)} MB`);
const regFile = new URL('../../metadata/source_register.csv', dir);
if (!readFileSync(regFile, 'utf8').includes('"documents/habs/"')) appendFileSync(regFile,
  `"documents/habs/","Library of Congress HABS/HALS (HABS VA-193 University of Virginia, HALS VA-63): data-page PDFs + measured drawing sheets","https://www.loc.gov/pictures/collection/hh/","${new Date().toISOString().slice(0, 10)}","n/a (drawings)","${index.filter((r) => r.inArea).length} records in area","measured drawings; appearance only","public domain (US government)","facades, storey heights, details","${index.length}"\n`);
