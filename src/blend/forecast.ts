/** Turn Open-Meteo data for a resort's summit + base points into the app's ResortForecast. */
import type { Resort, ResortForecast } from "../types/forecast";
import { blendPoint, hourAt, sumSnow, type WeightConfig } from "./blend";
import { summarizeDays } from "./daily";
import type { PointData } from "./openMeteo";
import weights from "./weights.json";

export const DEFAULT_WEIGHTS = weights as unknown as WeightConfig;

const H = 3_600_000;

export interface ForecastMeta {
  fetchedAt: number;
  stale: boolean;
}

export function buildResortForecast(
  resort: Resort,
  summit: PointData,
  base: PointData,
  nowMs: number,
  meta: ForecastMeta,
  cfg: WeightConfig = DEFAULT_WEIGHTS,
): ResortForecast {
  const top = blendPoint(summit, cfg, nowMs);
  const bottom = blendPoint(base, cfg, nowMs);
  const daily = summarizeDays(top, resort.timezone, nowMs);
  const nowTop = hourAt(top.hourly, nowMs);
  const nowBottom = hourAt(bottom.hourly, nowMs);

  return {
    resortId: resort.id,
    isSample: false,
    updatedAt: new Date(meta.fetchedAt).toISOString(),
    stale: meta.stale,
    next24hCm: Math.round(sumSnow(top.hourly, nowMs, nowMs + 24 * H)),
    next72hCm: Math.round(sumSnow(top.hourly, nowMs, nowMs + 72 * H)),
    next5dCm: Math.round(sumSnow(top.hourly, nowMs, nowMs + 120 * H)),
    // Modelled snow on the ground at the base point. Models are rough here: no avalanche control,
    // grooming or wind loading. The resort's own report (§3.10) would be better.
    baseDepthCm: nowBottom?.snowDepthM == null ? null : Math.round(nowBottom.snowDepthM * 100),
    summitTempC: nowTop?.temperatureC ?? null,
    daily,
    summitHourly: top.hourly,
    baseHourly: bottom.hourly,
  };
}
