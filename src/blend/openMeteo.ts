/**
 * Open-Meteo multi-model client: URL builder + response parser (pure, tested with a recorded fixture).
 * Docs: https://open-meteo.com/en/docs (free for non-commercial use, no key).
 */
import type { ForecastPoint } from "../types/forecast";
import { HOURLY_VARIABLES, MODELS, type HourlyVariable, type ModelId } from "./models";

export const OPEN_METEO_FORECAST = "https://api.open-meteo.com/v1/forecast";

/** One request returns every model for every point. Times come back in UTC (`timezone=GMT`). */
export function forecastUrl(points: ForecastPoint[], days = 10): string {
  const q = new URLSearchParams({
    latitude: points.map((p) => p.coord[1].toFixed(4)).join(","),
    longitude: points.map((p) => p.coord[0].toFixed(4)).join(","),
    elevation: points.map((p) => String(Math.round(p.elevationM))).join(","),
    hourly: HOURLY_VARIABLES.join(","),
    models: MODELS.join(","),
    forecast_days: String(days),
    timezone: "GMT",
    wind_speed_unit: "kmh",
  });
  return `${OPEN_METEO_FORECAST}?${q.toString()}`;
}

export type Series = Array<number | null>;

/** Hourly data for one point: times are epoch ms at the END of each hour (precip covers the hour before). */
export interface PointData {
  times: number[];
  elevationM: number;
  models: Partial<Record<ModelId, Partial<Record<HourlyVariable, Series>>>>;
}

interface RawLocation {
  elevation: number;
  utc_offset_seconds: number;
  hourly: Record<string, Array<string | number | null>>;
}

/** Parse "2026-12-19T00:00" (local to the response's offset) into epoch ms. */
export function parseLocalTime(t: string, utcOffsetSeconds: number): number {
  const utc = Date.parse(`${t}:00Z`);
  if (Number.isNaN(utc)) throw new Error(`Bad Open-Meteo time: ${t}`);
  return utc - utcOffsetSeconds * 1000;
}

function parseLocation(loc: RawLocation): PointData {
  const times = (loc.hourly.time as string[]).map((t) => parseLocalTime(t, loc.utc_offset_seconds));
  const models: PointData["models"] = {};
  for (const model of MODELS) {
    const vars: Partial<Record<HourlyVariable, Series>> = {};
    let any = false;
    for (const v of HOURLY_VARIABLES) {
      const series = loc.hourly[`${v}_${model}`] as Series | undefined;
      if (series && series.some((x) => x !== null)) {
        vars[v] = series;
        any = true;
      }
    }
    if (any) models[model] = vars;
  }
  return { times, elevationM: loc.elevation, models };
}

/** Open-Meteo returns an object for one location and an array for several. */
export function parseForecastResponse(json: string): PointData[] {
  const raw = JSON.parse(json) as RawLocation | RawLocation[] | { error: true; reason: string };
  if (!Array.isArray(raw) && "error" in raw) throw new Error(`Open-Meteo: ${raw.reason}`);
  return (Array.isArray(raw) ? raw : [raw as RawLocation]).map(parseLocation);
}

/**
 * Models for the map grid: the five that carry ~75 % of the 0–72 h weight. GEM Global (0.05) and
 * HRDPS West (west-coast domain, overlaps HRDPS Continental) are left out to halve the API cost;
 * the blend renormalizes over the rest. Resort forecasts still use all seven.
 */
export const GRID_MODELS: ModelId[] = ["gem_hrdps_continental", "gem_regional", "ecmwf_ifs", "gfs_seamless", "icon_seamless"];

/** Variables the forecast map layers need (§5.2): kept to four so a grid request stays cheap. */
export const GRID_VARIABLES: HourlyVariable[] = ["temperature_2m", "precipitation", "freezing_level_height", "snow_depth"];

/**
 * Multi-point request for the map grid. No `elevation` is sent, so Open-Meteo downscales each point
 * to its own 90 m DEM and returns that elevation; we downscale further per pixel (grid/downscale.ts).
 * Open-Meteo counts each location (and every 10 variables) as an API call, so grid requests are
 * small blocks, cached for hours, and only made while a forecast layer is shown.
 */
// 8 days (from 00:00 UTC today) always covers now + 168 h, the end of the map's 7-day slider.
// Open-Meteo only charges extra beyond 2 weeks, so this costs the same as 4 days.
export function gridUrl(points: Array<{ lon: number; lat: number }>, days = 8): string {
  const q = new URLSearchParams({
    latitude: points.map((p) => p.lat.toFixed(4)).join(","),
    longitude: points.map((p) => p.lon.toFixed(4)).join(","),
    hourly: GRID_VARIABLES.join(","),
    models: GRID_MODELS.join(","),
    forecast_days: String(days),
    timezone: "GMT",
  });
  return `${OPEN_METEO_FORECAST}?${q.toString()}`;
}
