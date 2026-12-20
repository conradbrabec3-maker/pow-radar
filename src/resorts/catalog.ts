/**
 * Resort search over OpenSkiMap's ski-area list (§3.7, §5.4).
 *
 * The full list (tiles.openskimap.org/geojson/ski_areas.geojson, ~21 MB, ~4.7 MB gzipped, checked
 * 2026-12-20) is downloaded at most every 30 days and reduced to a compact index of downhill areas
 * with lift or run elevations (~1 MB), kept in the app data folder as ski-areas.json.
 *
 * A resort made from an index entry uses the area's centre for both forecast points, with the
 * lowest and highest lift (or run) elevations. Open-Meteo then forecasts at those elevations.
 * The seeded resorts keep their hand-checked points.
 */
import type { Resort } from "../types/forecast";

export const SKI_AREAS_URL = "https://tiles.openskimap.org/geojson/ski_areas.geojson";
export const INDEX_MAX_AGE_MS = 30 * 86_400_000;

export interface SkiAreaEntry {
  /** OpenSkiMap id. */
  id: string;
  name: string;
  /** Region name (e.g. "Alberta"), may be empty. */
  region: string;
  /** ISO 3166-2 subdivision (e.g. "CA-AB"), may be empty. */
  subdivision: string;
  countryCode: string;
  country: string;
  /** [lon, lat] */
  center: [number, number];
  minM: number;
  maxM: number;
  lifts: number;
}

export interface SkiAreaIndex {
  version: 1;
  fetchedAt: number;
  areas: SkiAreaEntry[];
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function centerOf(f: Json): [number, number] | null {
  const hint = obj(obj(f.properties).viewportHint).center;
  if (Array.isArray(hint) && hint.length === 2 && hint.every((x) => num(x) !== null)) return [hint[0], hint[1]];
  const g = obj(f.geometry);
  const c = g.coordinates as unknown;
  if (g.type === "Point" && Array.isArray(c) && num(c[0]) !== null && num(c[1]) !== null) return [c[0] as number, c[1] as number];
  // Polygon / MultiPolygon: mean of the outer ring's vertices is plenty for a forecast point.
  const ring =
    g.type === "Polygon" ? (c as number[][][])?.[0] : g.type === "MultiPolygon" ? (c as number[][][][])?.[0]?.[0] : null;
  if (!Array.isArray(ring) || ring.length === 0) return null;
  let x = 0;
  let y = 0;
  for (const p of ring) {
    x += p[0];
    y += p[1];
  }
  return [x / ring.length, y / ring.length];
}

const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;

/** Reduce the OpenSkiMap GeoJSON to searchable entries. Pure; tested. */
export function buildIndex(geojson: unknown, fetchedAt: number): SkiAreaIndex {
  const features = obj(geojson).features;
  const areas: SkiAreaEntry[] = [];
  for (const raw of Array.isArray(features) ? features : []) {
    const f = obj(raw);
    const p = obj(f.properties);
    const name = typeof p.name === "string" ? p.name.trim() : "";
    const activities = Array.isArray(p.activities) ? p.activities : [];
    if (!name || !activities.includes("downhill")) continue;
    if (p.status === "abandoned" || p.status === "disused") continue;
    const stats = obj(p.statistics);
    const lifts = obj(stats.lifts);
    const runs = obj(stats.runs);
    const minM = num(lifts.minElevation) ?? num(runs.minElevation);
    const maxM = num(lifts.maxElevation) ?? num(runs.maxElevation);
    if (minM === null || maxM === null || maxM - minM < 30) continue;
    const center = centerOf(f);
    if (!center) continue;
    const place = obj(Array.isArray(p.places) ? p.places[0] : null);
    const en = obj(obj(place.localized).en);
    const liftCount = Object.values(obj(lifts.byType)).reduce<number>((s, t) => s + (num(obj(t).count) ?? 0), 0);
    areas.push({
      id: String(p.id ?? f.id ?? name),
      name,
      region: typeof en.region === "string" ? en.region : "",
      subdivision: typeof place.iso3166_2 === "string" ? place.iso3166_2 : "",
      countryCode: typeof place.iso3166_1Alpha2 === "string" ? place.iso3166_1Alpha2 : "",
      country: typeof en.country === "string" ? en.country : "",
      center: [round(center[0], 5), round(center[1], 5)],
      minM: Math.round(minM),
      maxM: Math.round(maxM),
      lifts: liftCount,
    });
  }
  return { version: 1, fetchedAt, areas };
}

/** Lower-case, accents stripped, so "Méribel" matches "meribel". */
export function fold(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/**
 * Search by name (and region / country words). Name-prefix matches rank first, then word-prefix,
 * then anywhere; bigger areas (more lifts) break ties.
 */
export function searchIndex(areas: SkiAreaEntry[], query: string, limit = 8): SkiAreaEntry[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const scored: Array<[number, SkiAreaEntry]> = [];
  for (const a of areas) {
    const name = fold(a.name);
    const all = `${name} ${fold(a.region)} ${fold(a.country)} ${a.subdivision.toLowerCase()}`;
    if (!words.every((w) => all.includes(w))) continue;
    const q = words.join(" ");
    const score = name.startsWith(q) ? 0 : new RegExp(`\\b${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(name) ? 1 : name.includes(words[0]) ? 2 : 3;
    scored.push([score * 1000 - Math.min(a.lifts, 999), a]);
  }
  scored.sort((x, y) => x[0] - y[0]);
  return scored.slice(0, limit).map(([, a]) => a);
}

/** "Alberta · Canada" style label. */
export function placeLabel(a: Pick<SkiAreaEntry, "region" | "country" | "countryCode">): string {
  return [a.region, a.country || a.countryCode].filter(Boolean).join(" · ");
}

/** Stable app id for a catalog resort. */
export function catalogResortId(a: SkiAreaEntry): string {
  return `osm-${a.id.slice(0, 12)}`;
}

export function resortFromEntry(a: SkiAreaEntry, timezone: string): Resort {
  return {
    id: catalogResortId(a),
    name: a.name,
    region: a.region || a.country,
    country: a.countryCode || a.country,
    timezone,
    base: { coord: a.center, elevationM: a.minM },
    summit: { coord: a.center, elevationM: a.maxM },
    openSkiMapId: a.id,
    source: "OpenSkiMap ski-area list: centre point, lowest and highest lift elevations",
  };
}
