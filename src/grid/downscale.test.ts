import { describe, expect, it } from "vitest";
import {
  bandColour,
  bilinear,
  BLOCK,
  blockPoints,
  blocksFor,
  curveAt,
  hexToRgb,
  latticeSpacing,
  rampColour,
  snowCurve,
  SNOW_LEVELS,
  temperatureBands,
  terrariumElevation,
  tileBounds,
  type PointSeries,
  type RGB,
} from "./downscale";

const H = 3_600_000;

function series(n: number, f: (h: number) => Partial<{ t: number; p: number; fl: number | null }>, elevationM = 1500): PointSeries {
  const times = Array.from({ length: n }, (_, h) => (h + 1) * H);
  const rows = times.map((_, h) => f(h));
  return {
    elevationM,
    times,
    tempC: rows.map((r) => r.t ?? 0),
    precipMm: rows.map((r) => r.p ?? 0),
    freezingLevelM: rows.map((r) => (r.fl === undefined ? null : r.fl)),
    snowDepthM: rows.map(() => 0.5),
  };
}

describe("lattice", () => {
  it("halves the spacing per zoom level, clamped to z5–z11", () => {
    expect(latticeSpacing(7)).toBeCloseTo(1.125);
    expect(latticeSpacing(7.9)).toBeCloseTo(1.125);
    expect(latticeSpacing(8)).toBeCloseTo(0.5625);
    expect(latticeSpacing(3)).toBe(latticeSpacing(5));
    expect(latticeSpacing(14)).toBe(latticeSpacing(11));
  });

  it("finds every block whose points surround a tile", () => {
    const s = latticeSpacing(7);
    const b = tileBounds(7, 22, 43); // southern BC
    const blocks = blocksFor(b, s);
    const pts = blocks.flatMap(([bi, bj]) => blockPoints(bi, bj, s));
    // Every tile corner has lattice points on both sides.
    for (const [lon, lat] of [
      [b.west, b.south],
      [b.east, b.north],
    ]) {
      expect(pts.some((p) => p.lon <= lon && p.lat <= lat)).toBe(true);
      expect(pts.some((p) => p.lon >= lon && p.lat >= lat)).toBe(true);
    }
    expect(blockPoints(0, 0, s)).toHaveLength(BLOCK * BLOCK);
  });

  it("computes Web-Mercator tile bounds", () => {
    const b = tileBounds(0, 0, 0);
    expect(b.west).toBe(-180);
    expect(b.east).toBe(180);
    expect(b.north).toBeCloseTo(85.0511, 3);
  });
});

describe("snowfall downscaling", () => {
  it("gives more snow high up than in the valley when it's near freezing", () => {
    // 10 h of 1 mm/h at +2 °C at 1500 m, freezing level 1600 m.
    const p = series(10, () => ({ t: 2, p: 1, fl: 1600 }));
    const curve = snowCurve(p, 0, 10 * H);
    const valley = curveAt(curve, 1000);
    const peak = curveAt(curve, 2500);
    expect(valley).toBe(0); // rain below the freezing level
    expect(peak).toBeGreaterThan(5);
  });

  it("only counts hours inside the window", () => {
    const p = series(24, () => ({ t: -5, p: 1 }));
    const all = curveAt(snowCurve(p, 0, 24 * H), 1500);
    const half = curveAt(snowCurve(p, 0, 12 * H), 1500);
    expect(half).toBeCloseTo(all / 2, 5);
  });

  it("matches the point blend at the point's own elevation", () => {
    // -6 °C → SLR 13 (no wind adjustment on the grid): 2 mm → 2.6 cm per hour.
    const p = series(5, () => ({ t: -6, p: 2 }), 1500);
    expect(curveAt(snowCurve(p, 0, 5 * H), 1500)).toBeCloseTo(13, 1);
  });

  it("interpolates and clamps the elevation curve", () => {
    const curve = Float32Array.from(SNOW_LEVELS.map((z) => z / 100));
    expect(curveAt(curve, 1125)).toBeCloseTo(11.25);
    expect(curveAt(curve, -200)).toBe(0);
    expect(curveAt(curve, 9000)).toBe(50);
  });
});

describe("interpolation and colour", () => {
  it("bilinear blends corners and renormalizes over missing ones", () => {
    expect(bilinear(0, 10, 0, 10, 0.5, 0.5)).toBeCloseTo(5);
    expect(bilinear(0, 10, 20, 30, 0, 1)).toBeCloseTo(20);
    expect(bilinear(4, null, 4, null, 0.5, 0.5)).toBeCloseTo(4);
    expect(bilinear(null, null, null, null, 0.5, 0.5)).toBeNull();
  });

  it("decodes Terrarium elevations", () => {
    expect(terrariumElevation(128, 0, 0)).toBe(0);
    expect(terrariumElevation(138, 79, 128)).toBeCloseTo(2639.5);
  });

  it("picks discrete bands, transparent below the first", () => {
    const bands: Array<[number, RGB]> = [
      [2, [1, 1, 1]],
      [5, [2, 2, 2]],
    ];
    expect(bandColour(1.9, bands)).toBeNull();
    expect(bandColour(2, bands)).toEqual([1, 1, 1]);
    expect(bandColour(99, bands)).toEqual([2, 2, 2]);
  });

  it("builds 2 °C temperature bands on the ramp", () => {
    const stops: Array<[number, RGB]> = [
      [-26, hexToRgb("#000000")],
      [10, hexToRgb("#FFFFFF")],
    ];
    const bands = temperatureBands(stops);
    expect(bands.length).toBe(1 + 18 + 1);
    expect(bandColour(-40, bands)).toEqual([0, 0, 0]);
    expect(bandColour(-25.5, bands)).toEqual(rampColour(-25, stops));
    expect(bandColour(0.5, bands)).toEqual(rampColour(1, stops));
    expect(bandColour(30, bands)).toEqual([255, 255, 255]);
  });
});
