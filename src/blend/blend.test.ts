/// <reference types="node" />
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  blendPoint,
  hourlySnowCm,
  plausibleDepths,
  leadWeights,
  precipTypeOf,
  snowFraction,
  snowLiquidRatio,
  sumSnow,
  weightedDirection,
  weightedMean,
  type WeightConfig,
} from "./blend";
import { addDays, classifyHour, compass, conditionText, confidenceOf, localParts, rangeOf, summarizeDays, weekSummary } from "./daily";
import { buildResortForecast, DEFAULT_WEIGHTS } from "./forecast";
import { forecastUrl, parseForecastResponse, parseLocalTime, type PointData } from "./openMeteo";
import type { Resort } from "../types/forecast";

const H = 3_600_000;

// ---------- §6.2 weights ----------
describe("weightedMean (renormalization)", () => {
  const w = { gem_hrdps_continental: 0.4, ecmwf_ifs: 0.2, gfs_seamless: 0.1 };
  it("is the plain weighted mean when every model is present", () => {
    expect(weightedMean({ gem_hrdps_continental: 10, ecmwf_ifs: 4, gfs_seamless: 1 }, w)).toBeCloseTo((4 + 0.8 + 0.1) / 0.7);
  });
  it("renormalizes over the models that have a value", () => {
    // HRDPS missing: ECMWF and GFS share the weight 2:1.
    expect(weightedMean({ gem_hrdps_continental: null, ecmwf_ifs: 3, gfs_seamless: 6 }, w)).toBeCloseTo(4);
    expect(weightedMean({ ecmwf_ifs: 3 }, w)).toBeCloseTo(3);
  });
  it("ignores unweighted models while weighted ones exist, and falls back to them otherwise", () => {
    expect(weightedMean({ ecmwf_ifs: 3, gem_global: 100 }, w)).toBeCloseTo(3);
    expect(weightedMean({ gem_global: 5, icon_seamless: 7 }, w)).toBe(6);
  });
  it("returns null with no data", () => {
    expect(weightedMean({ ecmwf_ifs: null }, w)).toBeNull();
    expect(weightedMean({}, w)).toBeNull();
  });
});

describe("leadWeights (transition smoothing)", () => {
  const cfg = DEFAULT_WEIGHTS;
  it("uses the segment tables away from boundaries", () => {
    expect(leadWeights(cfg, 10).gem_hrdps_continental).toBe(0.2);
    expect(leadWeights(cfg, 80).ecmwf_ifs).toBe(0.35);
    expect(leadWeights(cfg, 200).icon_seamless).toBe(0.3);
    expect(leadWeights(cfg, 200).gem_global ?? 0).toBe(0);
    expect(leadWeights(cfg, -5).gem_hrdps_west).toBe(0.2); // past hours use the first segment
  });
  it("ramps linearly across ±6 h around hour 48", () => {
    expect(leadWeights(cfg, 42).gem_hrdps_continental).toBeCloseTo(0.2);
    expect(leadWeights(cfg, 48).gem_hrdps_continental).toBeCloseTo(0.1);
    expect(leadWeights(cfg, 48).ecmwf_ifs).toBeCloseTo((0.2 + 0.35) / 2);
    expect(leadWeights(cfg, 54).gem_hrdps_continental ?? 0).toBeCloseTo(0);
  });
  it("never jumps: neighbouring hours differ by at most one ramp step", () => {
    for (let h = 0; h < 239; h++) {
      const a = leadWeights(cfg, h);
      const b = leadWeights(cfg, h + 1);
      for (const m of new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof typeof a>) {
        expect(Math.abs((a[m] ?? 0) - (b[m] ?? 0))).toBeLessThanOrEqual(0.4 / 12 + 1e-9);
      }
    }
  });
  it("works with smoothing turned off", () => {
    const sharp: WeightConfig = { ...cfg, smoothingHours: 0 };
    expect(leadWeights(sharp, 47.9).gem_hrdps_continental).toBe(0.2);
    expect(leadWeights(sharp, 48).gem_hrdps_continental ?? 0).toBe(0);
  });
});

