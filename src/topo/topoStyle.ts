/**
 * Light topo style for the resort terrain view (PROMPT.md §5.3, reference/desktop/02-lake-louise-topo-contours.jpg):
 * pale hypsometric tint + soft hillshade, contours every 50 m with labelled index contours every
 * 250 m (maplibre-contour, from the same Terrarium DEM), OpenSkiMap runs and lifts, a few base-map
 * features for orientation.
 */
import { addProtocol, type ExpressionSpecification, type StyleSpecification } from "maplibre-gl";
import mlcontour from "maplibre-contour";

type DemSource = InstanceType<typeof mlcontour.DemSource>;
import type { UnitSystem } from "../lib/units";
import { OPENSKIMAP_TILEJSON } from "./skiData";

const TERRARIUM = "https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png";

let demSource: DemSource | null = null;
/** One shared contour generator (runs in a web worker, caches DEM tiles). */
function contours(): DemSource {
  if (!demSource) {
    demSource = new mlcontour.DemSource({ url: TERRARIUM, encoding: "terrarium", maxzoom: 13, worker: true, cacheSize: 100 });
    demSource.setupMaplibre({ addProtocol } as unknown as Parameters<DemSource["setupMaplibre"]>[0]);
  }
  return demSource;
}

/** §8.4 topo run colours by OpenSkiMap difficulty. */
export const RUN_COLOURS = { easy: "#15803D", intermediate: "#1D4ED8", advanced: "#111827", freeride: "#EA580C", other: "#64748B" };
export const LIFT_COLOUR = "#DC2626";

export const runColour: ExpressionSpecification = [
  "match",
  ["get", "difficulty"],
  ["novice", "easy"],
  RUN_COLOURS.easy,
  "intermediate",
  RUN_COLOURS.intermediate,
  ["advanced", "expert"],
  RUN_COLOURS.advanced,
  ["freeride", "extreme"],
  RUN_COLOURS.freeride,
  RUN_COLOURS.other,
];

/** Pale hypsometric tint: sage valleys → off-white summits. */
const TINT: ExpressionSpecification = [
  "interpolate",
  ["linear"],
  ["elevation"],
  0,
  "#D9E4D0",
  1200,
  "#DFE7D3",
  1600,
  "#E7EAD8",
  2000,
  "#EEEDE1",
  2400,
  "#F4F2EB",
  2800,
  "#FAF9F5",
  3400,
  "#FFFFFF",
];

export const TOPO_LAYERS = {
  runs: ["ski-run-areas", "ski-runs", "ski-run-labels"],
  lifts: ["ski-lifts", "ski-lift-labels"],
};

