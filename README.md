# UVA Simulator

A browser game for walking around UVA Central Grounds. Buildings, roads, walks and green spaces are generated from OpenStreetMap. The sun follows its real position over Charlottesville.

## Run

```bash
npm install
npm run fetch-osm   # bakes OSM -> public/data/uva-world.json (rerun to refresh)
npm run dev         # http://localhost:5173
```

URL flags: `?debug` shows the perf HUD. `?t=18.5` forces the time of day for testing lighting.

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
| `src/geo.js` | Lat/lon to local metres, with the origin at the Rotunda (+x east, -z north). |
| `src/world.js` | Extrudes buildings and draws road/path ribbons and areas. Merges everything into 256 m chunks per material and uses instanced trees. |
| `src/collision.js` | Circle-vs-footprint collision on a grid. Also handles the camera spring arm and roof floors. |
| `src/player.js` | Avatar and controller: exponential acceleration, coyote time, jump buffer, air control. |
| `src/sky.js` | Gradient sky shader, real solar position, light and fog colour by time of day. |
| `src/minimap.js` | The map is pre-rendered once offscreen; each frame blits one rotated window. |
| `src/main.js` | Renderer, camera rig, HUD, adaptive resolution, main loop. |

## Performance choices
- **Draw calls:** static geometry is merged per material into spatial chunks, so draw calls stay in the tens and chunks still frustum-cull. Trees use per-chunk `InstancedMesh`.
- **Materials:** one shared vertex-coloured `MeshLambertMaterial` covers every building. Lambert is cheaper than Standard and suits the flat stylised look.
- **Shadows:** a single directional shadow box of ±55 m follows the player, snapped to shadow-map texels to stop shimmering.
- **Resolution:** DPR is capped at 2 and adapts at runtime, dropping when the frame time goes over budget.
- **Loading:** `compileAsync` runs behind the loading screen so there is no first-frame shader hitch.
- **GC:** the main loop allocates nothing.
- **Tone mapping:** `NeutralToneMapping` keeps the palette saturated. ACES washes it out.

## Roadmap
1. ✅ OSM campus, walking, camera, minimap, real sun
2. Terrain from USGS 3DEP LiDAR (grounds are hilly)
3. Live layer: Open-Meteo weather, satellites (CelesTrak + satellite.js), aircraft (adsb.lol), a "god's eye" zoom-out mode
4. Hand-modelled or scanned landmarks (Rotunda, pavilions, Old Cabell), stylised in Blender, loaded as Meshopt glTF
5. Multiplayer (WebSocket / Colyseus), campus chat, bikes

Map data © OpenStreetMap contributors (ODbL).
