# UVA data pipeline

Geography is decided by data, never by the game code or by an AI guess. The browser game
only renders what this pipeline outputs.

```
npm run pipeline:fetch      # stage 1: raw sources -> uva-source-data/<area>/ (never edited)
npm run pipeline:habs       # stage 1b: HABS measured drawings + data pages (appearance only)
npm run pipeline:inventory  # stage 2: master inventory + validation report
```

One area at a time (`pipeline/areas.mjs`). Current: **academical-village**, bounded by
UVA FM's "UNESCO Boundary" polygon.

## Two systems

| System A: geometric truth (pipeline) | System B: appearance (game) |
|---|---|
| footprint rings incl. holes (UVA FM University Facilities) | archetype: pavilion, hotel, range, classical brick, Georgian revival, modern |
| one datum shift, measured against lidar, applied to the whole source | palette (`src/style/palette.js`), cel-soft light + grade (`src/style/stylize.js`) |
| base = ground under the footprint; eave/ridge from the 2015 lidar DSM | porticos, cornices, windows: inside the footprint (0.2 m detail tolerance) |
| roof shape from lidar rise / OSM tag; roof material from UVA basemap roof layers | |

The factory (`src/procedural/factory.js`) cannot move or resize a building. It checks its
own output: any vertex below the eave outside the source footprint is reported.

## Sources (see `uva-source-data/<area>/metadata/source_register.csv`)

| source | role |
|---|---|
| UVA FM GIS, University Facilities (fm-atlas) | **footprints, authority** (identical to the UVA GES basemap's Building Footprints) |
| UVA FM GIS, UNESCO Boundary, trees, paths, stairs, entrances, 2 ft contours | area edge, landscape |
| 2015 lidar DSM (`data/lidar-dsm.bin.gz`) | heights, and the datum registration |
| VGIN Virginia Building Footprints | independent footprint check, BLDGHEIGHT / NUMSTORIES |
| OpenStreetMap | independent check, names, roof tags |
| UVA GES basemap Structures | open structures (pergolas) as `structures` in the area file, top from the densest lidar height bin |
| Library of Congress HABS VA-193 / HALS VA-63 | facades, storey heights, details (never placement) |
| Office of the Architect plans & documents | **not fetched**: the site blocks automated access (Cloudflare). Download in a browser into `uva-source-data/<area>/documents/site_plans/`. |

## Rules

- No invented position, footprint, rotation, or height. Missing height = `UNVERIFIED`,
  footprint shown in GIS debug only, not built.
- Disagreements between sources are flagged in `reports/<area>-validation.md`, not fixed.
- Buildings found in VGIN/OSM but not in UVA's inventory are listed, not added.
- In game: `G` toggles GIS debug (source prisms over meshes, cross-check outlines,
  nearest building's record). `?gis` starts with it on, `?area=` (empty) turns the area off.
