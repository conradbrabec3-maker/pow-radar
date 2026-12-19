import { describe, expect, it } from "vitest";
import { RADAR } from "../map/palettes";
import { classifyRate, classifyType, combinePixel, recolourTile } from "./recolour";

const hex = (c: number[] | null) =>
  c ? `#${c.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}` : null;

describe("classifyRate", () => {
  it("matches the colours seen in real GeoMet tiles", () => {
    expect(classifyRate(0x99ccff)).toBe(0);
    expect(classifyRate(0x0099ff)).toBe(1);
    expect(classifyRate(0x00ff66)).toBe(2);
    expect(classifyRate(0xffff00)).toBe(6);
    expect(classifyRate(0x660099)).toBe(13);
  });
  it("tolerates the legend's off-by-one values", () => {
    expect(classifyRate(0xfe0000)).toBe(10);
    expect(classifyRate(0x98cbfe)).toBe(0);
  });
  it("rejects unrelated colours", () => {
    expect(classifyRate(0x123456)).toBe(-1);
    expect(classifyRate(0xffffff)).toBe(-1);
  });
});

describe("classifyType", () => {
  it("maps snow, mix, rain and freezing rain", () => {
    expect(classifyType(0x7fe0ec)).toMatchObject({ type: "snow", level: 0 });
    expect(classifyType(0x0000e0)).toMatchObject({ type: "snow", level: 2 });
    expect(classifyType(0xe1bee7)).toMatchObject({ type: "mix", level: 0 });
    expect(classifyType(0x9bfe9b)).toMatchObject({ type: "rain", level: 0 });
    expect(classifyType(0xf01c0c)).toMatchObject({ type: "mix", level: 2 }); // freezing rain → mix
    expect(classifyType(0x333333)).toBeNull();
  });
});

describe("combinePixel", () => {
  const light = classifyType(0x7fe0ec);
  const rain = classifyType(0x9bfe9b);
  const mix = classifyType(0xe1bee7);

  it("colours by type, with intensity from the rate class", () => {
    expect(hex(combinePixel(0, light))).toBe(RADAR.snow[0]);
    expect(hex(combinePixel(13, light))).toBe(RADAR.snow[6]);
    expect(hex(combinePixel(3, rain))).toBe(RADAR.rain[2]);
    expect(hex(combinePixel(5, mix))).toBe(RADAR.mix[3]);
  });
  it("treats an echo with no type as snow", () => {
    expect(hex(combinePixel(1, null))).toBe(RADAR.snow[1]);
  });
  it("uses the type's own level when there is no rate echo", () => {
    expect(hex(combinePixel(-1, classifyType(0x47a4f0)))).toBe(RADAR.snow[3]);
  });
  it("is empty with neither", () => {
    expect(combinePixel(-1, null)).toBeNull();
  });
});

describe("recolourTile", () => {
  it("recolours echoes and clears everything else", () => {
    // 3 pixels: snow echo, rain echo, nothing.
    const rate = new Uint8ClampedArray([0x99, 0xcc, 0xff, 255, 0x00, 0xcc, 0x00, 255, 0, 0, 0, 0]);
    const type = new Uint8ClampedArray([0x7f, 0xe0, 0xec, 255, 0x9b, 0xfe, 0x9b, 255, 0, 0, 0, 0]);
    const out = new Uint8ClampedArray(12).fill(7);
    expect(recolourTile(rate, type, out)).toBe(true);
    expect(hex([...out.slice(0, 3)])).toBe(RADAR.snow[0]);
    expect(out[3]).toBe(255);
    expect(hex([...out.slice(4, 7)])).toBe(RADAR.rain[2]);
    expect(out[11]).toBe(0);
  });
  it("reports an empty tile", () => {
    const empty = new Uint8ClampedArray(8);
    expect(recolourTile(empty, null, new Uint8ClampedArray(8))).toBe(false);
  });
});
