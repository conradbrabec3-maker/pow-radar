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
