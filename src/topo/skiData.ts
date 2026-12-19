/**
 * OpenSkiMap runs and lifts (PROMPT.md §3.7).
 *
 * Verified 2026-12-19: https://tiles.openskimap.org/openskimap.json is a TileJSON for vector tiles
 * (z0–15) with layers `runs` (lines and areas), `lifts`, `skiareas` (points) and `spots`.
 *  - run props: id, name, difficulty (novice|easy|intermediate|advanced|expert|freeride|extreme),
 *    colorName, oneway, skiAreas (JSON array of ski-area ids)
 *  - lift props: id, name_and_type, status, skiAreas
 *  - ski-area props: id, name, status, maxElevation, vertical, downhillDistance
 * CHANGED from the brief: instead of downloading the world GeoJSON (hundreds of MB) and filtering
 * it, the topo view uses these vector tiles directly; the browser caches them. Ski data
 * © OpenStreetMap contributors via OpenSkiMap (ODbL).
 */
import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import type { LonLat } from "../types/forecast";

export const OPENSKIMAP_TILEJSON = "https://tiles.openskimap.org/openskimap.json";
const TILE_URL = "https://tiles.openskimap.org/openskimap";
/** Full-detail zoom for geometry used in measurements. */
const GEOM_ZOOM = 14;

export type Difficulty = "easy" | "intermediate" | "advanced" | "freeride" | "other";

/** Map OpenSkiMap's difficulty onto the four §8.4 run colours. */
export function difficultyClass(d: unknown): Difficulty {
  switch (d) {
    case "novice":
    case "easy":
      return "easy";
    case "intermediate":
      return "intermediate";
    case "advanced":
    case "expert":
      return "advanced";
    case "freeride":
    case "extreme":
      return "freeride";
    default:
      return "other";
  }
}

export const DIFFICULTY_LABEL: Record<Difficulty, string> = {
  easy: "Beginner",
  intermediate: "Intermediate",
  advanced: "Expert",
  freeride: "Freeride",
  other: "Unrated",
};

const tileCache = new Map<string, Promise<VectorTile | null>>();

function loadTile(x: number, y: number): Promise<VectorTile | null> {
  const k = `${GEOM_ZOOM}/${x}/${y}`;
  let p = tileCache.get(k);
  if (!p) {
    p = fetch(`${TILE_URL}/${k}.pbf`)
      .then(async (r) => (r.ok ? new VectorTile(new PbfReader(new Uint8Array(await r.arrayBuffer()))) : null))
      .catch(() => null);
    tileCache.set(k, p);
  }
  return p;
}

function lonToTile(lon: number) {
  return Math.floor(((lon + 180) / 360) * 2 ** GEOM_ZOOM);
}
function latToTile(lat: number) {
  const s = Math.sin((lat * Math.PI) / 180);
  return Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 2 ** GEOM_ZOOM);
}

/**
 * Every piece of one run's line geometry inside a bbox, read from z14 tiles. Each tile's piece is
 * kept only for segments whose midpoint falls inside that tile, so buffer overlap isn't counted twice.
 */
export async function runPieces(runId: string, bbox: [number, number, number, number]): Promise<LonLat[][]> {
  const [w, s, e, n] = bbox;
  const pieces: LonLat[][] = [];
  const jobs: Array<Promise<void>> = [];
  for (let x = lonToTile(w); x <= lonToTile(e); x++) {
    for (let y = latToTile(n); y <= latToTile(s); y++) {
      jobs.push(
        loadTile(x, y).then((tile) => {
          const layer = tile?.layers.runs;
          if (!layer) return;
          const inTile = (p: LonLat) => lonToTile(p[0]) === x && latToTile(p[1]) === y;
          for (let i = 0; i < layer.length; i++) {
            const f = layer.feature(i);
            if (f.properties.id !== runId) continue;
            const g = f.toGeoJSON(x, y, GEOM_ZOOM).geometry;
            const lines: LonLat[][] =
              g.type === "LineString"
                ? [g.coordinates as LonLat[]]
                : g.type === "MultiLineString"
                  ? (g.coordinates as LonLat[][])
                  : g.type === "Polygon"
                    ? [(g.coordinates as LonLat[][])[0]]
                    : [];
            for (const line of lines) {
              let cur: LonLat[] = [];
              for (let k = 0; k < line.length - 1; k++) {
                const mid: LonLat = [(line[k][0] + line[k + 1][0]) / 2, (line[k][1] + line[k + 1][1]) / 2];
                if (inTile(mid)) {
                  if (cur.length === 0) cur.push(line[k]);
                  cur.push(line[k + 1]);
                } else if (cur.length) {
                  pieces.push(cur);
                  cur = [];
                }
              }
              if (cur.length) pieces.push(cur);
            }
          }
        }),
      );
    }
  }
  await Promise.all(jobs);
  return pieces;
}
