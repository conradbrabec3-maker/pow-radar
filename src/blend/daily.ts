/**
 * Daily summaries (PROMPT.md §6.6), computed in each resort's own time zone.
 *
 * A forecast day D runs 06:00 D → 06:00 D+1 local: "day" is 06–18, "night" is the 18–06 that follows.
 * Hourly values describe the hour ENDING at their timestamp, so each hour is classified by its
 * midpoint (end − 30 min).
 */
import type { DailySummary } from "../types/forecast";
import { MODEL_NAMES, type ModelId } from "./models";
import type { BlendedHour, BlendedPoint } from "./blend";

const formatters = new Map<string, Intl.DateTimeFormat>();

/** Local calendar date (YYYY-MM-DD) and hour (0–23) of an instant in a time zone. */
export function localParts(ms: number, timeZone: string): { date: string; hour: number } {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(timeZone, f);
  }
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24 };
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export type DayPart = "day" | "night";

/** Which forecast day and part an hour (given by its END time) belongs to. */
export function classifyHour(endMs: number, timeZone: string): { date: string; part: DayPart } {
  const { date, hour } = localParts(endMs - 30 * 60_000, timeZone);
  if (hour < 6) return { date: addDays(date, -1), part: "night" };
  return { date, part: hour < 18 ? "day" : "night" };
}

