/**
 * The blend (PROMPT.md §6): lead-time weights with smoothing and renormalization, "blend the water,
 * not the snow", precip type from temperature + freezing level, and a temperature-based
 * snow-to-liquid ratio. Pure functions only; tested in blend.test.ts.
 */
import type { HourlyPoint, PrecipType } from "../types/forecast";
import { MODELS, type HourlyVariable, type ModelId } from "./models";
import type { PointData, Series } from "./openMeteo";

export type Weights = Partial<Record<ModelId, number>>;

export interface WeightConfig {
  smoothingHours: number;
  segments: Array<{ untilHours: number; weights: Weights }>;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

function lerpWeights(a: Weights, b: Weights, t: number): Weights {
  const out: Weights = {};
  for (const m of new Set([...Object.keys(a), ...Object.keys(b)]) as Set<ModelId>) {
    out[m] = (a[m] ?? 0) * (1 - t) + (b[m] ?? 0) * t;
  }
  return out;
}

/**
 * §6.2: weights for a lead time in hours. Inside ±smoothingHours of a segment boundary the two
 * neighbouring segments are blended linearly, so nothing jumps at hour 48 or 120.
 */
export function leadWeights(cfg: WeightConfig, leadHours: number): Weights {
  const { segments: segs, smoothingHours: s } = cfg;
  for (let k = 0; k < segs.length - 1; k++) {
    const b = segs[k].untilHours;
    if (s > 0 && leadHours >= b - s && leadHours <= b + s) {
      return lerpWeights(segs[k].weights, segs[k + 1].weights, (leadHours - (b - s)) / (2 * s));
    }
  }
  const seg = segs.find((x) => leadHours < x.untilHours) ?? segs[segs.length - 1];
  return { ...seg.weights };
}

/**
 * Weighted mean over models that have a value; weights are renormalized over those models (§6.2).
 * If no weighted model has a value but unweighted ones do, falls back to their plain mean rather
 * than showing nothing.
 */
export function weightedMean(values: Partial<Record<ModelId, number | null | undefined>>, weights: Weights): number | null {
  let sum = 0;
  let wsum = 0;
  const fallback: number[] = [];
  for (const m of Object.keys(values) as ModelId[]) {
    const v = values[m];
    if (v === null || v === undefined || Number.isNaN(v)) continue;
    fallback.push(v);
    const w = weights[m] ?? 0;
    if (w > 0) {
      sum += v * w;
      wsum += w;
    }
  }
  if (wsum > 0) return sum / wsum;
  return fallback.length ? fallback.reduce((a, b) => a + b, 0) / fallback.length : null;
}

/** §6.3: wind direction by weighted vector average of u/v (meteorological "from" degrees). */
export function weightedDirection(
  dirs: Partial<Record<ModelId, number | null | undefined>>,
  speeds: Partial<Record<ModelId, number | null | undefined>>,
  weights: Weights,
): number | null {
  let u = 0;
  let v = 0;
  let wsum = 0;
  for (const m of Object.keys(dirs) as ModelId[]) {
    const d = dirs[m];
    const w = weights[m] ?? 0;
    if (d === null || d === undefined || w <= 0) continue;
    const s = speeds[m] ?? 1;
    const rad = (d * Math.PI) / 180;
    u += -s * Math.sin(rad) * w;
    v += -s * Math.cos(rad) * w;
    wsum += w;
  }
  if (wsum === 0 || (u === 0 && v === 0)) return null;
  return ((Math.atan2(-u, -v) * 180) / Math.PI + 360) % 360;
}

/**
 * §6.4: fraction of precipitation falling as snow at elevation z.
 * Snow if T ≤ 0.5 °C and z ≥ FL − 100 m; rain if T ≥ 2.5 °C or z < FL − 400 m; linear ramp between.
 * Without a freezing level, temperature alone decides.
 */
export function snowFraction(tempC: number, freezingLevelM: number | null, elevationM: number): number {
  const fT = clamp01((2.5 - tempC) / (2.5 - 0.5));
  if (freezingLevelM === null) return fT;
  const fZ = clamp01((elevationM - (freezingLevelM - 400)) / 300);
  return Math.min(fT, fZ);
}

/** §6.5 table: [°C, snow:liquid ratio], warm → cold. */
export const SLR_TABLE: Array<[number, number]> = [
  [1, 6],
  [0, 8],
  [-3, 10],
  [-6, 13],
  [-10, 16],
  [-14, 18],
  [-18, 15],
];

/**
 * §6.5: snow-to-liquid ratio, interpolated linearly in the table. With `windAdjust`, applies the
 * optional refinement: +1.5 in light wind (< 15 km/h), −2 when gusts > 50 km/h (wind-packed snow).
 */
export function snowLiquidRatio(tempC: number, windKmh?: number | null, gustKmh?: number | null, windAdjust = true): number {
  let r: number;
  if (tempC >= SLR_TABLE[0][0]) r = SLR_TABLE[0][1];
  else if (tempC <= SLR_TABLE[SLR_TABLE.length - 1][0]) r = SLR_TABLE[SLR_TABLE.length - 1][1];
  else {
    r = SLR_TABLE[0][1];
    for (let i = 0; i < SLR_TABLE.length - 1; i++) {
      const [t0, r0] = SLR_TABLE[i];
      const [t1, r1] = SLR_TABLE[i + 1];
      if (tempC <= t0 && tempC >= t1) {
        r = r0 + ((tempC - t0) / (t1 - t0)) * (r1 - r0);
        break;
      }
    }
  }
  if (windAdjust) {
    if (gustKmh != null && gustKmh > 50) r -= 2;
    else if (windKmh != null && windKmh < 15) r += 1.5;
  }
  return Math.max(r, 1);
}

/** §6.5: snowfall (cm) for one hour = precip_mm × snow_fraction × SLR / 10. */
export function hourlySnowCm(precipMm: number, snowFrac: number, slr: number): number {
  return (precipMm * snowFrac * slr) / 10;
}

export function precipTypeOf(precipMm: number | null, snowFrac: number | null): PrecipType {
  if (precipMm === null || precipMm < 0.05 || snowFrac === null) return "none";
  if (snowFrac >= 0.95) return "snow";
  if (snowFrac <= 0.05) return "rain";
  return "mix";
}

export interface BlendedHour extends HourlyPoint {
  /** Epoch ms at the end of the hour. */
  t: number;
  cloudCover: number | null;
  snowDepthM: number | null;
  /** Liquid that fell as rain (mm). */
  rainMm: number;
}

/** One model's own hourly values, for the low–high ranges in the 7-day outlook. */
export interface ModelHourly {
  tempC: Series;
  windKmh: Series;
  snowDepthM: Series;
}

export interface BlendedPoint {
  elevationM: number;
  hourly: BlendedHour[];
  /** Each model's own snowfall per hour (cm), using the same SLR logic (§6.6 model spread). */
  modelSnow: Partial<Record<ModelId, Series>>;
  /** Each model's own temperature, wind and snow depth per hour (raw, not blended). */
  modelHourly: Partial<Record<ModelId, ModelHourly>>;
}

function valuesAt(data: PointData, v: HourlyVariable, i: number) {
  const out: Partial<Record<ModelId, number | null>> = {};
  for (const m of MODELS) {
    const s = data.models[m]?.[v];
    if (s) out[m] = s[i] ?? null;
  }
  return out;
}

/** Blend every hour of one forecast point (summit or base). */
export function blendPoint(data: PointData, cfg: WeightConfig, nowMs: number, opts: { windAdjust?: boolean } = {}): BlendedPoint {
  const z = data.elevationM;
  const windAdjust = opts.windAdjust ?? true;
  const modelSnow: Partial<Record<ModelId, Series>> = {};
  for (const m of MODELS) if (data.models[m]?.precipitation) modelSnow[m] = [];
  const modelHourly: Partial<Record<ModelId, ModelHourly>> = {};
  for (const m of MODELS) {
    const d = data.models[m];
    if (!d) continue;
    const n = data.times.length;
    const pick = (v: HourlyVariable): Series => d[v] ?? new Array<number | null>(n).fill(null);
    // Snow depth is filled per hour below, after dropping false zeros (`plausibleDepths`).
    modelHourly[m] = { tempC: pick("temperature_2m"), windKmh: pick("wind_speed_10m"), snowDepthM: [] };
  }

  const hourly = data.times.map((t, i): BlendedHour => {
    const w = leadWeights(cfg, (t - nowMs) / 3_600_000);
    const temps = valuesAt(data, "temperature_2m", i);
    const precips = valuesAt(data, "precipitation", i);
    const fls = valuesAt(data, "freezing_level_height", i);
    const winds = valuesAt(data, "wind_speed_10m", i);
    const gusts = valuesAt(data, "wind_gusts_10m", i);
    const depths = plausibleDepths(valuesAt(data, "snow_depth", i));
    for (const m of Object.keys(modelHourly) as ModelId[]) modelHourly[m]!.snowDepthM.push(depths[m] ?? null);

    const T = weightedMean(temps, w);
    const P = weightedMean(precips, w);
    const FL = weightedMean(fls, w);
    const wind = weightedMean(winds, w);
    const gust = weightedMean(gusts, w);

    const frac = T === null ? null : snowFraction(T, FL, z);
    const slr = T === null ? null : snowLiquidRatio(T, wind, gust, windAdjust);
    const snow = P !== null && frac !== null && slr !== null ? hourlySnowCm(P, frac, slr) : null;

    // Per-model snow, each with its own temperature / freezing level (falling back to the blend's).
    for (const m of Object.keys(modelSnow) as ModelId[]) {
      const p = precips[m];
      const tm = temps[m] ?? T;
      if (p === null || p === undefined || tm === null || tm === undefined) {
        modelSnow[m]!.push(null);
        continue;
      }
      const fm = snowFraction(tm, fls[m] ?? FL, z);
      modelSnow[m]!.push(hourlySnowCm(p, fm, snowLiquidRatio(tm, winds[m] ?? wind, gusts[m] ?? gust, windAdjust)));
    }

    return {
      t,
      time: new Date(t).toISOString(),
      temperatureC: T,
      precipMm: P,
      snowCm: snow,
      precipType: precipTypeOf(P, frac),
      windKmh: wind,
      gustKmh: gust,
      windDirDeg: weightedDirection(valuesAt(data, "wind_direction_10m", i), winds, w),
      freezingLevelM: FL,
      cloudCover: weightedMean(valuesAt(data, "cloud_cover", i), w),
      snowDepthM: weightedMean(depths, w),
      rainMm: P !== null && frac !== null ? P * (1 - frac) : 0,
    };
  });

  return { elevationM: z, hourly, modelSnow, modelHourly };
}

/**
 * Drop a model's snow depth of exactly 0 when the other models agree there is snow on the ground
 * (median ≥ 10 cm). `gfs_seamless` is HRRR for its first ~48 h, and HRRR returns 0 depth over the
 * Canadian Rockies (seen at Lake Louise, 2026-12-19: 0 m while the other six models said 0.27–0.49 m),
 * which would drag the blend down and fake a "0" low guess.
 */
export function plausibleDepths(values: Partial<Record<ModelId, number | null>>): Partial<Record<ModelId, number | null>> {
  const out = { ...values };
  for (const m of Object.keys(values) as ModelId[]) {
    if (values[m] !== 0) continue;
    const others = (Object.keys(values) as ModelId[])
      .filter((k) => k !== m)
      .map((k) => values[k])
      .filter((v): v is number => v !== null && v !== undefined)
      .sort((a, b) => a - b);
    if (others.length >= 2 && others[Math.floor(others.length / 2)] >= 0.1) out[m] = null;
  }
  return out;
}

/** Sum of snow (cm) for hours ending in (fromMs, toMs]. */
export function sumSnow(hourly: BlendedHour[], fromMs: number, toMs: number): number {
  let s = 0;
  for (const h of hourly) if (h.t > fromMs && h.t <= toMs && h.snowCm !== null) s += h.snowCm;
  return s;
}

/** The hour whose period contains `ms` (the first hour ending at or after it). */
export function hourAt<T extends { t: number }>(hourly: T[], ms: number): T | undefined {
  return hourly.find((h) => h.t >= ms) ?? hourly[hourly.length - 1];
}
