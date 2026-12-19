import { useEffect, useState } from "react";
import { fetchText, TTL } from "../lib/fetchCached";
import type { Resort } from "../types/forecast";
import { ASWS_SD_URL, parseAswsCsv, type AswsTable } from "./asws";
import { avalanchePointUrl, parseAvalanche, type AvalancheSummary } from "./avalanche";

const HOUR = 3_600_000;

/** BC snow-station depths (one ~1 MB CSV, cached 1 h). Loaded only while `enabled`. */
export function useAswsDepth(enabled: boolean): { table: AswsTable | null; fetchedAt: number | null; stale: boolean } {
  const [state, setState] = useState<{ table: AswsTable | null; fetchedAt: number | null; stale: boolean }>({
    table: null,
    fetchedAt: null,
    stale: false,
  });
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = () =>
      fetchText(ASWS_SD_URL, TTL.asws)
        .then((r) => alive && setState({ table: parseAswsCsv(r.body), fetchedAt: r.fetchedAt, stale: r.stale }))
        .catch((e: unknown) => console.error("ASWS snow depth failed", e));
    load();
    const t = setInterval(load, HOUR);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [enabled]);
  return state;
}

export type AvalancheState =
  | { status: "loading" }
  | { status: "none" }
  | { status: "error" }
  | { status: "ready"; summary: AvalancheSummary };

/** Today's avalanche danger for the forecast area containing the resort (cached 1 h). */
export function useAvalanche(resort: Resort): AvalancheState {
  const [state, setState] = useState<{ id: string; s: AvalancheState }>({ id: "", s: { status: "loading" } });
  const [lon, lat] = resort.summit.coord;
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetchText(avalanchePointUrl(lon, lat), TTL.avalanche)
        .then((r) => {
          const summary = parseAvalanche(r.body);
          if (alive) setState({ id: resort.id, s: summary ? { status: "ready", summary } : { status: "none" } });
        })
        .catch((e: unknown) => {
          console.error("Avalanche forecast failed", e);
          if (alive) setState({ id: resort.id, s: { status: "error" } });
        });
    load();
    const t = setInterval(load, HOUR);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [resort.id, lon, lat]);
  return state.id === resort.id ? state.s : { status: "loading" };
}
