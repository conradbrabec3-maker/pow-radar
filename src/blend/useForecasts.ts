import { useEffect, useMemo, useRef, useState } from "react";
import { fetchText, TTL } from "../lib/fetchCached";
import type { Resort, ResortForecast } from "../types/forecast";
import { buildResortForecast } from "./forecast";
import { forecastUrl, parseForecastResponse, type PointData } from "./openMeteo";

export interface ForecastEntry {
  status: "loading" | "ready" | "error";
  forecast?: ResortForecast;
  error?: string;
}

interface Raw {
  summit: PointData;
  base: PointData;
  fetchedAt: number;
  stale: boolean;
}

/** Hourly refresh (§7); the 60-min disk cache makes earlier refreshes free. */
const REFRESH_MS = 60 * 60_000;
/** Recompute "next 24 h" etc. from the cached data as the clock moves. */
const RECOMPUTE_MS = 10 * 60_000;

async function loadRaw(resort: Resort): Promise<Raw> {
  // One request per resort: both points, every model.
  const res = await fetchText(forecastUrl([resort.summit, resort.base]), TTL.openMeteo);
  const [summit, base] = parseForecastResponse(res.body);
  if (!summit || !base) throw new Error("Open-Meteo returned too few points");
  return { summit, base, fetchedAt: res.fetchedAt, stale: res.stale };
}

/** Live blended forecasts for the given resorts, keyed by resort id. */
export function useForecasts(resorts: Resort[]): Record<string, ForecastEntry> {
  const [raw, setRaw] = useState<Record<string, Raw | { error: string } | undefined>>({});
  const [now, setNow] = useState(() => Date.now());
  const inflight = useRef(new Set<string>());
  const ids = resorts.map((r) => r.id).join(",");

  useEffect(() => {
    // Results are always applied, even if this effect has since been cleaned up: they are keyed by
    // resort, and dropping them would strand resorts marked in-flight (React StrictMode runs effects twice).
    const load = (force: boolean) => {
      for (const r of resorts) {
        if (inflight.current.has(r.id)) continue;
        if (!force && raw[r.id] && !("error" in raw[r.id]!)) continue;
        inflight.current.add(r.id);
        loadRaw(r)
          .then((d) => setRaw((m) => ({ ...m, [r.id]: d })))
          .catch((e: unknown) => {
            console.error(`Forecast for ${r.name} failed`, e);
            setRaw((m) => (m[r.id] && !("error" in m[r.id]!) ? m : { ...m, [r.id]: { error: String(e) } }));
          })
          .finally(() => inflight.current.delete(r.id));
      }
    };
    load(false);
    const refresh = setInterval(() => document.visibilityState === "visible" && load(true), REFRESH_MS);
    const tick = setInterval(() => setNow(Date.now()), RECOMPUTE_MS);
    return () => {
      clearInterval(refresh);
      clearInterval(tick);
    };
    // `raw` is read only to skip resorts already loaded; re-running on every load would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids]);

  // Memoized: the radar animation re-renders the app twice a second.
  return useMemo(() => {
    const out: Record<string, ForecastEntry> = {};
    for (const r of resorts) {
      const d = raw[r.id];
      if (!d) out[r.id] = { status: "loading" };
      else if ("error" in d) out[r.id] = { status: "error", error: d.error };
      else {
        try {
          out[r.id] = { status: "ready", forecast: buildResortForecast(r, d.summit, d.base, now, d) };
        } catch (e) {
          out[r.id] = { status: "error", error: String(e) };
        }
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raw, now, ids]);
}
