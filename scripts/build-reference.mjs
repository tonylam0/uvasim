// Reference atlas: cuts the campus into square tiles and, for each, saves
//   - the Virginia VBMP aerial photo (VGIN, most recent spring flight, ~0.1 m/px)
//   - UVA's own basemap drawn from public/data/uva-world.json (walks, steps, walls, beds,
//     parking stalls, roofs) with our building footprints over it in red
//   - notes: everything mapped inside the tile (named buildings, stair flights with step
//     counts and widths, walls, beds, trees...), as JSON and in the atlas page
// and writes reference/index.html: a stitched, zoomable atlas with an aerial/map slider,
// for checking the sizes and positions of things against the game.
//
// Usage: npm run reference            (all tiles)
//        npm run reference -- 0,-40   (only the tile containing local point x=0, z=-40)
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { unproject } from '../src/geo.js';

const TILE = 200;          // metres
const PX = 1600;           // aerial pixels per tile (0.125 m/px)
const OUT = new URL('../reference/', import.meta.url);
const AERIAL = 'https://vginmaps.vdem.virginia.gov/arcgis/rest/services/VBMP_Imagery/MostRecentImagery_WGS/MapServer/export';

const world = JSON.parse(readFileSync(new URL('../public/data/uva-world.json', import.meta.url)));
const G = world.ground || {};
const [s, w, n, e] = world.bbox;
const R = 6378137;
const mx = (lon) => (lon * Math.PI / 180) * R;
const my = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * R;
const local = (lat, lon) => ({ x: (lon - -78.5034) * 111320 * Math.cos((38.0356 * Math.PI) / 180), z: -(lat - 38.0356) * 110540 });
const nw = local(n, w), se = local(s, e);
const C0 = Math.floor(nw.x / TILE), C1 = Math.floor(se.x / TILE), R0 = Math.floor(nw.z / TILE), R1 = Math.floor(se.z / TILE);

let only = null;
if (process.argv[2]) { const [x, z] = process.argv[2].split(',').map(Number); only = [Math.floor(x / TILE), Math.floor(z / TILE)]; }

mkdirSync(new URL('tiles/', OUT), { recursive: true });

// ---------------- helpers ----------------
const bboxOf = (r) => { let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity; for (let i = 0; i < r.length; i += 2) { a = Math.min(a, r[i]); b = Math.max(b, r[i]); c = Math.min(c, r[i + 1]); d = Math.max(d, r[i + 1]); } return [a, b, c, d]; };
const centroid = (r) => { let x = 0, z = 0; for (let i = 0; i < r.length; i += 2) { x += r[i]; z += r[i + 1]; } return [x / (r.length / 2), z / (r.length / 2)]; };
const areaOf = (r) => { let a = 0; for (let i = 0, m = r.length; i < m; i += 2) { const j = (i + 2) % m; a += r[i] * r[j + 1] - r[j] * r[i + 1]; } return Math.abs(a / 2); };

