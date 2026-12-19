/// <reference types="node" />
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { distanceKm, latestObservation, nearbyStations, parseAswsCsv, STATIONS } from "./asws";
import { parseAvalanche } from "./avalanche";

const fixture = (name: string) => readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), "utf8");

describe("ASWS snow stations", () => {
  const table = parseAswsCsv(fixture("asws-sd-tail.csv"));
  const fernie = STATIONS.find((s) => s.id === "2C21P")!;

  it("parses the header ids and hourly rows (recorded 2026-12-19)", () => {
    expect(table.times).toHaveLength(30);
    expect(table.times[0]).toBe(Date.parse("2026-12-18T14:00:00Z"));
    expect(table.columns.has("2C21P")).toBe(true);
    expect(table.columns.get("2C21P")!.at(-1)).toBe(10.5);
  });

  it("returns the latest reading and its 24 h change", () => {
    const obs = latestObservation(table, fernie, 48 * 3_600_000, Date.parse("2026-12-19T20:00:00Z"))!;
    expect(obs.value).toBe(10.5);
    expect(obs.time).toBe(Date.parse("2026-12-19T19:00:00Z"));
    expect(obs.change24h).toBe(3); // 7.5 → 10.5
  });

  it("ignores readings that are too old", () => {
    expect(latestObservation(table, fernie, 48 * 3_600_000, Date.parse("2026-12-25T00:00:00Z"))).toBeNull();
  });

  it("finds the nearest stations", () => {
    expect(distanceKm([-115.09, 49.46], [-115.09, 50.46])).toBeCloseTo(111.2, 0);
    const near = nearbyStations([-115.09, 49.46], 20);
    expect(near[0].station.id).toBe("2C21P");
    expect(near[0].km).toBeLessThan(5);
  });

  it("rejects a non-ASWS file", () => {
    expect(() => parseAswsCsv("<html>oops</html>")).toThrow();
  });
});

describe("Avalanche Canada", () => {
  it("reads today's danger ratings (recorded 2026-12-19, Lake Louise)", () => {
    const a = parseAvalanche(fixture("avcan-lake-louise.json"), Date.parse("2026-12-19T20:00:00Z"))!;
    expect(a.forecaster).toBe("Parks Canada");
    expect(a.url).toMatch(/^https:\/\/avalanche\.ca\/forecasts\//);
    expect(a.day).toBe("Saturday");
    expect(a.rows.map((r) => r.level)).toEqual(["considerable", "considerable", "moderate"]);
  });

  it("moves on to the next day once today's rating has expired", () => {
    const a = parseAvalanche(fixture("avcan-lake-louise.json"), Date.parse("2026-12-20T01:00:00Z"))!;
    expect(a.day).toBe("Sunday");
  });

  it("returns null where there is no forecast (empty product)", () => {
    expect(parseAvalanche(JSON.stringify({ url: "", report: { dangerRatings: null } }))).toBeNull();
    expect(parseAvalanche("null")).toBeNull();
  });
});
