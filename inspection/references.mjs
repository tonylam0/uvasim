import { existsSync, readdirSync } from 'node:fs';
import { paths, readJson } from './lib.mjs';

const baseName = (name) => name.split('/')[0].trim().replace(/^The /, '');

export function buildingReferences(area, rec) {
  const refs = [];
  refs.push({ kind: 'aerial', source: 'Virginia VBMP orthophoto (VGIN MostRecentImagery), 0.125 m/px', path: 'reference/tiles/', url: 'https://vginmaps.vdem.virginia.gov/arcgis/rest/services/VBMP_Imagery/MostRecentImagery_WGS/MapServer', date: 'most recent spring flight', cameraPose: 'nadir, ground-orthorectified', confidence: 'authoritative', auto: true });
  refs.push({ kind: 'dsm', source: '2015 lidar DSM (data/lidar-dsm.bin.gz), 1 m first return', path: 'data/lidar-dsm.bin.gz', date: '2015', cameraPose: null, confidence: 'authoritative', auto: true });
  refs.push({ kind: 'gis', source: `UVA FM University Facilities footprint (${rec.footprint.source})`, path: `public/data/areas/${area}.json`, date: null, cameraPose: null, confidence: 'authoritative', auto: true });
  if (rec.roof?.documented) refs.push({ kind: 'habs-text', source: rec.roof.documented, date: null, cameraPose: null, confidence: 'documented', auto: true });
  const habsDir = `${paths.sourceDir(area)}/documents/habs`;
  const index = readJson(`${habsDir}/habs_index.json`, []);
  const name = baseName(rec.name || '');
  if (name) for (const e of index) {
    if (!new RegExp(`, (The )?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')},`, 'i').test(e.title)) continue;
    const dir = `${habsDir}/${e.id}`;
    const sheets = existsSync(dir) ? readdirSync(dir).filter((f) => /^sheet_\d+\.jpg$/.test(f)).sort() : [];
    for (const s of sheets) refs.push({ kind: 'habs-sheet', source: `${e.survey || 'HABS'} (LoC ${e.id}) ${s.replace('.jpg', '').replace('_', ' ')}`, path: `uva-source-data/${area}/documents/habs/${e.id}/${s}`, url: `https://www.loc.gov/item/${e.id}/`, date: null, cameraPose: null, confidence: 'documented', auto: true });
    if (existsSync(`${dir}/${e.id}_data.pdf`)) refs.push({ kind: 'habs-data', source: `${e.survey || 'HABS'} (LoC ${e.id}) data pages`, path: `uva-source-data/${area}/documents/habs/${e.id}/${e.id}_data.pdf`, url: e.pdf, date: null, cameraPose: null, confidence: 'documented', auto: true });
  }
  if (/^Rotunda$/.test(rec.name) && existsSync(`${paths.sourceDir(area)}/documents/rotunda-hsr/UVARotundaHSRUpdate2022.pdf`))
    refs.push({ kind: 'hsr', source: 'UVA Rotunda Historic Structure Report Update 2022', path: `uva-source-data/${area}/documents/rotunda-hsr/UVARotundaHSRUpdate2022.pdf`, date: '2022', cameraPose: null, confidence: 'documented', auto: true });
  const curated = readJson(paths.references(area), {})[rec.id] || [];
  for (const r of curated) refs.push({ confidence: 'unverified', ...r, auto: false });
  return refs;
}

export const documentedBeyondGeo = (refs) => refs.filter((r) => !['aerial', 'dsm', 'gis'].includes(r.kind) && r.confidence !== 'unverified').length;
