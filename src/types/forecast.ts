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
  /** Min–max of the individual models' totals (§6.6). */
  spreadCm?: [number, number];
  /** §6.6 confidence from the model spread. */
  confidence?: "high" | "medium" | "low" | null;
  /** Each model's own numbers for the day, for the model breakdown view (null: model doesn't cover the day). */
  modelTotals?: Array<{
    model: string;
    name: string;
    totalCm: number | null;
    highC?: number | null;
    lowC?: number | null;
    windKmh?: number | null;
    depthCm?: number | null;
  }>;
  /** Low–high across the models (§6.6 spread), for the 7-day outlook. Absent with < 2 models. */
  highRangeC?: [number, number];
  lowRangeC?: [number, number];
  windRangeKmh?: [number, number];
  /** Modelled snow on the ground at the end of the forecast day (06:00 next morning), and its range. */
  depthCm?: number | null;
  depthRangeCm?: [number, number];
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
  /** True when the network failed and this came from an expired cache (§7). */
  stale?: boolean;
  /** All snow numbers are at the summit point unless named otherwise. */
  next24hCm: number;
  next72hCm?: number;
  next5dCm: number;
  baseDepthCm: number | null;
  summitTempC: number | null;
  /** Unrounded next-24 h blend (cm) and each model's own total, for the verification log (§6.7). */
  next24hExactCm?: number;
  next24hModelCm?: Record<string, number | null>;
  daily: DailySummary[];
  summitHourly?: HourlyPoint[];
  baseHourly?: HourlyPoint[];
  models?: ModelSeries[];
}

export type MapLayerId = "radar" | "snowfall" | "temperature" | "snowDepth";