describe("weightedDirection", () => {
  it("averages across north without landing on south", () => {
    const d = weightedDirection({ ecmwf_ifs: 350, gfs_seamless: 10 }, { ecmwf_ifs: 10, gfs_seamless: 10 }, { ecmwf_ifs: 1, gfs_seamless: 1 })!;
    expect(Math.min(d, 360 - d)).toBeLessThan(1e-6);
  });
  it("weights by speed and weight", () => {
    const d = weightedDirection({ ecmwf_ifs: 270, gfs_seamless: 180 }, { ecmwf_ifs: 30, gfs_seamless: 1 }, { ecmwf_ifs: 1, gfs_seamless: 1 })!;
    expect(d).toBeGreaterThan(260);
    expect(d).toBeLessThan(270);
  });
});

// ---------- §6.4 precip type ----------
describe("snowFraction (precip-type ramp)", () => {
  it("is all snow when cold and well above the freezing level", () => {
    expect(snowFraction(-5, 1200, 2600)).toBe(1);
    expect(snowFraction(0.5, 2000, 1900)).toBe(1); // exactly at both thresholds
  });
  it("is all rain when warm or far below the freezing level", () => {
    expect(snowFraction(2.5, null, 1000)).toBe(0);
    expect(snowFraction(-1, 2000, 1599)).toBe(0); // z < FL − 400
  });
  it("ramps linearly in between, taking the more limiting factor", () => {
    expect(snowFraction(1.5, null, 1000)).toBeCloseTo(0.5);
    expect(snowFraction(-5, 2000, 1750)).toBeCloseTo(0.5); // z halfway between FL−400 and FL−100
    expect(snowFraction(1.5, 2000, 1750)).toBeCloseTo(0.5);
    expect(snowFraction(2, 2000, 1750)).toBeCloseTo(0.25);
  });
  it("labels hours", () => {
    expect(precipTypeOf(0, 1)).toBe("none");
    expect(precipTypeOf(1, 1)).toBe("snow");
    expect(precipTypeOf(1, 0.5)).toBe("mix");
    expect(precipTypeOf(1, 0)).toBe("rain");
  });
});

// ---------- §6.5 SLR ----------
describe("snowLiquidRatio", () => {
  const slr = (t: number) => snowLiquidRatio(t, null, null, false);
  it("hits the table points", () => {
    expect(slr(1)).toBe(6);
    expect(slr(0)).toBe(8);
    expect(slr(-3)).toBe(10);
    expect(slr(-6)).toBe(13);
    expect(slr(-10)).toBe(16);
    expect(slr(-14)).toBe(18);
    expect(slr(-18)).toBe(15);
  });
  it("interpolates and clamps", () => {
    expect(slr(-1.5)).toBeCloseTo(9);
    expect(slr(-12)).toBeCloseTo(17);
    expect(slr(-16)).toBeCloseTo(16.5); // very cold: ratio falls again
    expect(slr(5)).toBe(6);
    expect(slr(-30)).toBe(15);
  });
  it("applies the optional wind refinement", () => {
    expect(snowLiquidRatio(-3, 5, 10)).toBe(11.5);
    expect(snowLiquidRatio(-3, 40, 70)).toBe(8);
    expect(snowLiquidRatio(-3, 30, 40)).toBe(10);
  });
  it("converts water to snow", () => {
    expect(hourlySnowCm(2, 1, 10)).toBe(2); // 2 mm at 10:1 → 2 cm
    expect(hourlySnowCm(2, 0.5, 10)).toBe(1);
  });
});