export function buildTopoStyle(units: UnitSystem = "metric"): StyleSpecification {
  const feet = units === "imperial";
  const contourTiles = contours().contourProtocolUrl({
    // [minor, index] interval per zoom: §5.3 asks for 50 m / 250 m where they're legible.
    // Imperial: contours are drawn in feet (200 ft / 1,000 ft) rather than relabelling metric lines.
    ...(feet ? { multiplier: 3.28084 } : {}),
    thresholds: feet
      ? { 10: [500, 2500], 11: [400, 2000], 12: [400, 2000], 13: [200, 1000], 14: [200, 1000] }
      : { 10: [200, 1000], 11: [100, 500], 12: [100, 500], 13: [50, 250], 14: [50, 250] },
    elevationKey: "ele",
    levelKey: "level",
    contourLayer: "contours",
  });
  const nameExpr: ExpressionSpecification = ["coalesce", ["get", "name:en"], ["get", "name"]];
  return {
    version: 8,
    name: "Pow Radar topo",
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sources: {
      dem: {
        type: "raster-dem",
        tiles: [TERRARIUM],
        encoding: "terrarium",
        tileSize: 256,
        // z12 (~24 m/px here) and overzoomed: the z13–15 tiles show blocky steps in the hillshade
        // on some Rockies faces (source-data seams); z12 gives the soft shading of the reference.
        maxzoom: 12,
        attribution: '<a href="https://registry.opendata.aws/terrain-tiles/">AWS Terrain Tiles</a> (Mapzen; NRCan CDEM, USGS, SRTM and others)',
      },
      // Separate DEM source for 3D terrain (MapLibre recommends not sharing it with hillshade).
      "dem-3d": { type: "raster-dem", tiles: [TERRARIUM], encoding: "terrarium", tileSize: 256, maxzoom: 15 },
      contours: { type: "vector", tiles: [contourTiles], maxzoom: 15 },
      openmaptiles: {
        type: "vector",
        url: "https://tiles.openfreemap.org/planet",
        attribution:
          '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
      },
      openskimap: {
        type: "vector",
        url: OPENSKIMAP_TILEJSON,
        attribution: 'Ski data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> via <a href="https://openskimap.org">OpenSkiMap</a>',
      },
    },
    layers: [
      { id: "background", type: "background", paint: { "background-color": "#E4EADC" } },
      { id: "tint", type: "color-relief", source: "dem", paint: { "color-relief-color": TINT } },
      {
        id: "hillshade",
        type: "hillshade",
        source: "dem",
        paint: {
          "hillshade-method": "basic",
          "hillshade-illumination-direction": 315,
          "hillshade-exaggeration": 0.38,
          "hillshade-shadow-color": "#5B564C",
          "hillshade-highlight-color": "#FFFFFF",
          "hillshade-accent-color": "#5B564C",
        },
      },
      {
        id: "water",
        type: "fill",
        source: "openmaptiles",
        "source-layer": "water",
        paint: { "fill-color": "#B9D3E3" },
      },
      {
        id: "contour-minor",
        type: "line",
        source: "contours",
        "source-layer": "contours",
        filter: ["==", ["get", "level"], 0],
        paint: { "line-color": "#B8A88E", "line-width": 0.5, "line-opacity": 0.9 },
      },
      {
        id: "contour-index",
        type: "line",
        source: "contours",
        "source-layer": "contours",
        filter: [">", ["get", "level"], 0],
        paint: { "line-color": "#7A6243", "line-width": 1 },
      },
      {
        id: "contour-labels",
        type: "symbol",
        source: "contours",
        "source-layer": "contours",
        filter: [">", ["get", "level"], 0],
        layout: {
          "symbol-placement": "line",
          "text-field": ["concat", ["to-string", ["get", "ele"]], feet ? " ft" : " m"],
          "text-font": ["Noto Sans Regular"],
          "text-size": 10,
          "symbol-spacing": 320,
        },
        paint: { "text-color": "#6B5539", "text-halo-color": "#F4F2EB", "text-halo-width": 1.6 },
      },
      {
        id: "roads",
        type: "line",
        source: "openmaptiles",
        "source-layer": "transportation",
        filter: ["in", ["get", "class"], ["literal", ["motorway", "trunk", "primary", "secondary", "tertiary", "minor"]]],
        paint: { "line-color": "#A8A29E", "line-width": ["interpolate", ["linear"], ["zoom"], 11, 0.6, 15, 2] },
      },
      {
        id: "ski-run-areas",
        type: "fill",
        source: "openskimap",
        "source-layer": "runs",
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: { "fill-color": runColour, "fill-opacity": ["match", ["get", "difficulty"], ["novice", "easy", "intermediate", "advanced", "expert", "freeride", "extreme"], 0.12, 0.05] },
      },
      {
        id: "ski-runs",
        type: "line",
        source: "openskimap",
        "source-layer": "runs",
        filter: ["==", ["geometry-type"], "LineString"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": runColour,
          "line-width": ["interpolate", ["linear"], ["zoom"], 11, 1, 14, 2.2, 16, 4],
        },
      },
      {
        id: "ski-lifts",
        type: "line",
        source: "openskimap",
        "source-layer": "lifts",
        paint: {
          "line-color": LIFT_COLOUR,
          "line-width": ["interpolate", ["linear"], ["zoom"], 11, 1, 15, 2],
          "line-dasharray": [3, 2],
        },
      },
      {
        id: "ski-run-labels",
        type: "symbol",
        source: "openskimap",
        "source-layer": "runs",
        minzoom: 14,
        filter: ["==", ["geometry-type"], "LineString"],
        layout: {
          "symbol-placement": "line",
          "text-field": ["get", "name"],
          "text-font": ["Noto Sans Bold"],
          "text-size": 11,
          "symbol-spacing": 400,
        },
        paint: { "text-color": runColour, "text-halo-color": "#FFFFFF", "text-halo-width": 1.6 },
      },
      {
        id: "ski-lift-labels",
        type: "symbol",
        source: "openskimap",
        "source-layer": "lifts",
        minzoom: 14,
        layout: {
          "symbol-placement": "line",
          "text-field": ["get", "name_and_type"],
          "text-font": ["Noto Sans Regular"],
          "text-size": 10,
        },
        paint: { "text-color": "#991B1B", "text-halo-color": "#FFFFFF", "text-halo-width": 1.6 },
      },
      {
        id: "place-labels",
        type: "symbol",
        source: "openmaptiles",
        "source-layer": "place",
        filter: ["in", ["get", "class"], ["literal", ["town", "village", "hamlet"]]],
        layout: { "text-field": nameExpr, "text-font": ["Noto Sans Regular"], "text-size": 12 },
        paint: { "text-color": "#44403C", "text-halo-color": "#FFFFFF", "text-halo-width": 1.5 },
      },
    ],
  };
}
