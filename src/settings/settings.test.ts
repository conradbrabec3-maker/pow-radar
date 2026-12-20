import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, normalizeSettings } from "./settings";
import { dist, elev, snow, temp, wind } from "../lib/units";

describe("settings", () => {
  it("falls back to defaults for missing or bad values", () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    const s = normalizeSettings({ units: "furlongs", radarRefreshMin: 7, defaultThresholdCm: -3, lastView: { center: [1], zoom: 2 } });
    expect(s).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps valid values", () => {
    const s = normalizeSettings({ units: "imperial", forecastRefreshMin: 120, mapStart: "lastView", lastView: { center: [-116, 51], zoom: 9 } });
    expect(s.units).toBe("imperial");
    expect(s.forecastRefreshMin).toBe(120);
    expect(s.lastView).toEqual({ center: [-116, 51], zoom: 9 });
  });
});

describe("units", () => {
  it("formats metric", () => {
    expect(snow(12.4, "metric")).toBe("12 cm");
    expect(temp(-14.2, "metric")).toBe("−14°");
    expect(elev(2637, "metric")).toBe("2,637 m");
    expect(wind(30, "metric")).toBe("30 km/h");
    expect(dist(42.3, "metric")).toBe("42 km");
    expect(snow(null, "metric")).toBe("—");
  });

  it("converts to imperial", () => {
    expect(snow(12, "imperial")).toBe("4.7 in");
    expect(snow(40, "imperial")).toBe("16 in");
    expect(temp(-10, "imperial")).toBe("14°");
    expect(temp(-20, "imperial")).toBe("−4°");
    expect(elev(2637, "imperial")).toBe("8,652 ft");
    expect(wind(30, "imperial")).toBe("19 mph");
    expect(dist(1.21, "imperial")).toBe("0.75 mi");
  });
});
