import { describe, expect, it } from "vitest";
import { EMPTY_ALERTS, evaluateAlerts, type AlertState } from "./powder";
import { addForecast, addObservations, EMPTY_LOG, skillTable, type LogEntry } from "./verification";
import type { AswsTable } from "../obs/asws";

const H = 3_600_000;

describe("powder alerts", () => {
  it("notifies once per storm and re-arms after it eases", () => {
    let s: AlertState = EMPTY_ALERTS;
    let r = evaluateAlerts(s, { revelstoke: 18, fernie: 3 }, 1);
    expect(r.active.map((a) => a.resortId)).toEqual(["revelstoke"]);
    expect(r.notify).toEqual([{ resortId: "revelstoke", cm: 18 }]);
    s = r.next;

    r = evaluateAlerts(s, { revelstoke: 22 }, 2); // same storm, bigger: banner, no second notification
    expect(r.active).toHaveLength(1);
    expect(r.notify).toHaveLength(0);
    s = r.next;

    s = evaluateAlerts(s, { revelstoke: 10 }, 3).next; // eased but above half the threshold
    expect(evaluateAlerts(s, { revelstoke: 16 }, 4).notify).toHaveLength(0);

    s = evaluateAlerts(s, { revelstoke: 5 }, 5).next; // < 7.5 cm: storm over
    expect(evaluateAlerts(s, { revelstoke: 16 }, 6).notify).toHaveLength(1);
  });

  it("respects per-resort thresholds and 'off'", () => {
    const s: AlertState = { thresholds: { fernie: 10, whistler: 0 }, notified: {} };
    const r = evaluateAlerts(s, { fernie: 12, whistler: 50, revelstoke: 14 }, 1);
    expect(r.notify.map((n) => n.resortId)).toEqual(["fernie"]);
  });
});

describe("verification log", () => {
  const entry = (date: string, start: number, blend: number, models: Record<string, number | null>): LogEntry => ({
    resortId: "fernie",
    date,
    start,
    end: start + 24 * H,
    blendCm: blend,
    models,
    stationId: "S1",
  });

  it("stores one entry per resort per day and expires old ones", () => {
    let log = addForecast(EMPTY_LOG, entry("2026-12-01", 0, 5, {}), 1);
    log = addForecast(log, entry("2026-12-01", H, 9, {}), 2);
    expect(log.entries).toHaveLength(1);
    log = addForecast(log, entry("2027-02-01", 60 * 86_400_000, 1, {}), 61 * 86_400_000);
    expect(log.entries.map((e) => e.date)).toEqual(["2027-02-01"]);
  });

  it("fills observations from the snow-depth rise and scores the models", () => {
    const t0 = Date.parse("2026-12-10T12:00:00Z");
    const table: AswsTable = {
      times: [t0, t0 + 24 * H, t0 + 48 * H],
      columns: new Map([["S1", [100, 112, 110]]]),
    };
    let log = addForecast(EMPTY_LOG, entry("2026-12-10", t0, 10, { ecmwf_ifs: 14, gfs_seamless: 6 }), t0);
    log = addForecast(log, entry("2026-12-11", t0 + 24 * H, 4, { ecmwf_ifs: 2, gfs_seamless: null }), t0 + 24 * H);
    log = addObservations(log, table, t0 + 24 * H); // too early for both
    expect(log.entries.every((e) => e.observedCm === undefined)).toBe(true);
    log = addObservations(log, table, t0 + 50 * H);
    expect(log.entries.map((e) => e.observedCm)).toEqual([12, 0]); // settling never counts as negative

    const rows = Object.fromEntries(skillTable(log, "fernie", t0 + 50 * H).map((r) => [r.key, r]));
    expect(rows.blend).toMatchObject({ n: 2, maeCm: 3, biasCm: 1 }); // |10−12|, |4−0|
    expect(rows.ecmwf_ifs).toMatchObject({ n: 2, maeCm: 2, biasCm: 2 }); // |14−12|, |2−0|
    expect(rows.gfs_seamless).toMatchObject({ n: 1, maeCm: 6, biasCm: -6 });
  });
});
