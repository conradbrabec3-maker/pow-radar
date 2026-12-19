/**
 * The single typed data model shared by the UI and (from Phase 3) the blend engine (§7).
 * Kept UI-agnostic so the iPhone build can reuse it.
 */

export type LonLat = [lon: number, lat: number];

export interface ForecastPoint {
  /** [lon, lat] of the point. */
  coord: LonLat;
  /** Elevation in metres used for the forecast request. */
  elevationM: number;
}

export interface Resort {
  id: string;
  name: string;
  /** e.g. "Banff National Park, AB" */
  region: string;
  country: string;
  timezone: string;
  base: ForecastPoint;
  summit: ForecastPoint;
  /** OpenSkiMap ski-area id, once linked (Phase 4). */
  openSkiMapId?: string;
  /** Free-form note about where the seed numbers came from. */
  source?: string;
}

export type PrecipType = "snow" | "mix" | "rain" | "none";

export interface HourlyPoint {
  /** ISO time with offset. */
  time: string;
  temperatureC: number | null;
  precipMm: number | null;
  snowCm: number | null;
  precipType: PrecipType;
  windKmh: number | null;
  gustKmh: number | null;
  windDirDeg: number | null;
  freezingLevelM: number | null;
}

export interface DailySummary {
  /** Local calendar date, YYYY-MM-DD. */
  date: string;
  snowDayCm: number;
  snowNightCm: number;
  snowTotalCm: number;
  highC: number | null;
  lowC: number | null;
  windKmh: number | null;
  windDir: string | null;
  condition: string;
  /** Min–max of the individual models' totals (Phase 3). */
  spreadCm?: [number, number];
}

export interface ModelSeries {
  model: string;
  hourly: HourlyPoint[];
}

export interface ResortForecast {
  resortId: string;
  /** True for placeholder data; the UI must then show a "sample" label (§11 rule 3). */
  isSample: boolean;
  updatedAt: string;
  next24hCm: number;
  next5dCm: number;
  baseDepthCm: number | null;
  summitTempC: number | null;
  daily: DailySummary[];
  summitHourly?: HourlyPoint[];
  baseHourly?: HourlyPoint[];
  models?: ModelSeries[];
}

export type MapLayerId = "radar" | "snowfall" | "temperature" | "snowDepth";
