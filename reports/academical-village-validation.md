# Geographic validation: Academical Village (Rotunda, Lawn, Ranges, Pavilion gardens)

Generated 2026-12-03T17:24:15.075Z. Area = UVA FM "UNESCO Boundary" polygon. Footprint authority = UVA FM University Facilities.

## Datum registration

UVA FM / GES footprints are NAD83-based; reprojected without a datum transform they sit off the 2015 lidar. Measured by lidar edge contrast and applied as ONE global shift (no per-building moves): UVA FM x 0.4 m, z 0.7 m (contrast 1.65 -> 1.87, 13586 edge samples); VGIN x 0.25 m, z 0.75 m.

## Residual registration after the shift (median centroid shift vs official footprints, IoU > 0.7)

| source | matches | dx east m | dz south m | median IoU |
|---|---|---|---|---|
| ges | 69 | 0 | 0 | 1 |
| vgin | 56 | 0.05 | 0.14 | 0.91 |
| osm | 37 | 0.11 | 0.18 | 0.88 |

## Buildings (69)

| id | name | yr | area m² | holes | GES IoU / shift | VGIN IoU / dAngle | OSM IoU | eave / ridge m | height source | archetype | flags |
|---|---|---|---|---|---|---|---|---|---|---|---|
| uva-fm-0062 | Amphitheater | 1920 | 206.68 | 0 | 1 / 0 | 0.73 / 0.07 | 0.75 | 7.29 / 7.35 | lidar-2015-dsm (measured) | georgian-revival |  |
| uva-fm-0064 | Brooks Hall | 1877 | 539.82 | 0 | 1 / 0 | 0.98 / 0 | 0.95 | 16.55 / 19.41 | lidar-2015-dsm (measured) | classical-brick |  |
| uva-fm-0094 | Bryan Hall | 1995 | 1303.78 | 0 | 1 / 0 | 0.97 / 0.06 | 0.65 | 5.61 / 13.13 | lidar-2015-dsm (measured) | modern-academic |  |
| uva-fm-7878 | CHW Generating Equipment @ Newcomb Road | 2002 | 645.8 | 0 | 1 / 0 | 0.83 / 1.5 | 0.03 | ? / ? | none (unverified) | modern-academic | UNVERIFIED: no height in any source |
| uva-fm-0061 | Cocke Hall | 1896 | 838.98 | 0 | 1 / 0.01 | 0.98 / 0 | 0.96 | 8.47 / 11.35 | lidar-2015-dsm (measured) | classical-brick |  |
| uva-fm-2053 | Crackerbox | 1826 | 34.86 | 0 | 1 / 0 | 0.8 / 0.33 | 0.8 | 5.92 / 7.4 | lidar-2015-dsm (measured) | classical-brick |  |
| uva-fm-0089 | Dawson's Row #1 | 1931 | 184.01 | 0 | 1 / 0 | 0.86 / 0.24 | 0.84 | 6.92 / 12.36 | lidar-2015-dsm (measured) | georgian-revival | ridge 7.94 m above eave exceeds roof geometry (canopy over roof?): clamped to 5.44 |
| uva-fm-0090 | Dawson's Row #2 | 1890 | 285.88 | 0 | 1 / 0.01 | 0.86 / 0.01 | 0.85 | 5.52 / 5.76 | lidar-2015-dsm (measured) | classical-brick |  |
| uva-fm-0091 | Dawson's Row #3 | 1885 | 103.02 | 0 | 1 / 0.01 | 0.78 / 0.61 | 0.7 | 3.33 / 8.07 | lidar-2015-dsm (measured) | classical-brick |  |
| uva-fm-0092 | Dawson's Row #4 | 1859 | 158.58 | 0 | 1 / 0 | 0.73 / 0.38 | 0.61 | 8.25 / 8.57 | lidar-2015-dsm (measured) | classical-brick |  |
| uva-fm-2030-p1 | East Lawn Dorm | 1826 | 299.24 | 0 | 1 / 0.01 | 0.87 / 0.18 | 0.54 | 4.13 / 6.23 | lidar-2015-dsm (measured) | jeffersonian-range |  |
| uva-fm-2030-p2 | East Lawn Dorm | 1826 | 257.43 | 0 | 1 / 0 | 0.9 / 0.36 | 0.56 | 4.28 / 6.14 | lidar-2015-dsm (measured) | jeffersonian-range | ridge 16.46 m above eave exceeds roof geometry (canopy over roof?): clamped to 4.68; canopy-contaminated ridge replaced by the lawn-row median rise 1.86 m (7 clean parts) |
| uva-fm-2030-p3 | East Lawn Dorm | 1826 | 215 | 0 | 1 / 0.01 | 0.87 / 0.08 | 0.61 | 4.71 / 6.57 | lidar-2015-dsm (measured) | jeffersonian-range | ridge 11.1 m above eave exceeds roof geometry (canopy over roof?): clamped to 4.52; canopy-contaminated ridge replaced by the lawn-row median rise 1.86 m (7 clean parts) |
| uva-fm-2030-p4 | East Lawn Dorm | 1826 | 141.81 | 0 | 1 / 0.01 | 0.83 / 0.26 | 0.57 | 4.43 / 6.75 | lidar-2015-dsm (measured) | jeffersonian-range |  |
| uva-fm-2030-p5 | East Lawn Dorm | 1826 | 32.57 | 0 | 0.99 / 0.01 | 0.7 / 0.22 | 0.08 | 4.52 / 5.06 | lidar-2015-dsm (measured) | jeffersonian-range |  |
| uva-fm-2043 | East Lawn Garage | 1826 | 21.54 | 0 | 1 / 0 | 0.91 / 0 | 0.71 | 2.8 / 2.82 | lidar-2015-dsm (measured) | jeffersonian-range |  |
| uva-fm-2045-p1 | East Range Dorm | 1826 | 348.06 | 0 | 1 / 0 | 0.9 / 0.12 | 0.88 | 4.05 / 5.09 | lidar-2015-dsm (measured) | jeffersonian-range |  |
| uva-fm-2045-p2 | East Range Dorm | 1826 | 244.87 | 0 | 1 / 0 | 0.93 / 0.21 | 0.95 | 4.04 / 5.08 | lidar-2015-dsm (measured) | jeffersonian-range |  |
| uva-fm-2045-p3 | East Range Dorm | 1826 | 98.93 | 0 | 1 / 0 | 0.9 / 0.21 | 0.18 | 4.99 / 5.09 | lidar-2015-dsm (measured) | jeffersonian-range |  |
| uva-fm-2045-p4 | East Range Dorm | 1826 | 71.09 | 0 | 1 / 0 | 0.9 / 0.03 | 0.18 | 4.33 / 7.25 | lidar-2015-dsm (measured) | jeffersonian-range |  |
| uva-fm-2045-p5 | East Range Dorm | 1826 | 70.54 | 0 | 1 / 0.01 | 0.95 / 0.15 | 0.17 | 4.75 / 5.07 | lidar-2015-dsm (measured) | jeffersonian-range |  |
| uva-fm-2045-p6 | East Range Dorm | 1826 | 68.96 | 0 | 1 / 0 | 0.91 / 0.04 | 0.22 | 4.36 / 5.88 | lidar-2015-dsm (measured) | jeffersonian-range | ridge 8.54 m above eave exceeds roof geometry (canopy over roof?): clamped to 4.55; canopy-contaminated ridge replaced by the range-row median rise 1.52 m (11 clean parts) |
| uva-fm-0055-p1 | Garrett Hall | 1970 | 587.64 | 0 | 1 / 0 | 0.77 / 0 | 0.95 | 8.76 / 9.2 | lidar-2015-dsm (measured) | modern-academic |  |
| uva-fm-0055-p2 | Garrett Hall | 1970 | 55.31 | 0 | 1 / 0 | 0.72 / 0.03 | 0.9 | 5.04 / 5.1 | lidar-2015-dsm (measured) | modern-academic |  |
| uva-fm-0049 | Hospital Drive Traffic Pavilion | 1990 | 10.12 | 0 | 1 / 0 | 0.88 / 0.08 | 0.82 | ? / ? | none (unverified) | modern-academic | UNVERIFIED: no height in any source |
| uva-fm-0002 | Hotel A | 1826 | 240.8 | 0 | 1 / 0 | 0.67 / 0.18 | 0.73 | 5.53 / 7.97 | lidar-2015-dsm + HABS roof (measured) | jeffersonian-hotel | VGIN disagrees (IoU 0.67) |
| uva-fm-0044 | Hotel B/ Washington Hall | 1826 | 252.3 | 0 | 1 / 0 | 0.94 / 0.05 | 0.71 | 6.57 / 7.09 | lidar-2015-dsm (measured) | jeffersonian-hotel |  |
| uva-fm-0006 | Hotel C/ Jefferson Hall | 1826 | 196.53 | 0 | 1 / 0 | 0.75 / 0.14 | 0.45 | 5.36 / 7.96 | lidar-2015-dsm + HABS roof (measured) | jeffersonian-hotel |  |
| uva-fm-2048 | Hotel D | 1826 | 237.73 | 0 | 1 / 0.01 | 0.95 / 0.27 | 0.61 | 5.22 / 7.56 | lidar-2015-dsm (measured) | jeffersonian-hotel |  |
| uva-fm-0011 | Hotel E Annex/ Colonnade Hotel | 1846 | 194.49 | 0 | 1 / 0.01 | 0.34 / 0.08 | 0.34 | 7.8 / 8.1 | lidar-2015-dsm (measured) | jeffersonian-hotel | VGIN disagrees (IoU 0.34) |
| uva-fm-0010 | Hotel E/ Colonnade Hotel | 1826 | 221.65 | 0 | 1 / 0 | 0.44 / 0.43 | 0.37 | 6.35 / 8.81 | lidar-2015-dsm + HABS roof (measured) | jeffersonian-hotel | VGIN disagrees (IoU 0.44) |
| uva-fm-0052 | Hotel F/ Levering Hall | 1826 | 396.47 | 0 | 1 / 0.01 | 0.91 / 0.61 | 0.73 | 8.82 / 9.56 | lidar-2015-dsm (measured) | jeffersonian-hotel |  |
| uva-fm-2027 | McGuffey Cottage | 1870 | 32.77 | 0 | 1 / 0 | 0.92 / 0.33 | 0.91 | 4.12 / 5.4 | lidar-2015-dsm (measured) | classical-brick |  |
| uva-fm-0043 | Memorial To Enslaved Laborers | 2019 | 220.06 | 1 | 0.99 / 0.02 | — | — | ? / ? | none (unverified) | modern-academic | no vgin footprint; no osm footprint; UNVERIFIED: no height in any source |
| uva-fm-0060 | New Cabell Hall | 1952 | 2673.32 | 0 | 1 / 0 | 0.66 / 1.55 | 0.81 | 9.98 / 12.54 | lidar-2015-dsm (measured) | georgian-revival | VGIN disagrees (IoU 0.66) |
| uva-fm-0059 | Old Cabell Hall | 1896 | 1756.55 | 0 | 1 / 0.02 | 0.91 / 0.13 | 0.96 | 8.85 / 13.65 | lidar-2015-dsm (measured) | classical-brick |  |
| uva-fm-2012 | Pavilion I | 1826 | 333.9 | 0 | 1 / 0 | 0.97 / 0.31 | 0.93 | 9.22 / 11.76 | lidar-2015-dsm (measured) | jeffersonian-pavilion |  |
| uva-fm-2029 | Pavilion II | 1826 | 265.5 | 0 | 1 / 0.01 | 0.96 / 0.32 | 0.91 | 9.31 / 11.33 | lidar-2015-dsm (measured) | jeffersonian-pavilion |  |
| uva-fm-2015 | Pavilion III | 1826 | 203.52 | 0 | 1 / 0.01 | 0.82 / 0.86 | — | 9.73 / 10.09 | lidar-2015-dsm (measured) | jeffersonian-pavilion | no osm footprint |
| uva-fm-2032 | Pavilion IV | 1826 | 224.98 | 0 | 1 / 0 | 0.98 / 0.14 | 0.91 | 9.65 / 11.49 | lidar-2015-dsm (measured) | jeffersonian-pavilion |  |
| uva-fm-2025 | Pavilion IX | 1826 | 255.16 | 0 | 1 / 0.01 | 0.94 / 0.7 | 0.75 | 7.22 / 10.04 | lidar-2015-dsm (measured) | jeffersonian-pavilion |  |
| uva-fm-2019 | Pavilion V | 1826 | 394.48 | 0 | 1 / 0.01 | 0.94 / 0.28 | 0.92 | 8.83 / 12.89 | lidar-2015-dsm (measured) | jeffersonian-pavilion |  |
| uva-fm-2035 | Pavilion VI | 1826 | 259.12 | 0 | 1 / 0.01 | 0.96 / 0.13 | 0.89 | 9.79 / 11.89 | lidar-2015-dsm (measured) | jeffersonian-pavilion |  |
| uva-fm-0022 | Pavilion VII/Colonnade Club | 1913 | 792.86 | 0 | 1 / 0.01 | 0.96 / 0.01 | 0.89 | 7.96 / 10.88 | lidar-2015-dsm (measured) | jeffersonian-pavilion |  |
| uva-fm-2038 | Pavilion VIII | 1826 | 342.57 | 0 | 1 / 0 | 0.95 / 0.06 | 0.79 | 8.24 / 10.04 | lidar-2015-dsm (measured) | jeffersonian-pavilion |  |
| uva-fm-2041 | Pavilion X | 1826 | 287.67 | 0 | 1 / 0 | 0.92 / 0.08 | 0.76 | 11.8 / 11.86 | lidar-2015-dsm (measured) | jeffersonian-pavilion |  |
| uva-fm-0016 | Poe Alley #1 | 1965 | 71.25 | 0 | 1 / 0.01 | 0.91 / 0.31 | 0.85 | 4.69 / 4.75 | lidar-2015-dsm (measured) | modern-academic |  |
| uva-fm-0054 | Randall Hall | 1897 | 631.66 | 0 | 1 / 0 | 0.95 / 0.04 | 0.89 | 8.26 / 10.9 | lidar-2015-dsm (measured) | classical-brick |  |
| uva-fm-0057 | Robertson Hall | 2008 | 3523.16 | 0 | 1 / 0 | 0.98 / 0.16 | 0.94 | 6.15 / 11.29 | lidar-2015-dsm (measured) | modern-academic |  |
| uva-fm-0001-p1 | Rotunda | 1826 | 1834.92 | 2 | 1 / 0.01 | 0.97 / 0.05 | 0.62 | 3.2 / 22.5 | lidar-2015-dsm (measured) | landmark-rotunda |  |
| uva-fm-0001-p2 | Rotunda | 1826 | 12.82 | 0 | 1 / 0 | — | — | ? / ? | none (unverified) | landmark-rotunda | no vgin footprint; no osm footprint; UNVERIFIED: no height in any source |
| uva-fm-0058 | Rouss Hall | 1896 | 935.5 | 0 | 1 / 0 | 0.98 / 0.01 | 0.83 | 11.65 / 12.29 | lidar-2015-dsm (measured) | classical-brick |  |
| uva-fm-2014 | The Mews | 1826 | 86.03 | 0 | 1 / 0.01 | 0.86 / 0.62 | 0.72 | 6.18 / 6.22 | lidar-2015-dsm (measured) | classical-brick |  |
| uva-fm-0063 | University Chapel | 1888 | 417.6 | 0 | 1 / 0 | 0.96 / 0.06 | 0.91 | 7.16 / 17.38 | lidar-2015-dsm (measured) | classical-brick |  |
| uva-fm-0056 | Varsity Hall | 1858 | 222.64 | 0 | 1 / 0.01 | 0.94 / 0.79 | 0.88 | 10.32 / 11.34 | lidar-2015-dsm (measured) | classical-brick |  |
| uva-fm-2013-p1 | West Lawn Dorm | 1826 | 286.6 | 0 | 1 / 0 | 0.89 / 0.24 | — | 4.51 / 4.73 | lidar-2015-dsm (measured) | jeffersonian-range | no osm footprint |
| uva-fm-2013-p2 | West Lawn Dorm | 1826 | 259.37 | 0 | 1 / 0 | 0.94 / 0.19 | — | 4.5 / 5.84 | lidar-2015-dsm (measured) | jeffersonian-range | no osm footprint |
| uva-fm-2013-p3 | West Lawn Dorm | 1826 | 245.24 | 0 | 1 / 0 | 0.83 / 0.08 | — | 4.92 / 6.1 | lidar-2015-dsm (measured) | jeffersonian-range | no osm footprint |
| uva-fm-2013-p4 | West Lawn Dorm | 1826 | 137.05 | 0 | 1 / 0 | 0.92 / 0.78 | 0.56 | 4.59 / 6.45 | lidar-2015-dsm (measured) | jeffersonian-range | ridge 12.9 m above eave exceeds roof geometry (canopy over roof?): clamped to 4.8; canopy-contaminated ridge replaced by the lawn-row median rise 1.86 m (7 clean parts) |
| uva-fm-2013-p5 | West Lawn Dorm | 1826 | 31.58 | 0 | 1 / 0 | 0.87 / 0.84 | 0.1 | 4.73 / 5.91 | lidar-2015-dsm (measured) | jeffersonian-range |  |
| uva-fm-2028 | West Lawn Garage | 2008 | 21.17 | 0 | 0.99 / 0.01 | 0.75 / 1.1 | 0.75 | 2.8 / 2.82 | lidar-2015-dsm (measured) | jeffersonian-range |  |
| uva-fm-2021 | West Lawn Wash Room | 1826 | 34.79 | 0 | 1 / 0 | 0.92 / 1.22 | 0.89 | 3.98 / 4.06 | lidar-2015-dsm (measured) | jeffersonian-range |  |
| uva-fm-2003-p1 | West Range Dorms | 1826 | 331.17 | 0 | 1 / 0.01 | 0.63 / 0.03 | — | 5.47 / 6.19 | lidar-2015-dsm (measured) | jeffersonian-range | no osm footprint; VGIN disagrees (IoU 0.63) |
| uva-fm-2003-p2 | West Range Dorms | 1826 | 220.17 | 0 | 1 / 0.01 | 0.59 / 0.1 | — | 5.03 / 6.05 | lidar-2015-dsm (measured) | jeffersonian-range | no osm footprint; VGIN disagrees (IoU 0.59) |
| uva-fm-2003-p3 | West Range Dorms | 1826 | 140.1 | 0 | 1 / 0 | 0.59 / 0.16 | 0.24 | 5.33 / 6.31 | lidar-2015-dsm (measured) | jeffersonian-range | VGIN disagrees (IoU 0.59) |
| uva-fm-2003-p4 | West Range Dorms | 1826 | 106.59 | 0 | 1 / 0.01 | 0.62 / 0 | 0.24 | 5.13 / 5.75 | lidar-2015-dsm (measured) | jeffersonian-range | VGIN disagrees (IoU 0.62) |
| uva-fm-2003-p5 | West Range Dorms | 1826 | 104.45 | 0 | 1 / 0.01 | 0.61 / 0.03 | 0.24 | 5.67 / 6.71 | lidar-2015-dsm (measured) | jeffersonian-range | VGIN disagrees (IoU 0.61) |
| uva-fm-2003-p6 | West Range Dorms | 1826 | 71.6 | 0 | 1 / 0 | 0.49 / 0.17 | 0.22 | 4.97 / 5.35 | lidar-2015-dsm (measured) | jeffersonian-range | VGIN disagrees (IoU 0.49) |
| uva-fm-0136 | Wilson Hall | 1969 | 1335.3 | 0 | 1 / 0.01 | 0.9 / 0.27 | 0.92 | 6.14 / 12.52 | lidar-2015-dsm (measured) | modern-academic |  |

## Features in other sources but not in the official inventory

### ges (0)


### vgin (7)

- 14.94 m² at (-150.01, 157.66) 1887456
- 14.83 m² at (-75.11, -23.55) 1887569
- 14.37 m² at (29.37, 136.78) 1887919
- 12.9 m² at (-5.87, 219.67) 1886826
- 11.9 m² at (70.98, 38.59) 1887936
- 11.83 m² at (32.43, 129.47) 1887920
- 6.98 m² at (-203.51, 381.57) 1886798

### osm (7)

- 1768.94 m² at (-166.75, 388.61) "South Lawn Commons Building" way/153041032
- 17.63 m² at (-4.76, 216.62) way/339377831
- 15.19 m² at (33.02, 129.58) way/339377838
- 14.69 m² at (-150.2, 157.65) way/44528371
- 14.14 m² at (29.39, 137.15) way/44528473
- 12.98 m² at (71.9, 39.35) way/339377837
- 12.83 m² at (-75.08, -23.35) way/44528618

These are reported, not added: garden pavilions, sheds and walls missing from the facility list need a decision (or a better source) before they are built.