function svgTile(x0, z0) {
  const S = PX / TILE / 2; // svg at 800 px
  const W = TILE * S;
  const hit = (r) => { const [a, b, c, d] = bboxOf(r); return b >= x0 && a <= x0 + TILE && d >= z0 && c <= z0 + TILE; };
  const P = (r) => { let d = ''; for (let i = 0; i < r.length; i += 2) d += (i ? 'L' : 'M') + ((r[i] - x0) * S).toFixed(1) + ' ' + ((r[i + 1] - z0) * S).toFixed(1); return d + 'Z'; };
  let o = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${W}" width="${W}" height="${W}"><rect width="${W}" height="${W}" fill="#a3c98a"/>`;
  const fill = (key, col, extra = '') => { for (const f of G[key] || []) if (f.some(hit)) o += `<path fill-rule="evenodd" d="${f.map(P).join('')}" fill="${col}" ${extra}/>`; };
  const segs = (key, col, wd) => { const q = G[key] || []; let d = ''; for (let i = 0; i < q.length; i += 4) { if (q[i] < x0 - 1 || q[i] > x0 + TILE + 1 || q[i + 1] < z0 - 1 || q[i + 1] > z0 + TILE + 1) continue; d += `M${((q[i] - x0) * S).toFixed(1)} ${((q[i + 1] - z0) * S).toFixed(1)}L${((q[i + 2] - x0) * S).toFixed(1)} ${((q[i + 3] - z0) * S).toFixed(1)}`; } if (d) o += `<path d="${d}" stroke="${col}" stroke-width="${wd}" fill="none"/>`; };
  fill('turf', '#9bd06b'); fill('groundcover', '#6f9f55'); fill('beds', '#a6905f'); fill('athletic', '#b8d88a'); fill('water', '#7fb3e0');
  fill('roads', '#7a7a7a'); fill('parking', '#808080'); fill('drive', '#787878'); fill('noParking', '#9a9a9a');
  fill('walk', '#efefed');
  segs('stalls', '#fff', 0.8); segs('markings', '#fff', 0.8); segs('centerlines', '#f0d040', 0.8); segs('sportLines', '#fff', 0.6);
  segs('steps', '#777', 0.8);
  fill('structures', '#dcdcdc', 'stroke="#aaa" stroke-width="0.5"');
  fill('roofs', '#8e96ac', 'stroke="#59607a" stroke-width="0.6"');
  fill('walls', '#a08d85', 'stroke="#7a6a64" stroke-width="0.5"');
  for (const b of world.buildings) if (hit(b.p)) o += `<path d="${P(b.p)}" fill="none" stroke="#d00" stroke-width="1.2"/>`;
  const bu = G.bushes || [];
  for (let i = 0; i < bu.length; i += 2) if (bu[i] >= x0 && bu[i] < x0 + TILE && bu[i + 1] >= z0 && bu[i + 1] < z0 + TILE) o += `<circle cx="${((bu[i] - x0) * S).toFixed(1)}" cy="${((bu[i + 1] - z0) * S).toFixed(1)}" r="${(0.8 * S).toFixed(1)}" fill="#4f7d3a"/>`;
  const tr = world.uvaTrees || [];
  for (let i = 0; i < tr.length; i += 4) if (tr[i] >= x0 && tr[i] < x0 + TILE && tr[i + 1] >= z0 && tr[i + 1] < z0 + TILE) o += `<circle cx="${((tr[i] - x0) * S).toFixed(1)}" cy="${((tr[i + 1] - z0) * S).toFixed(1)}" r="${(tr[i + 2] * S).toFixed(1)}" fill="#2f6b2a" fill-opacity="0.35" stroke="#2f6b2a" stroke-width="0.6"/>`;
  // scale bar: 20 m
  o += `<rect x="10" y="${W - 22}" width="${20 * S}" height="6" fill="#000"/><text x="12" y="${W - 28}" font-size="12" font-family="sans-serif">20 m</text>`;
  return o + '</svg>';
}

