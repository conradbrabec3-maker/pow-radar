/**
 * Forecast radar: after the observed radar and its ~70-min nowcast, the timeline continues with the
 * model blend's precipitation, drawn in the radar palette by the `powradar-grid` protocol
 * (`layer=precip`, grid/protocol.ts). Real radar can't see ahead; these frames are a model forecast
 * and are labelled as such everywhere they show.
 *
 * Uses the same Open-Meteo grid blocks as the forecast map layers (8 days, cached 3 h), so it costs
 * no extra API calls.
 */
import type { RadarFrame } from "./geomet";

const HOUR = 3_600_000;

export interface ForecastFrameOptions {
  /** Hourly frames up to this many hours ahead of now. */
  hourlyHours?: number;
  /** Then one frame every this many hours (on UTC multiples, so frames stay cacheable)... */
  stepHours?: number;
  /** ...up to this many hours ahead. */
  maxHours?: number;
}

/** Valid times (end of each hour, epoch ms) for forecast frames after `afterMs`. Pure; tested. */
export function forecastFrameTimes(afterMs: number, nowMs: number, opts: ForecastFrameOptions = {}): number[] {
  const hourly = (opts.hourlyHours ?? 48) * HOUR;
  const step = (opts.stepHours ?? 3) * HOUR;
  const end = nowMs + (opts.maxHours ?? 168) * HOUR;
  const out: number[] = [];
  for (let t = Math.floor(afterMs / HOUR) * HOUR + HOUR; t <= end; t += HOUR) {
    if (t - nowMs <= hourly || t % step === 0) out.push(t);
  }
  return out;
}

/** RadarFrames for the times, with offsets relative to the latest observed radar frame. */
export function buildForecastFrames(times: number[], latestObservedMs: number): RadarFrame[] {
  return times.map((t) => ({
    key: `forecast-${t}`,
    kind: "forecast",
    time: t,
    offsetMin: Math.round((t - latestObservedMs) / 60_000),
    tiles: `powradar-grid://{z}/{x}/{y}?layer=precip&at=${t}`,
  }));
}