// ---------- §6.6 days, time zones, totals ----------
describe("day/night splitting across time zones", () => {
  // Fixed-offset zones keep these tests independent of DST rule changes (in this machine's tz
  // database Alberta and BC are on permanent daylight time: Edmonton UTC−6, Vancouver UTC−7).
  // POSIX sign is inverted: "Etc/GMT+6" means UTC−6.
  const UTC_6 = "Etc/GMT+6";
  const UTC_8 = "Etc/GMT+8";
  const at = (iso: string) => Date.parse(iso);
  it("classifies hours by midpoint in local time", () => {
    // Hour ending 13:00Z covers 06:00–07:00 local → day.
    expect(classifyHour(at("2026-12-19T13:00:00Z"), UTC_6)).toEqual({ date: "2026-12-19", part: "day" });
    // Hour ending 12:00Z covers 05:00–06:00 local → night of the PREVIOUS day.
    expect(classifyHour(at("2026-12-19T12:00:00Z"), UTC_6)).toEqual({ date: "2026-12-18", part: "night" });
    // Hour ending 01:00Z Dec 20 = 18:00–19:00 local Dec 19 → night of Dec 19.
    expect(classifyHour(at("2026-12-20T01:00:00Z"), UTC_6)).toEqual({ date: "2026-12-19", part: "night" });
  });
  it("gives a different answer for the same instant two hours further west", () => {
    const t = at("2026-12-19T14:00:00Z");
    expect(classifyHour(t, UTC_6)).toEqual({ date: "2026-12-19", part: "day" });
    expect(classifyHour(t, UTC_8)).toEqual({ date: "2026-12-18", part: "night" });
  });
  it("uses whatever offset the system reports for real zones", () => {
    const t = at("2026-12-19T14:00:00Z");
    const hour = Number(
      new Intl.DateTimeFormat("en-CA", { timeZone: "America/Vancouver", hour: "2-digit", hourCycle: "h23" }).format(
        new Date(t - 30 * 60_000),
      ),
    );
    expect(classifyHour(t, "America/Vancouver").part).toBe(hour >= 6 && hour < 18 ? "day" : "night");
  });
  it("has helpers that behave", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(localParts(at("2026-12-19T07:30:00Z"), "UTC")).toEqual({ date: "2026-12-19", hour: 7 });
    expect(compass(0)).toBe("N");
    expect(compass(268)).toBe("W");
    expect(compass(337)).toBe("NW");
  });
});

/** Build a synthetic one-model point: 1 mm/h at −3 °C (10:1, no wind adjust → 1 cm/h minus wind tweak). */
function synthetic(startIso: string, hours: number, perHour: (i: number) => { p: number; t: number }): PointData {
  const start = Date.parse(startIso);
  const times = Array.from({ length: hours }, (_, i) => start + (i + 1) * H);
  const vals = times.map((_, i) => perHour(i));
  return {
    times,
    elevationM: 2600,
    models: {
      ecmwf_ifs: {
        precipitation: vals.map((v) => v.p),
        temperature_2m: vals.map((v) => v.t),
        wind_speed_10m: vals.map(() => 20),
        wind_gusts_10m: vals.map(() => 30),
        cloud_cover: vals.map(() => 90),
      },
    },
  };
}

describe("totals and daily summaries", () => {
  // 48 hours from 06:00 local (12:00Z) Dec 19 Edmonton, 1 mm/h at −3 °C → 1 cm every hour.
  const data = synthetic("2026-12-19T12:00:00Z", 48, () => ({ p: 1, t: -3 }));
  const now = Date.parse("2026-12-19T12:00:00Z");
  const point = blendPoint(data, DEFAULT_WEIGHTS, now);

  it("blends each hour into 1 cm of snow", () => {
    expect(point.hourly[0].snowCm).toBeCloseTo(1);
    expect(point.hourly[0].precipType).toBe("snow");
  });
  it("sums hours ending inside (from, to]", () => {
    expect(sumSnow(point.hourly, now, now + 24 * H)).toBeCloseTo(24);
    expect(sumSnow(point.hourly, now + 0.5 * H, now + 2 * H)).toBeCloseTo(2);
  });
  it("splits each forecast day 12 cm day / 12 cm night", () => {
    const days = summarizeDays(point, "Etc/GMT+6", now);
    expect(days.map((d) => d.date)).toEqual(["2026-12-19", "2026-12-20"]);
    expect(days[0]).toMatchObject({ snowDayCm: 12, snowNightCm: 12, snowTotalCm: 24, condition: "Heavy snow" });
    expect(days[0].modelTotals).toEqual([
      { model: "ecmwf_ifs", name: "ECMWF IFS", totalCm: 24, highC: -3, lowC: -3, windKmh: 20, depthCm: null },
    ]);
    // One model is not a range.
    expect(days[0].highRangeC).toBeUndefined();
  });
  it("drops days with too few hours", () => {
    const short = blendPoint(synthetic("2026-12-19T12:00:00Z", 30, () => ({ p: 0, t: -3 })), DEFAULT_WEIGHTS, now);
    expect(summarizeDays(short, "Etc/GMT+6", now)).toHaveLength(1);
  });
});

