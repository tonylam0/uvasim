# UVA Simulator

A browser game for walking around UVA Central Grounds. Buildings, roads, walks and green spaces are generated from OpenStreetMap, on real USGS 3DEP lidar terrain. The sun follows its real position over Charlottesville.

## Run

```bash
npm install
npm run fetch-osm      # bakes OSM -> public/data/uva-world.json (rerun to refresh)
npm run fetch-terrain  # bakes USGS 3DEP elevation -> public/data/uva-terrain.bin
npm run fetch-heights  # Overture building heights -> data/overture-heights.json (needs `brew install duckdb`)
npm run dev         # http://localhost:5173
```

URL flags: `?debug` shows the perf HUD. `?t=18.5` forces the time of day for testing lighting. `?wx=clear|cloudy|rain|storm|snow|fog` forces the weather. `?god` starts in god's-eye view.

## Controls
| Key | Action |
|---|---|
| WASD / arrows | Move |
| Shift | Sprint |
| Space | Jump (has coyote time and an input buffer) |
| Mouse / wheel | Look / zoom |
| V | First person |
| Q | Swap shoulder |
| Y | Minimap north-up |
| ` | FPS / draw-call HUD |
| H | Controls panel |

## Architecture
| File | Role |
|---|---|
| `scripts/fetch-osm.mjs` | Overpass query, projected to local metres and baked into compact JSON. All projection work happens at build time, not at runtime. |
| `scripts/fetch-heights.mjs` | Queries Overture Maps buildings with DuckDB, matches them to OSM by way id, and caches the heights. `fetch-osm` reapplies the cache on every bake. |
| `scripts/fetch-terrain.mjs` | Pulls a 3 m USGS 3DEP elevation grid and quantises it to a Uint16 heightmap (2 cm steps). |
| `src/terrain.js` | Heightfield, chunked terrain mesh, and `heightAt()`, which interpolates over the same triangles the GPU draws so feet and buildings sit exactly on the surface. |
| `src/groundmap.js` | Paints lawns, roads, brick walks and footprint halos into one canvas. It is both the terrain texture and the minimap. |
| `src/geo.js` | Lat/lon to local metres, with the origin at the Rotunda (+x east, -z north). |
| `src/world.js` | Extrudes buildings, seated on the lowest ground under each footprint. Merges them into 256 m chunks and uses instanced trees. |
| `src/collision.js` | Circle-vs-footprint collision on a grid. Also handles the camera spring arm and roof floors. |
| `src/player.js` | Avatar and controller: exponential acceleration, coyote time, jump buffer, air control. |
| `src/sky.js` | Gradient sky shader, real solar position, light and fog colour by time of day. |
| `src/minimap.js` | Draws one rotated window of the ground map canvas each frame. |
| `src/main.js` | Renderer, camera rig, HUD, adaptive resolution, main loop. |

## Performance choices
- **Draw calls:** static geometry is merged per material into spatial chunks, so draw calls stay in the tens and chunks still frustum-cull. Trees use per-chunk `InstancedMesh`.
- **Materials:** one shared vertex-coloured `MeshLambertMaterial` covers every building. Lambert is cheaper than Standard and suits the flat stylised look.
- **Shadows:** a single directional shadow box of ±55 m follows the player, snapped to shadow-map texels to stop shimmering.
- **Resolution:** DPR is capped at 2 and adapts at runtime, dropping when the frame time goes over budget.
- **Loading:** `compileAsync` runs behind the loading screen so there is no first-frame shader hitch.
- **GC:** the main loop allocates nothing.
- **Ground layers:** roads, walks and lawns are painted into the terrain texture instead of drawn as meshes. That means no z-fighting on hills and zero extra draw calls.
- **Tone mapping:** `NeutralToneMapping` keeps the palette saturated. ACES washes it out.

## Roadmap
1. ✅ OSM campus, walking, camera, minimap, real sun
2. ✅ Terrain from USGS 3DEP LiDAR
2b. ✅ Building heights. Priority order: OSM `height` tag, then OSM `building:levels`, then Overture (Microsoft ML Buildings), then the default guess.
2c. More accurate heights from the USGS lidar point cloud (roof height minus ground). ML heights under-estimate tall buildings.
3. ✅ Live layer (`src/live/`):
   - Weather from Open-Meteo, polled every 10 min. It drives the clouds (fbm in the sky shader, drifting with the real wind), dims the sun and shadows, and controls fog. Rain and snow come from one GPU-animated line buffer. Thunderstorms add lightning.
   - Satellites from CelesTrak's visual group (TLEs cached 6 h), propagated by SGP4 once a second and interpolated each frame. One is drawn only when it is above the horizon and sunlit while the local sky is dark, which is when you could see it.
   - Aircraft from adsb.lol within 30 nm, polled every 5 s and dead-reckoned between fixes. Each is drawn along its true direction, pulled in to 1.2 km and scaled down by the same factor, so its position in the sky stays exact. Red beacons blink.
   - **G** turns on god's-eye view: every satellite and plane above the horizon, with labels.
   - adsb.lol sends no CORS headers, so `vite.config.js` proxies `/api/adsb`. A static deploy needs its own proxy plus `VITE_ADSB_URL`.
3b. A god's-eye zoom-out (orbit camera) and sensor shaders (NVG, FLIR)
4. Hand-modelled or scanned landmarks (Rotunda, pavilions, Old Cabell), stylised in Blender, loaded as Meshopt glTF
5. Multiplayer (WebSocket / Colyseus), campus chat, bikes

Map data © OpenStreetMap contributors (ODbL). Elevation: USGS 3D Elevation Program (public domain). Weather: Open-Meteo (CC BY 4.0). Orbital elements: CelesTrak. Aircraft: adsb.lol (ODbL).
