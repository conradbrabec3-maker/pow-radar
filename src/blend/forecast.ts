/** Turn Open-Meteo data for a resort's summit + base points into the app's ResortForecast. */
import type { Resort, ResortForecast } from "../types/forecast";
import { blendPoint, hourAt, sumSnow, type BlendedPoint, type WeightConfig } from "./blend";
import { MODELS } from "./models";
import { summarizeDays } from "./daily";
import type { PointData } from "./openMeteo";
import weights from "./weights.json";

export const DEFAULT_WEIGHTS = weights as unknown as WeightConfig;

const H = 3_600_000;

/**
 * Each model's own snowfall (cm) over hours ending in (fromMs, toMs], or null if it doesn't cover
 * at least 90 % of those hours (e.g. HRDPS beyond ~2 days). For the verification log (§6.7).
 */
export function modelTotals(p: BlendedPoint, times: number[], fromMs: number, toMs: number): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  const idx = times.flatMap((t, i) => (t > fromMs && t <= toMs ? [i] : []));
  for (const m of MODELS) {
    const s = p.modelSnow[m];
    if (!s || idx.length === 0) continue;
    const vals = idx.map((i) => s[i]).filter((v): v is number => v !== null && v !== undefined);
    out[m] = vals.length >= 0.9 * idx.length ? Math.round(vals.reduce((a, b) => a + b, 0) * 10) / 10 : null;
  }
  return out;
}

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
    next24hExactCm: Math.round(sumSnow(top.hourly, nowMs, nowMs + 24 * H) * 10) / 10,
    next24hModelCm: modelTotals(top, summit.times, nowMs, nowMs + 24 * H),
    daily,
    summitHourly: top.hourly,
    baseHourly: bottom.hourly,
  };
}