describe("condition and confidence", () => {
  it("picks condition text", () => {
    expect(conditionText(18, 0, 90, 90)).toBe("Heavy snow");
    expect(conditionText(8, 0, 90, 90)).toBe("Snow showers");
    expect(conditionText(2, 0, 90, 40)).toBe("Flurries, clearing");
    expect(conditionText(0, 0, 80, 20)).toBe("Clearing");
    expect(conditionText(0, 0, 10, 10)).toBe("Sunny");
    expect(conditionText(3, 2, 90, 90)).toBe("Snow/rain mix");
    expect(conditionText(0, 5, 90, 90)).toBe("Rain");
  });
  it("labels confidence from the spread", () => {
    expect(confidenceOf(20, 17, 23)).toBe("high"); // 30 %
    expect(confidenceOf(20, 10, 25)).toBe("low"); // 75 %
    expect(confidenceOf(20, 14, 24)).toBe("medium");
    expect(confidenceOf(0.5, 0, 1)).toBe("high");
  });
});

// ---------- Recorded real response ----------
describe("Open-Meteo fixture (Lake Louise, recorded 2026-12-19)", () => {
  const json = readFileSync(new URL("./__fixtures__/lake-louise-openmeteo.json", import.meta.url), "utf8");
  const [summit, base] = parseForecastResponse(json);
  const now = Date.parse("2026-12-19T20:00:00Z");
  const resort: Resort = {
    id: "lake-louise",
    name: "Lake Louise",
    region: "Banff National Park, AB",
    country: "CA",
    timezone: "America/Edmonton",
    base: { coord: [-116.1622, 51.4417], elevationM: 1646 },
    summit: { coord: [-116.1622, 51.4417], elevationM: 2637 },
  };

  it("parses both points and all seven models", () => {
    expect(summit.elevationM).toBe(2637);
    expect(base.elevationM).toBe(1646);
    expect(summit.times).toHaveLength(240);
    expect(Object.keys(summit.models).sort()).toEqual(
      ["ecmwf_ifs", "gem_global", "gem_hrdps_continental", "gem_hrdps_west", "gem_regional", "gfs_seamless", "icon_seamless"].sort(),
    );
    // Freezing level only comes from GFS and ICON.
    expect(summit.models.ecmwf_ifs?.freezing_level_height).toBeUndefined();
    expect(summit.models.gfs_seamless?.freezing_level_height).toBeDefined();
  });

  it("converts local times using the response's UTC offset", () => {
    expect(parseLocalTime("2026-12-19T00:00", -21600)).toBe(Date.parse("2026-12-19T06:00:00Z"));
    expect(summit.times[0]).toBe(Date.parse("2026-12-19T06:00:00Z"));
  });

  it("produces a sane forecast", () => {
    const fc = buildResortForecast(resort, summit, base, now, { fetchedAt: now, stale: false });
    expect(fc.isSample).toBe(false);
    expect(fc.daily.length).toBeGreaterThanOrEqual(7);
    expect(fc.next24hCm).toBeGreaterThanOrEqual(0);
    expect(fc.next5dCm).toBeGreaterThanOrEqual(fc.next24hCm);
    expect(fc.summitTempC).not.toBeNull();
    expect(fc.summitTempC!).toBeGreaterThan(-45);
    expect(fc.summitTempC!).toBeLessThan(20);
    // The summit is colder than the base on average.
    const avg = (xs: Array<{ temperatureC: number | null }>) =>
      xs.reduce((s, h) => s + (h.temperatureC ?? 0), 0) / xs.length;
    expect(avg(fc.summitHourly!)).toBeLessThan(avg(fc.baseHourly!));
    for (const d of fc.daily) {
      expect(d.snowTotalCm).toBe(d.snowDayCm + d.snowNightCm);
      if (d.spreadCm) expect(d.spreadCm[0]).toBeLessThanOrEqual(d.spreadCm[1]);
    }
    // HRDPS only covers ~2 days, so it has no total on day 4.
    expect(fc.daily[3].modelTotals?.find((m) => m.model === "gem_hrdps_continental")?.totalCm).toBeNull();
  });

  it("gives a low–high range for every metric through day 7", () => {
    const fc = buildResortForecast(resort, summit, base, now, { fetchedAt: now, stale: false });
    for (const d of fc.daily.slice(0, 7)) {
      const inside = (v: number | null, r?: [number, number]) => {
        expect(r).toBeDefined();
        expect(r![0]).toBeLessThanOrEqual(r![1]);
        // The blend is a weighted mean of the models, so it sits inside their range.
        if (v !== null) {
          expect(v).toBeGreaterThanOrEqual(r![0] - 0.5);
          expect(v).toBeLessThanOrEqual(r![1] + 0.5);
        }
      };
      inside(null, d.highRangeC);
      inside(null, d.lowRangeC);
      inside(d.windKmh, d.windRangeKmh);
      expect(d.spreadCm).toBeDefined();
      // At least ECMWF, GFS, GEM Global and ICON reach day 7.
      expect(d.modelTotals!.filter((m) => m.highC !== null).length).toBeGreaterThanOrEqual(3);
    }
    const week = weekSummary(fc.daily);
    expect(week.days).toBe(7);
    expect(week.totalCm).toBe(fc.daily.slice(0, 7).reduce((s, d) => s + d.snowTotalCm, 0));
    expect(week.rangeCm).toBeDefined();
  });

  it("builds a request URL with every point, model and variable", () => {
    const url = new URL(forecastUrl([resort.summit, resort.base]));
    expect(url.searchParams.get("elevation")).toBe("2637,1646");
    expect(url.searchParams.get("models")).toContain("gem_hrdps_continental");
    expect(url.searchParams.get("timezone")).toBe("GMT");
  });
});

