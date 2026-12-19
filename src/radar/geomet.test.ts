import { describe, expect, it } from "vitest";
import {
  buildGeometFrames,
  extractTimeDimension,
  formatOffset,
  nearestAtOrBefore,
  parseIsoDuration,
  parseTimeDimension,
  selectFrameTimes,
  tileBbox3857,
} from "./geomet";

const T = (s: string) => Date.parse(s);
const MIN = 60_000;

describe("parseIsoDuration", () => {
  it("parses minutes, hours and days", () => {
    expect(parseIsoDuration("PT6M")).toBe(6 * MIN);
    expect(parseIsoDuration("PT1H30M")).toBe(90 * MIN);
    expect(parseIsoDuration("P1D")).toBe(24 * 60 * MIN);
  });
  it("rejects garbage", () => {
    expect(() => parseIsoDuration("6 minutes")).toThrow();
  });
});

describe("parseTimeDimension", () => {
  it("expands start/end/period (real GeoMet value)", () => {
    const times = parseTimeDimension("2026-12-19T16:42:00Z/2026-12-19T19:42:00Z/PT6M");
    expect(times).toHaveLength(31);
    expect(times[0]).toBe(T("2026-12-19T16:42:00Z"));
    expect(times[30]).toBe(T("2026-12-19T19:42:00Z"));
  });
  it("handles comma lists, dedupes and sorts", () => {
    expect(parseTimeDimension("2026-01-01T00:12:00Z, 2026-01-01T00:00:00Z,2026-01-01T00:12:00Z")).toEqual([
      T("2026-01-01T00:00:00Z"),
      T("2026-01-01T00:12:00Z"),
    ]);
  });
});

describe("extractTimeDimension", () => {
  const xml = `<Layer queryable="1"><Name>RADAR_1KM_RSNO</Name><Title>Snow</Title>
    <Dimension name="time" units="ISO8601" default="2026-12-19T19:42:00Z" nearestValue="0">2026-12-19T16:42:00Z/2026-12-19T19:42:00Z/PT6M</Dimension>
    </Layer><Layer><Name>Other</Name><Dimension name="time" units="ISO8601">2020-01-01T00:00:00Z</Dimension></Layer>`;
  it("finds the time dimension of the named layer only", () => {
    expect(extractTimeDimension(xml, "RADAR_1KM_RSNO")).toBe("2026-12-19T16:42:00Z/2026-12-19T19:42:00Z/PT6M");
    expect(extractTimeDimension(xml, "Other")).toBe("2020-01-01T00:00:00Z");
    expect(extractTimeDimension(xml, "Missing")).toBeNull();
  });
  it("ignores reference_time (extrapolation layers have both)", () => {
    const x = `<Layer><Name>X</Name><Dimension name="time" units="ISO8601">A/B/PT6M</Dimension>
      <Dimension name="reference_time" units="ISO8601">C/D/PT6M</Dimension></Layer>`;
    expect(extractTimeDimension(x, "X")).toBe("A/B/PT6M");
  });
});

describe("frame selection", () => {
  const observed = parseTimeDimension("2026-12-19T16:42:00Z/2026-12-19T19:42:00Z/PT6M");
  const nowcast = parseTimeDimension("2026-12-19T19:42:00Z/2026-12-19T20:54:00Z/PT6M");
  const type = parseTimeDimension("2026-12-19T16:36:00Z/2026-12-19T19:36:00Z/PT6M");

  it("takes 2 h of history in 12-min steps ending exactly at the latest frame", () => {
    const sel = selectFrameTimes({ observed, nowcast, type });
    expect(sel.observed).toHaveLength(11);
    expect(sel.observed.at(-1)).toBe(T("2026-12-19T19:42:00Z"));
    expect(sel.observed[0]).toBe(T("2026-12-19T17:42:00Z"));
  });

  it("takes nowcast frames strictly after now, on the same 12-min grid", () => {
    const sel = selectFrameTimes({ observed, nowcast, type });
    expect(sel.nowcast).toHaveLength(6);
    expect(sel.nowcast[0]).toBe(T("2026-12-19T19:54:00Z"));
    expect(sel.nowcast.at(-1)).toBe(T("2026-12-19T20:54:00Z"));
  });

  it("builds frames with offsets and pairs each with the nearest earlier precip-type time", () => {
    const frames = buildGeometFrames({ observed, nowcast, type });
    expect(frames).toHaveLength(17);
    const now = frames[10];
    expect(now.kind).toBe("observed");
    expect(now.offsetMin).toBe(0);
    // Type lags rate by one step: 19:42 rate pairs with 19:36 type.
    expect(now.tiles).toContain("typeTime=2026-12-19T19%3A36%3A00Z");
    expect(now.tiles).toContain("layer=RADAR_1KM_RSNO");
    const future = frames[16];
    expect(future.kind).toBe("nowcast");
    expect(future.offsetMin).toBe(72);
    expect(future.tiles).toContain("layer=Radar_1km_SnowPrecipRate-Extrapolation");
    expect(future.tiles).toContain("typeTime=2026-12-19T19%3A36%3A00Z");
    expect(frames[0].offsetMin).toBe(-120);
  });

  it("returns nothing when there are no observed times", () => {
    expect(buildGeometFrames({ observed: [], nowcast, type })).toEqual([]);
  });

  it("nearestAtOrBefore falls back to the earliest time", () => {
    expect(nearestAtOrBefore([10, 20, 30], 25)).toBe(20);
    expect(nearestAtOrBefore([10, 20, 30], 5)).toBe(10);
    expect(nearestAtOrBefore([], 5)).toBeUndefined();
  });
});

describe("formatOffset", () => {
  it("formats past, now and future", () => {
    expect(formatOffset(0)).toBe("Now");
    expect(formatOffset(-36)).toBe("−36m");
    expect(formatOffset(-72)).toBe("−1h 12m");
    expect(formatOffset(-120)).toBe("−2h");
    expect(formatOffset(24)).toBe("+24m");
  });
});

describe("tileBbox3857", () => {
  it("covers the whole world at z0", () => {
    expect(tileBbox3857(0, 0, 0)).toBe("-20037508.343,-20037508.343,20037508.343,20037508.343");
  });
  it("puts z1 tile 0/0 in the north-west quadrant", () => {
    expect(tileBbox3857(1, 0, 0)).toBe("-20037508.343,0.000,0.000,20037508.343");
  });
});

describe("RainViewer frames", async () => {
  const { buildRainViewerFrames } = await import("./rainviewer");
  it("builds zoom-capped tile URLs with offsets from the latest past frame", () => {
    const json = JSON.stringify({
      host: "https://tilecache.rainviewer.com",
      radar: {
        past: [
          { time: 1797709200, path: "/v2/radar/aaa" },
          { time: 1797709800, path: "/v2/radar/bbb" },
        ],
        nowcast: [],
      },
    });
    const frames = buildRainViewerFrames(json);
    expect(frames).toHaveLength(2);
    expect(frames[0].offsetMin).toBe(-10);
    expect(frames[1].offsetMin).toBe(0);
    expect(frames[1].tiles).toBe("https://tilecache.rainviewer.com/v2/radar/bbb/256/{z}/{x}/{y}/2/1_1.png");
  });
});
