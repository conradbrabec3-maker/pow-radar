/**
 * BC Automated Snow Weather Stations (PROMPT.md §3.8): observed snow depth.
 *
 * Verified 2026-12-19:
 *  - Hourly current-season data: https://www.env.gov.bc.ca/wsd/data_searches/snow/asws/data/{SD,SW,TA,PC}.csv
 *    (SD snow depth cm, SW snow water equivalent mm, TA air temp °C, PC cumulative precip mm).
 *    One row per hour, header `DATE(UTC),<ID> <Name>,…`, blanks for missing values; ~1 MB each.
 *  - Station locations are bundled in data/asws-stations.json (DataBC WFS layer
 *    WHSE_WATER_MANAGEMENT.SSL_SNOW_ASWS_STNS_SP); 162 active, 142 of them report snow depth.
 * Licence: Open Government Licence – British Columbia.
 */
import stationsJson from "../data/asws-stations.json";
import type { LonLat } from "../types/forecast";

export const ASWS_SD_URL = "https://www.env.gov.bc.ca/wsd/data_searches/snow/asws/data/SD.csv";

export interface Station {
  id: string;
  name: string;
  elevationM: number;
  coord: LonLat;
}

export const STATIONS = stationsJson.stations as Station[];

export interface AswsTable {
  /** Epoch ms (UTC) per row. */
  times: number[];
  /** Station id → values per row (null = missing). */
  columns: Map<string, Array<number | null>>;
}

/** Parse one of the ASWS CSVs. Pure; tested in asws.test.ts. */
export function parseAswsCsv(text: string): AswsTable {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (lines.length === 0 || !lines[0].startsWith("DATE")) throw new Error("Unexpected ASWS CSV header");
  const ids = lines[0]
    .split(",")
    .slice(1)
    .map((h) => h.trim().split(" ")[0]);
  const columns = new Map<string, Array<number | null>>(ids.map((id) => [id, []]));
  const times: number[] = [];
  for (const line of lines.slice(1)) {
    const cells = line.split(",");
    const t = Date.parse(`${cells[0].trim().replace(" ", "T")}:00Z`);
    if (Number.isNaN(t)) continue;
    times.push(t);
    ids.forEach((id, k) => {
      const raw = cells[k + 1]?.trim();
      const v = raw ? Number(raw) : NaN;
      columns.get(id)!.push(Number.isFinite(v) ? v : null);
    });
  }
  return { times, columns };
}

export interface Observation {
  station: Station;
  /** Latest reported value and its time. */
  value: number;
  time: number;
  /** Change since the reading closest to 24 h before `time` (null if none within ±3 h). */
  change24h: number | null;
}

/** Latest observation for a station, with its 24 h change. */
export function latestObservation(table: AswsTable, station: Station, maxAgeMs = 48 * 3_600_000, nowMs = Date.now()): Observation | null {
  const col = table.columns.get(station.id);
  if (!col) return null;
  for (let i = col.length - 1; i >= 0; i--) {
    const v = col[i];
    if (v === null) continue;
    const time = table.times[i];
    if (nowMs - time > maxAgeMs) return null;
    let change24h: number | null = null;
    let best = Infinity;
    for (let k = i - 1; k >= 0; k--) {
      const dt = Math.abs(time - table.times[k] - 24 * 3_600_000);
      if (dt > 3 * 3_600_000) {
        if (time - table.times[k] > 27 * 3_600_000) break;
        continue;
      }
      if (col[k] !== null && dt < best) {
        best = dt;
        change24h = v - col[k]!;
      }
    }
    return { station, value: v, time, change24h };
  }
  return null;
}

/** Great-circle distance in km. */
export function distanceKm(a: LonLat, b: LonLat): number {
  const rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad;
  const dLon = (b[0] - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** Stations within maxKm of a point, nearest first. */
export function nearbyStations(coord: LonLat, maxKm: number, stations = STATIONS): Array<{ station: Station; km: number }> {
  return stations
    .map((station) => ({ station, km: distanceKm(coord, station.coord) }))
    .filter((s) => s.km <= maxKm)
    .sort((a, b) => a.km - b.km);
}
