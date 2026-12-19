/**
 * SAMPLE data for Phase 1 only. Every object returned here has `isSample: true`, and the UI
 * labels it "sample" (PROMPT.md §11 rule 3). Phase 3 replaces this with the live blend.
 */
import type { DailySummary, ResortForecast } from "../types/forecast";

interface SampleSpec {
  next24h: number;
  next5d: number;
  base: number;
  summitT: number;
  /** 7 daily totals starting today. */
  days: number[];
}

const SPECS: Record<string, SampleSpec> = {
  revelstoke: { next24h: 22, next5d: 48, base: 210, summitT: -8, days: [22, 11, 3, 0, 5, 9, 15] },
  "lake-louise": { next24h: 18, next5d: 41, base: 182, summitT: -11, days: [18, 9, 2, 0, 4, 8, 14] },
  "kicking-horse": { next24h: 15, next5d: 33, base: 165, summitT: -10, days: [15, 8, 2, 0, 3, 7, 12] },
  "whistler-blackcomb": { next24h: 9, next5d: 26, base: 240, summitT: -4, days: [9, 6, 4, 1, 3, 6, 8] },
  fernie: { next24h: 6, next5d: 19, base: 150, summitT: -7, days: [6, 5, 2, 0, 3, 5, 7] },
  "sunshine-village": { next24h: 14, next5d: 35, base: 170, summitT: -12, days: [14, 8, 2, 0, 4, 7, 11] },
};

const FALLBACK: SampleSpec = { next24h: 0, next5d: 0, base: 0, summitT: -5, days: [0, 0, 0, 0, 0, 0, 0] };

const CONDITIONS = (cm: number) =>
  cm >= 15 ? "Heavy snow" : cm >= 5 ? "Snow showers" : cm >= 1 ? "Flurries, clearing" : "Clearing";
const WIND_DIRS = ["W", "W", "NW", "NW", "SW", "W", "W"];

function isoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function sampleForecast(resortId: string, today = new Date()): ResortForecast {
  const s = SPECS[resortId] ?? FALLBACK;
  const daily: DailySummary[] = s.days.map((total, i) => {
    const d = new Date(today);
    d.setDate(today.getDate() + i);
    const night = Math.round(total * 0.6);
    return {
      date: isoDate(d),
      snowTotalCm: total,
      snowNightCm: night,
      snowDayCm: total - night,
      highC: s.summitT + 3 - i,
      lowC: s.summitT - 3 - i * 2,
      windKmh: [35, 25, 15, 20, 30, 40, 35][i],
      windDir: WIND_DIRS[i],
      condition: CONDITIONS(total),
    };
  });
  return {
    resortId,
    isSample: true,
    updatedAt: today.toISOString(),
    next24hCm: s.next24h,
    next5dCm: s.next5d,
    baseDepthCm: s.base,
    summitTempC: s.summitT,
    daily,
  };
}
