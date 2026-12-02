// Areas the pipeline processes, one at a time. An area is a named region of Grounds whose
// boundary comes from an authoritative polygon (never drawn by hand), plus a margin so
// buildings that straddle the edge are complete.
export const AREAS = {
  'academical-village': {
    title: 'Academical Village (Rotunda, Lawn, Ranges, Pavilion gardens)',
    // UVA FM PublicVisitorMap layer 17, "UNESCO Boundary": the World Heritage site.
    boundary: { service: 'PublicVisitorMap/MapServer/17', where: '1=1' },
    marginM: 40,
  },
};

export const FM = 'https://fm-atlas.eservices.virginia.edu/server/rest/services/Public';
export const VGIN = 'https://vginmaps.vdem.virginia.gov/arcgis/rest/services/VA_Base_Layers/VA_Building_Footprints/FeatureServer/0';
export const GES_TILES = 'https://tiles.arcgis.com/tiles/lipaMyHWQlV3h6yZ/arcgis/rest/services/VTP_UVABasemap_Stylized/VectorTileServer/tile/';

export const areaDir = (area) => new URL(`../uva-source-data/${area}/`, import.meta.url);
export const outDir = (area) => new URL(`../public/data/areas/`, import.meta.url);