describe("ranges", () => {
  it("needs two values", () => {
    expect(rangeOf([3, null, 1, 7])).toEqual([1, 7]);
    expect(rangeOf([3, null])).toBeUndefined();
  });
  it("sums a week only over models that cover every day", () => {
    const day = (cm: number, a: number | null, b: number | null) => ({
      date: "2026-12-20",
      snowDayCm: cm,
      snowNightCm: 0,
      snowTotalCm: cm,
      highC: 0,
      lowC: 0,
      windKmh: 0,
      windDir: null,
      condition: "",
      modelTotals: [
        { model: "a", name: "A", totalCm: a },
        { model: "b", name: "B", totalCm: b },
        { model: "c", name: "C", totalCm: 4 },
      ],
    });
    // Model b drops out on day 2, so the range is A's total (3) to C's (8).
    expect(weekSummary([day(5, 1, 9), day(4, 2, null)], 7)).toEqual({ days: 2, totalCm: 9, rangeCm: [3, 8] });
  });
});

describe("snow depth sanity", () => {
  it("drops a lone zero when the other models have snow on the ground", () => {
    expect(plausibleDepths({ gfs_seamless: 0, ecmwf_ifs: 0.49, gem_global: 0.44, icon_seamless: 0.35 }).gfs_seamless).toBeNull();
    // Bare ground everywhere, or too few other models to judge: keep the zero.
    expect(plausibleDepths({ gfs_seamless: 0, ecmwf_ifs: 0.02, gem_global: 0 }).gfs_seamless).toBe(0);
    expect(plausibleDepths({ gfs_seamless: 0, ecmwf_ifs: 0.5 }).gfs_seamless).toBe(0);
  });
});
