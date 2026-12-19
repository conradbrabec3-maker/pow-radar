/**
 * Dark winter base style (PROMPT.md §3.5, §3.6, §8.3).
 *
 * Verified 2026-12-19:
 *  - AWS Terrain Tiles (Terrarium): https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png
 *    No key; sends `Access-Control-Allow-Origin: *`; max zoom 15.
 *  - OpenFreeMap: TileJSON at https://tiles.openfreemap.org/planet (OpenMapTiles schema), glyphs at
 *    https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf ("Noto Sans Regular" / "Noto Sans Bold").
 *    Still free with no key; sends CORS headers. We use our own dark layers, not their default style.
 *  - MapLibre GL JS 6.23 supports the `color-relief` layer and `hillshade-method`, so the hypsometric
 *    tint + NW-lit hillshade in §8.3 is done natively with no pre-rendered raster.
 */
import type { StyleSpecification, ExpressionSpecification } from "maplibre-gl";
import { TERRAIN_TINT, WATER } from "./palettes";

export const DEM_SOURCE_ID = "dem";

const tintExpression = [
  "interpolate",
  ["linear"],
  ["elevation"],
  ...TERRAIN_TINT.flat(),
] as unknown as ExpressionSpecification;

const nameExpr: ExpressionSpecification = ["coalesce", ["get", "name:en"], ["get", "name"]];

export function buildBaseStyle(): StyleSpecification {
  return {
    version: 8,
    name: "Pow Radar dark winter",
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sources: {
      [DEM_SOURCE_ID]: {
        type: "raster-dem",
        tiles: ["https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png"],
        encoding: "terrarium",
        tileSize: 256,
        maxzoom: 15,
        attribution:
          '<a href="https://registry.opendata.aws/terrain-tiles/">AWS Terrain Tiles</a> (Mapzen; NRCan CDEM, USGS, SRTM and others)',
      },
      openmaptiles: {
        type: "vector",
        url: "https://tiles.openfreemap.org/planet",
        attribution:
          '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
      },
    },
    layers: [
      { id: "background", type: "background", paint: { "background-color": WATER } },
      {
        id: "terrain-tint",
        type: "color-relief",
        source: DEM_SOURCE_ID,
        paint: { "color-relief-color": tintExpression, "color-relief-opacity": 1 },
      },
      {
        id: "terrain-hillshade",
        type: "hillshade",
        source: DEM_SOURCE_ID,
        paint: {
          // Light from the NW (315°) at ~40° altitude, per §8.3.
          "hillshade-method": "basic",
          "hillshade-illumination-direction": 315,
          "hillshade-illumination-altitude": 40,
          "hillshade-illumination-anchor": "map",
          "hillshade-exaggeration": 0.5,
          "hillshade-shadow-color": "rgba(2, 6, 16, 0.9)",
          "hillshade-highlight-color": "rgba(240, 246, 252, 0.22)",
        },
      },
      {
        id: "water",
        type: "fill",
        source: "openmaptiles",
        "source-layer": "water",
        filter: ["!=", ["get", "brunnel"], "tunnel"],
        paint: { "fill-color": WATER, "fill-antialias": true },
      },
      {
        id: "waterway",
        type: "line",
        source: "openmaptiles",
        "source-layer": "waterway",
        minzoom: 8,
        filter: ["in", ["get", "class"], ["literal", ["river", "canal"]]],
        paint: { "line-color": WATER, "line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.6, 13, 2] },
      },
      {
        id: "roads-major",
        type: "line",
        source: "openmaptiles",
        "source-layer": "transportation",
        minzoom: 6,
        filter: ["in", ["get", "class"], ["literal", ["motorway", "trunk", "primary"]]],
        paint: {
          "line-color": "rgba(203, 213, 225, 0.22)",
          "line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.5, 12, 1.6],
        },
      },
      {
        id: "boundary-province",
        type: "line",
        source: "openmaptiles",
        "source-layer": "boundary",
        filter: ["all", ["==", ["get", "admin_level"], 4], ["!=", ["get", "maritime"], 1]],
        paint: { "line-color": "rgba(148, 163, 184, 0.35)", "line-width": 0.8, "line-dasharray": [3, 2] },
      },
      {
        id: "boundary-country",
        type: "line",
        source: "openmaptiles",
        "source-layer": "boundary",
        filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]],
        paint: { "line-color": "rgba(148, 163, 184, 0.5)", "line-width": 1 },
      },
      {
        id: "place-labels",
        type: "symbol",
        source: "openmaptiles",
        "source-layer": "place",
        filter: [
          "any",
          ["==", ["get", "class"], "city"],
          ["all", ["==", ["get", "class"], "town"], [">=", ["zoom"], 7]],
          ["all", ["==", ["get", "class"], "village"], [">=", ["zoom"], 10]],
        ],
        layout: {
          "text-field": nameExpr,
          "text-font": ["Noto Sans Regular"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 5, 10, 10, 13],
          "text-max-width": 8,
        },
        paint: {
          "text-color": "rgba(203, 213, 225, 0.75)",
          "text-halo-color": "rgba(11, 18, 32, 0.9)",
          "text-halo-width": 1.2,
        },
      },
    ],
  };
}