function notesFor(x0, z0) {
  const inT = (x, z) => x >= x0 && x < x0 + TILE && z >= z0 && z < z0 + TILE;
  const named = [];
  for (const b of world.buildings) { const [x, z] = centroid(b.p); if (inT(x, z) && b.n) named.push(`${b.n} (${Math.round(areaOf(b.p))} m², ${b.h} m${b.hs ? ' ' + b.hs : ''})`); }
  const flights = (G.flights || []).filter((f) => inT(f.x, f.z));
  const count = (key) => (G[key] || []).filter((f) => { const [x, z] = centroid(f[0]); return inT(x, z); });
  const area = (list) => Math.round(list.reduce((a, f) => a + areaOf(f[0]), 0));
  const segN = (key) => { const q = G[key] || []; let k = 0; for (let i = 0; i < q.length; i += 4) if (inT(q[i], q[i + 1])) k++; return k; };
  let trees = 0; const tr = world.uvaTrees || []; for (let i = 0; i < tr.length; i += 4) if (inT(tr[i], tr[i + 1])) trees++;
  let bushes = 0; const bu = G.bushes || []; for (let i = 0; i < bu.length; i += 2) if (inT(bu[i], bu[i + 1])) bushes++;
  const walls = count('walls');
  return {
    buildings: [...new Set(named)].sort(),
    unnamedBuildings: world.buildings.filter((b) => { const [x, z] = centroid(b.p); return inT(x, z) && !b.n; }).length,
    stairFlights: flights.map((f) => ({ at: [Math.round(f.x), Math.round(f.z)], steps: f.n, width_m: f.w, tread_m: f.tr })),
    steps: flights.reduce((a, f) => a + f.n, 0),
    walls: walls.length,
    wallLength_m: Math.round(walls.reduce((a, f) => { const r = f[0]; let p = 0; for (let i = 0, m = r.length; i < m; i += 2) { const j = (i + 2) % m; p += Math.hypot(r[j] - r[i], r[j + 1] - r[i + 1]); } return a + p / 2; }, 0)),
    walk_m2: area(count('walk')), plantingBeds_m2: area(count('beds')), turf_m2: area(count('turf')),
    asphalt_m2: area([...count('roads'), ...count('parking'), ...count('drive')]),
    parkingStallLines: segN('stalls'), roadMarkings: segN('markings') + segN('centerlines'),
    structures: count('structures').length, water: count('water').length,
    trees, bushes,
  };
}

// ---------------- tiles ----------------
const index = [];
for (let r = R0; r <= R1; r++) for (let c = C0; c <= C1; c++) {
  if (only && (only[0] !== c || only[1] !== r)) continue;
  const x0 = c * TILE, z0 = r * TILE, id = `${c}_${r}`;
  const a = unproject(x0, z0), b = unproject(x0 + TILE, z0 + TILE);
  const aerialFile = new URL(`tiles/${id}-aerial.jpg`, OUT);
  if (!existsSync(aerialFile)) {
    const url = `${AERIAL}?bbox=${mx(a.lon)},${my(b.lat)},${mx(b.lon)},${my(a.lat)}&bboxSR=3857&imageSR=3857&size=${PX},${PX}&format=jpg&f=image`;
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(90_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        writeFileSync(aerialFile, Buffer.from(await res.arrayBuffer()));
        break;
      } catch (err) {
        if (attempt >= 4) { console.warn(`aerial ${id}: ${err.message}`); break; }
        await new Promise((res) => setTimeout(res, 2000 * attempt));
      }
    }
  }
  writeFileSync(new URL(`tiles/${id}-map.svg`, OUT), svgTile(x0, z0));
  const notes = notesFor(x0, z0);
  writeFileSync(new URL(`tiles/${id}-notes.json`, OUT), JSON.stringify(notes, null, 1));
  index.push({ id, c, r, x0, z0, notes });
  process.stdout.write(`\r${index.length} tiles`);
}
process.stdout.write('\n');
if (only) process.exit(0);

