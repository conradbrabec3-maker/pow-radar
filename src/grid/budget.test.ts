import { describe, expect, it } from "vitest";
import { estimateCost, retryAfter, waitForBudget } from "../lib/openMeteoBudget";
import { gridUrl } from "../blend/openMeteo";
import { blockPoints } from "./downscale";
import { blocksForView } from "./gridStore";
import { Lru } from "../lib/lru";

const MIN = [{ ms: 60_000, limit: 420 }];

describe("grid request budget", () => {
  it("lets a whole view through at once", () => {
    const history: Array<[number, number]> = [];
    for (let k = 0; k < 13; k++) {
      expect(waitForBudget(history, 1000, 32, MIN)).toBe(0);
      history.push([1000, 32]);
    }
    // The 14th block (448 > 420) waits until the first ones are a minute old.
    expect(waitForBudget(history, 1000, 32, MIN)).toBe(60_000);
    expect(waitForBudget(history, 61_001, 32, MIN)).toBe(0);
  });

  it("ignores refunded (cached) requests", () => {
    const history: Array<[number, number]> = Array.from({ length: 30 }, () => [0, 0]);
    expect(waitForBudget(history, 10, 32, MIN)).toBe(0);
  });

  it("holds back for the hourly window too", () => {
    const hour = { ms: 3_600_000, limit: 4000 };
    // 125 blocks spread over the last 50 minutes: the minute window is clear, the hour is full.
    const history: Array<[number, number]> = Array.from({ length: 125 }, (_, k) => [k * 24_000, 32]);
    const now = 125 * 24_000;
    expect(waitForBudget(history, now, 32, [MIN[0]])).toBe(0);
    expect(waitForBudget(history, now, 32, [MIN[0], hour])).toBe(3_600_000 - now);
  });
});

describe("429 reasons", () => {
  const t = Date.UTC(2026, 11, 20, 21, 14, 0);
  it("waits a minute, to the next hour, or to UTC midnight", () => {
    expect(retryAfter("HTTP 429: Minutely API request limit exceeded", t)).toEqual({ until: t + 61_000, kind: "minute" });
    expect(retryAfter('HTTP 429: {"reason":"Hourly API request limit exceeded. Please try again in the next hour."}', t)).toEqual({
      until: Date.UTC(2026, 11, 20, 22, 0, 30),
      kind: "hour",
    });
    expect(retryAfter("HTTP 429: Daily API request limit exceeded", t).until).toBe(Date.UTC(2026, 11, 21, 0, 1, 0));
    expect(retryAfter("HTTP 429", t).kind).toBe("minute");
  });
});

describe("Open-Meteo call cost", () => {
  it("assumes variables × models per location", () => {
    expect(estimateCost(gridUrl(blockPoints(0, 0, 1)))).toBe(32);
    expect(estimateCost("https://api.open-meteo.com/v1/forecast?latitude=1&longitude=2&current=temperature_2m&timezone=auto")).toBe(1);
  });
});

describe("Lru", () => {
  it("evicts the least recently used entry", () => {
    const c = new Lru<string, number>(2);
    c.set("a", 1);
    c.set("b", 2);
    c.get("a");
    c.set("c", 3);
    expect(c.get("b")).toBeUndefined();
    expect(c.get("a")).toBe(1);
    expect(c.size).toBe(2);
  });
});

describe("view prefetch", () => {
  it("asks for the blocks the visible tiles will need", () => {
    // The opening view over BC (map zoom 5.8 → 256-px tiles at z7, including the part-visible edge tiles): 15 blocks of 4×4 at 1.125°.
    const blocks = blocksForView({ west: -124.2, south: 47.6, east: -113.9, north: 53.4 }, 7);
    expect(blocks.length).toBe(15);
    expect(blocks).toContainEqual([-28, 11]); // -126°, 49.5° in block units (4 × 1.125° = 4.5°)
  });
});
