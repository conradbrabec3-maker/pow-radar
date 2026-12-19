import { describe, expect, it } from "vitest";
import type { LonLat } from "../types/forecast";
import { aspectName, joinPieces, metresPerDegree, resample, runStats, segmentLengthM, type ElevationFn } from "./runStats";

const LAT = 51.44;
const m = metresPerDegree(LAT);
/** A point `east`/`north` metres from a fixed origin. */
const at = (east: number, north: number): LonLat => [-116.16 + east / m.x, LAT + north / m.y];

/** A plane that drops `grade` metres per metre towards the given compass bearing. */
function plane(grade: number, bearingDeg: number): ElevationFn {
  const b = (bearingDeg * Math.PI) / 180;
  return (lon, lat) => {
    const east = (lon + 116.16) * m.x;
    const north = (lat - LAT) * m.y;
    return 2500 - grade * (east * Math.sin(b) + north * Math.cos(b));
  };
}

describe("geometry", () => {
  it("measures distances in metres", () => {
    expect(segmentLengthM(at(0, 0), at(300, 400))).toBeCloseTo(500, 0);
  });

  it("joins tile pieces, reversed or overlapping, into one chain", () => {
    const a = at(0, 0);
    const b = at(100, 0);
    const c = at(200, 0);
    const d = at(300, 0);
    const chains = joinPieces([
      [c, d],
      [b, a], // reversed
      [b, c],
      [b, c], // duplicate from a neighbouring tile
    ]);
    expect(chains).toHaveLength(1);
    expect(chains[0]).toHaveLength(4);
    const ends = [chains[0][0], chains[0][3]].map((p) => p.join());
    expect(ends.sort()).toEqual([a, d].map((p) => p.join()).sort());
  });

  it("resamples at a fixed step, keeping the end", () => {
    const s = resample([at(0, 0), at(95, 0)], 10);
    expect(s).toHaveLength(11);
    expect(s[10].d).toBeCloseTo(95, 0);
  });
});

describe("run stats", () => {
  it("reads slope and aspect off a uniform 30° south-facing slope, skied straight down", () => {
    const grade = Math.tan((30 * Math.PI) / 180);
    const run = [at(0, 0), at(0, -600)]; // heading south = downhill
    const s = runStats([run], plane(grade, 180))!;
    expect(s.lengthM).toBeCloseTo(600, 0);
    expect(s.verticalM).toBeCloseTo(600 * grade, 0);
    expect(s.avgSlopeDeg).toBeCloseTo(30, 0);
    expect(s.maxSlopeDeg).toBeCloseTo(30, 0);
    expect(s.aspectDeg!).toBeCloseTo(180, 0);
    expect(aspectName(s.aspectDeg!)).toBe("S");
  });

  it("a traverse across a steep slope is gentle but keeps the slope's aspect", () => {
    const run = [at(0, 0), at(500, 0)]; // heading east across a north-facing slope
    const s = runStats([run], plane(0.8, 0))!;
    expect(s.avgSlopeDeg).toBeLessThan(1);
    expect(s.verticalM).toBeLessThan(1);
    expect(aspectName(s.aspectDeg!)).toBe("N");
  });

  it("finds the steepest pitch on a run that steepens", () => {
    // 10° for 400 m then 35° for 100 m, heading west downhill.
    const t10 = Math.tan((10 * Math.PI) / 180);
    const t35 = Math.tan((35 * Math.PI) / 180);
    const elev: ElevationFn = (lon) => {
      const west = -(lon + 116.16) * m.x;
      return west <= 400 ? 2500 - west * t10 : 2500 - 400 * t10 - (west - 400) * t35;
    };
    const s = runStats([[at(0, 0), at(-500, 0)]], elev)!;
    expect(s.maxSlopeDeg).toBeGreaterThan(34);
    expect(s.maxSlopeDeg).toBeLessThan(36);
    expect(s.avgSlopeDeg).toBeGreaterThan(10);
    expect(s.avgSlopeDeg).toBeLessThan(20);
  });

  it("returns null without elevation data", () => {
    expect(runStats([[at(0, 0), at(100, 0)]], () => null)).toBeNull();
  });
});