// ---------------- atlas page ----------------
const cols = C1 - C0 + 1;
const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>UVA reference atlas</title>
<style>
 body{margin:0;font:13px/1.4 system-ui,sans-serif;background:#222;color:#eee;display:flex;height:100vh}
 #map{flex:1;overflow:auto;position:relative;cursor:grab}
 #grid{display:grid;grid-template-columns:repeat(${cols},var(--t));gap:0;transform-origin:0 0}
 .t{position:relative;width:var(--t);height:var(--t);outline:1px solid rgba(255,255,255,.15)}
 .t img{position:absolute;inset:0;width:100%;height:100%}
 .t .m{opacity:var(--o)}
 .t span{position:absolute;left:4px;top:2px;font-size:11px;color:#fff;text-shadow:0 0 3px #000}
 #side{width:380px;overflow:auto;padding:12px;background:#1a1a1a;border-left:1px solid #333}
 h2{font-size:15px;margin:4px 0 8px} ul{padding-left:18px;margin:4px 0} code{color:#9cf}
 label{display:block;margin:6px 0}
</style></head><body>
<div id="map"><div id="grid"></div></div>
<div id="side">
 <h2>UVA reference atlas</h2>
 <p>${TILE} m tiles. Aerial: Virginia VBMP (VGIN). Map: UVA GES basemap; red = building footprints in the game; dark circles = UVA tree inventory.</p>
 <label>UVA map over aerial <input id="o" type="range" min="0" max="1" step="0.05" value="0.5"></label>
 <label>Tile size <input id="z" type="range" min="80" max="1600" step="20" value="240"></label>
 <div id="info">Click a tile for its notes.</div>
</div>
<script>
const T=${JSON.stringify(index.map(({ id, c, r, x0, z0, notes }) => ({ id, c, r, x0, z0, notes })))};
const g=document.getElementById('grid'),root=document.documentElement;
const C0=${C0},R0=${R0};
for(const t of T){const d=document.createElement('div');d.className='t';d.style.gridColumn=(t.c-C0+1);d.style.gridRow=(t.r-R0+1);
 d.innerHTML='<img loading="lazy" src="tiles/'+t.id+'-aerial.jpg"><img class="m" loading="lazy" src="tiles/'+t.id+'-map.svg"><span>'+t.id+'</span>';
 d.onclick=()=>show(t);g.appendChild(d);}
const set=()=>{root.style.setProperty('--o',o.value);root.style.setProperty('--t',z.value+'px');};
o.oninput=z.oninput=set;set();
function show(t){const n=t.notes;info.innerHTML='<h2>Tile '+t.id+'</h2><p>x '+t.x0+'..'+(t.x0+${TILE})+', z '+t.z0+'..'+(t.z0+${TILE})+' (game metres, x east, z south)</p>'+
 '<p><a href="tiles/'+t.id+'-aerial.jpg" target=_blank>aerial</a> · <a href="tiles/'+t.id+'-map.svg" target=_blank>map</a></p>'+
 '<b>Buildings</b><ul>'+n.buildings.map(b=>'<li>'+b+'</li>').join('')+'</ul>'+(n.unnamedBuildings?'<p>+ '+n.unnamedBuildings+' unnamed</p>':'')+
 '<b>Stairs</b>: '+n.stairFlights.length+' flights, '+n.steps+' steps<ul>'+n.stairFlights.map(f=>'<li>'+f.steps+' steps × '+f.width_m+' m wide (tread '+f.tread_m+' m) at <code>'+f.at+'</code></li>').join('')+'</ul>'+
 '<p><b>Walls</b>: '+n.walls+' ('+n.wallLength_m+' m)<br><b>Walks</b>: '+n.walk_m2+' m²<br><b>Planting beds</b>: '+n.plantingBeds_m2+' m²<br><b>Lawn</b>: '+n.turf_m2+' m²<br><b>Asphalt</b>: '+n.asphalt_m2+' m², '+n.parkingStallLines+' stall lines, '+n.roadMarkings+' road markings<br><b>Structures</b>: '+n.structures+', <b>water</b>: '+n.water+'<br><b>Trees</b>: '+n.trees+', <b>bushes</b>: '+n.bushes+'</p>';}
// drag to pan
let dn=null;map.onmousedown=e=>{dn=[e.clientX,e.clientY,map.scrollLeft,map.scrollTop];map.style.cursor='grabbing'};
onmouseup=()=>{dn=null;map.style.cursor='grab'};onmousemove=e=>{if(dn){map.scrollLeft=dn[2]-(e.clientX-dn[0]);map.scrollTop=dn[3]-(e.clientY-dn[1]);}};
</script></body></html>`;
writeFileSync(new URL('index.html', OUT), html);
console.log(`Atlas: reference/index.html (${index.length} tiles, ${cols} x ${R1 - R0 + 1})`);