const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
export function compass(deg: number | null): string | null {
  return deg === null ? null : COMPASS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

export type Confidence = "high" | "medium" | "low";

/** §6.6: "High" when the model range is ≤ 30 % of the blend, "Low" when > 70 %. */
export function confidenceOf(blendCm: number, minCm: number, maxCm: number): Confidence {
  const range = maxCm - minCm;
  // For tiny amounts a percentage is meaningless: a 0–2 cm spread is still a confident "not much".
  if (blendCm < 2) return range <= 2 ? "high" : range <= 5 ? "medium" : "low";
  const ratio = range / blendCm;
  return ratio <= 0.3 ? "high" : ratio > 0.7 ? "low" : "medium";
}

/** §6.6 condition text from totals, precip type and cloud trend. */
export function conditionText(snowCm: number, rainMm: number, cloudEarly: number | null, cloudLate: number | null): string {
  const clearing = cloudEarly !== null && cloudLate !== null && cloudLate < cloudEarly - 20;
  if (rainMm >= 1 && snowCm >= 1) return "Snow/rain mix";
  if (rainMm >= 2) return "Rain";
  if (snowCm >= 15) return "Heavy snow";
  if (snowCm >= 5) return clearing ? "Snow showers, clearing" : "Snow showers";
  if (snowCm >= 1) return clearing ? "Flurries, clearing" : "Flurries";
  if (clearing) return "Clearing";
  const cloud = cloudLate ?? cloudEarly;
  if (cloud === null) return "Dry";
  if (cloud < 30) return "Sunny";
  if (cloud > 70) return "Cloudy";
  return "Sun and cloud";
}

export interface ModelDayTotal {
  model: ModelId;
  name: string;
  /** Null when the model doesn't cover (most of) the day. */
  totalCm: number | null;
  highC: number | null;
  lowC: number | null;
  /** Mean daytime (06–18) wind. */
  windKmh: number | null;
  /** Snow on the ground at the end of the forecast day. */
  depthCm: number | null;
}

export interface DailyDetail extends DailySummary {
  confidence: Confidence | null;
  rainMm: number;
  modelTotals: ModelDayTotal[];
}

interface Acc {
  hours: number;
  day: number;
  night: number;
  rain: number;
  temps: number[];
  dayWind: number[];
  dayDir: Array<{ d: number; s: number }>;
  cloudEarly: number[];
  cloudLate: number[];
  dayHours: number;
  depthM: number | null;
  model: Partial<Record<ModelId, ModelAcc>>;
}

interface ModelAcc {
  sum: number;
  n: number;
  temps: number[];
  dayWind: number[];
  /** Snow depth at the latest hour of the day seen so far, and whether that hour had a value. */
  depthM: number | null;
}

/** [min, max] of the values, or undefined with fewer than 2 (one model is not a range). */
export function rangeOf(xs: Array<number | null | undefined>): [number, number] | undefined {
  const v = xs.filter((x): x is number => x !== null && x !== undefined && !Number.isNaN(x));
  return v.length >= 2 ? [Math.min(...v), Math.max(...v)] : undefined;
}

function mean(xs: number[]): number | null {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

function vectorMeanDir(xs: Array<{ d: number; s: number }>): number | null {
  let u = 0;
  let v = 0;
  for (const { d, s } of xs) {
    const r = (d * Math.PI) / 180;
    u += -s * Math.sin(r);
    v += -s * Math.cos(r);
  }
  if (!xs.length || (u === 0 && v === 0)) return null;
  return ((Math.atan2(-u, -v) * 180) / Math.PI + 360) % 360;
}

/**
 * Summarize a blended point into forecast days, starting with the local date of `nowMs`.
 * Days with fewer than 20 hours of data (the tail of the forecast) are dropped.
 */
export function summarizeDays(point: BlendedPoint, timeZone: string, nowMs: number, maxDays = 10): DailyDetail[] {
  const today = localParts(nowMs, timeZone).date;
  const acc = new Map<string, Acc>();

  point.hourly.forEach((h: BlendedHour, i) => {
    const { date, part } = classifyHour(h.t, timeZone);
    if (date < today) return;
    let a = acc.get(date);
    if (!a) {
      a = { hours: 0, day: 0, night: 0, rain: 0, temps: [], dayWind: [], dayDir: [], cloudEarly: [], cloudLate: [], dayHours: 0, depthM: null, model: {} };
      acc.set(date, a);
    }
    a.hours++;
    const snow = h.snowCm ?? 0;
    if (part === "day") a.day += snow;
    else a.night += snow;
    a.rain += h.rainMm;
    if (h.temperatureC !== null) a.temps.push(h.temperatureC);
    a.depthM = h.snowDepthM;
    if (part === "day") {
      a.dayHours++;
      if (h.windKmh !== null) a.dayWind.push(h.windKmh);
      if (h.windDirDeg !== null) a.dayDir.push({ d: h.windDirDeg, s: h.windKmh ?? 1 });
    }
    if (h.cloudCover !== null) (a.hours <= 12 ? a.cloudEarly : a.cloudLate).push(h.cloudCover);
    const models = new Set([...Object.keys(point.modelSnow), ...Object.keys(point.modelHourly ?? {})]) as Set<ModelId>;
    for (const m of models) {
      const mm = (a.model[m] ??= { sum: 0, n: 0, temps: [], dayWind: [], depthM: null });
      const v = point.modelSnow[m]?.[i];
      if (v !== null && v !== undefined) {
        mm.sum += v;
        mm.n++;
      }
      const mh = point.modelHourly?.[m];
      if (!mh) continue;
      const t = mh.tempC[i];
      if (t !== null && t !== undefined) mm.temps.push(t);
      const w = mh.windKmh[i];
      if (part === "day" && w !== null && w !== undefined) mm.dayWind.push(w);
      mm.depthM = mh.snowDepthM[i] ?? null;
    }
  });

  const out: DailyDetail[] = [];
  for (const [date, a] of [...acc.entries()].sort(([x], [y]) => (x < y ? -1 : 1))) {
    if (a.hours < 20) continue;
    const day = Math.round(a.day);
    const night = Math.round(a.night);
    const total = day + night;
    const modelTotals: ModelDayTotal[] = (Object.keys(a.model) as ModelId[]).map((m) => {
      const mm = a.model[m]!;
      // A model that ends part-way through the day would under-count it (or miss the coldest
      // hours); leave it out of that number.
      const covers = mm.temps.length >= a.hours * 0.9;
      return {
        model: m,
        name: MODEL_NAMES[m],
        totalCm: mm.n >= a.hours * 0.9 ? Math.round(mm.sum) : null,
        highC: covers ? Math.max(...mm.temps) : null,
        lowC: covers ? Math.min(...mm.temps) : null,
        windKmh: a.dayHours && mm.dayWind.length >= a.dayHours * 0.9 ? Math.round(mean(mm.dayWind)!) : null,
        depthCm: covers && mm.depthM !== null ? Math.round(mm.depthM * 100) : null,
      };
    });
    const valid = modelTotals.map((x) => x.totalCm).filter((x): x is number => x !== null);
    const spread: [number, number] | undefined = valid.length ? [Math.min(...valid), Math.max(...valid)] : undefined;
    const windDir = vectorMeanDir(a.dayDir);
    out.push({
      date,
      snowDayCm: day,
      snowNightCm: night,
      snowTotalCm: total,
      highC: a.temps.length ? Math.max(...a.temps) : null,
      lowC: a.temps.length ? Math.min(...a.temps) : null,
      windKmh: a.dayWind.length ? Math.round(mean(a.dayWind)!) : null,
      windDir: compass(windDir),
      condition: conditionText(a.day + a.night, a.rain, mean(a.cloudEarly), mean(a.cloudLate)),
      spreadCm: spread,
      confidence: spread && valid.length >= 2 ? confidenceOf(a.day + a.night, spread[0], spread[1]) : null,
      highRangeC: rangeOf(modelTotals.map((x) => x.highC)),
      lowRangeC: rangeOf(modelTotals.map((x) => x.lowC)),
      windRangeKmh: rangeOf(modelTotals.map((x) => x.windKmh)),
      depthCm: a.depthM === null ? null : Math.round(a.depthM * 100),
      depthRangeCm: rangeOf(modelTotals.map((x) => x.depthCm)),
      rainMm: a.rain,
      modelTotals,
    });
    if (out.length >= maxDays) break;
  }
  return out;
}

export interface WeekSummary {
  days: number;
  totalCm: number;
  /** Low–high of the models that cover every one of those days. */
  rangeCm?: [number, number];
}

/** Snow total over the first `n` forecast days, with the range of the models' own totals. */
export function weekSummary(days: DailySummary[], n = 7): WeekSummary {
  const week = days.slice(0, n);
  const totals = new Map<string, number | null>();
  for (const d of week) {
    for (const m of d.modelTotals ?? []) {
      const prev = totals.has(m.model) ? totals.get(m.model)! : 0;
      totals.set(m.model, prev === null || m.totalCm === null ? null : prev + m.totalCm);
    }
  }
  // A model missing from any day can't give a week total.
  for (const m of totals.keys()) if (week.some((d) => !d.modelTotals?.some((x) => x.model === m))) totals.set(m, null);
  return {
    days: week.length,
    totalCm: week.reduce((s, d) => s + d.snowTotalCm, 0),
    rangeCm: rangeOf([...totals.values()]),
  };
}
