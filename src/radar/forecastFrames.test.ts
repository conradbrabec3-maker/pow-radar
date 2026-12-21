import { describe, expect, it } from "vitest";
import { buildForecastFrames, forecastFrameTimes } from "./forecastFrames";
import { precipKind, precipStep } from "../grid/downscale";

const H = 3_600_000;

describe("forecast radar frames", () => {
  const now = Date.UTC(2026, 11, 20, 22, 0);
  const nowcastEnd = now + 72 * 60_000; // 23:12

  it("starts on the first hour after the nowcast, hourly for 2 days, then every 3 h to 7 days", () => {
    const t = forecastFrameTimes(nowcastEnd, now);
    expect(t[0]).toBe(now + 2 * H); // 00:00, the first whole hour after 23:12
    expect(t[1] - t[0]).toBe(H);
    expect(t.filter((x) => x - now <= 48 * H)).toHaveLength(47);
    const later = t.filter((x) => x - now > 48 * H);
    expect(later.every((x) => x % (3 * H) === 0)).toBe(true);
    expect(t[t.length - 1]).toBeLessThanOrEqual(now + 168 * H);
    expect(t[t.length - 1]).toBeGreaterThan(now + 165 * H);
  });

  it("builds labelled model frames", () => {
    const [f] = buildForecastFrames([now + 2 * H], now - 10 * 60_000);
    expect(f.kind).toBe("forecast");
    expect(f.offsetMin).toBe(130);
    expect(f.tiles).toBe(`powradar-grid://{z}/{x}/{y}?layer=precip&at=${now + 2 * H}`);
  });
});

describe("forecast radar colours", () => {
  it("maps water rate to the 7 radar steps", () => {
    expect(precipStep(0.05)).toBe(-1);
    expect(precipStep(0.1)).toBe(0);
    expect(precipStep(1.5)).toBe(3);
    expect(precipStep(30)).toBe(6);
    expect(precipStep(Number.NaN)).toBe(-1);
  });
  it("splits snow, mix and rain like the blend", () => {
    expect(precipKind(1)).toBe("snow");
    expect(precipKind(0.5)).toBe("mix");
    expect(precipKind(0)).toBe("rain");
  });
});
