import { useCallback, useEffect, useRef, useState } from "react";
import { fetchText, peekCached, TTL, type FetchResult } from "../lib/fetchCached";
import {
  buildGeometFrames,
  capabilitiesUrl,
  extractTimeDimension,
  GEOMET_LAYERS,
  parseTimeDimension,
  type RadarFrame,
} from "./geomet";
import { useSettings } from "../settings/settings";
import { buildRainViewerFrames, RAINVIEWER_INDEX } from "./rainviewer";

export type RadarSource = "geomet" | "rainviewer";

export interface RadarState {
  status: "idle" | "loading" | "ready" | "error";
  source: RadarSource | null;
  frames: RadarFrame[];
  /** Index of the latest observed frame ("Now"). */
  nowIndex: number;
  /** When the frame list was fetched (epoch ms). */
  fetchedAt: number | null;
  /** True if the list came from an expired cache because the network failed. */
  stale: boolean;
  /** Why GeoMet isn't being used, when we fell back. */
  note: string | null;
}


/**
 * GeoMet's GetCapabilities can take 15–60 s when its servers are busy (measured 2026-12-20), so:
 * show the last frame list from the cache at once if it is under 30 min old, and if GeoMet still
 * hasn't answered after 8 s with nothing on screen, show RainViewer until it does.
 */
const PEEK_MAX_AGE_SECS = 30 * 60;
const GEOMET_SLOW_MS = 8000;

type Mode = "network" | "peek";

async function times(layer: string, mode: Mode = "network"): Promise<{ times: number[]; fetchedAt: number; stale: boolean }> {
  const url = capabilitiesUrl(layer);
  let res: FetchResult | null;
  if (mode === "peek") {
    res = await peekCached(url, PEEK_MAX_AGE_SECS);
    if (!res) throw new Error("No recent cached frame list");
  } else res = await fetchText(url, TTL.geometCapabilities);
  const dim = extractTimeDimension(res.body, layer);
  if (!dim) throw new Error(`No time dimension for ${layer}`);
  return { times: parseTimeDimension(dim), fetchedAt: res.fetchedAt, stale: res.stale };
}

async function loadGeomet(mode: Mode = "network"): Promise<Omit<RadarState, "status" | "note">> {
  const none = { times: [] as number[], fetchedAt: 0, stale: false };
  const nowcastP = times(GEOMET_LAYERS.rateNowcast.name, mode).catch(() => none);
  const [rate, type] = await Promise.all([
    times(GEOMET_LAYERS.rate.name, mode),
    times(GEOMET_LAYERS.type.name, mode).catch(() => none),
  ]);
  // The nowcast is extra: don't hold the observed radar back more than 3 s for it.
  const nowcast = await Promise.race([nowcastP, new Promise<typeof none>((r) => setTimeout(() => r(none), 3000))]);
  const frames = buildGeometFrames({ observed: rate.times, nowcast: nowcast.times, type: type.times });
  if (!frames.length) throw new Error("GeoMet returned no radar frames");
  return {
    source: "geomet",
    frames,
    nowIndex: frames.filter((f) => f.kind === "observed").length - 1,
    fetchedAt: rate.fetchedAt,
    stale: rate.stale,
  };
}

async function loadRainViewer(): Promise<Omit<RadarState, "status" | "note">> {
  const res = await fetchText(RAINVIEWER_INDEX, TTL.rainviewerIndex);
  const frames = buildRainViewerFrames(res.body);
  if (!frames.length) throw new Error("RainViewer returned no radar frames");
  return {
    source: "rainviewer",
    frames,
    nowIndex: frames.filter((f) => f.kind === "observed").length - 1,
    fetchedAt: res.fetchedAt,
    stale: res.stale,
  };
}

/**
 * Loads radar frames while `active`, refreshing every 5 min while the window is visible (§7).
 * GeoMet is primary; RainViewer is used when `preferGlobal` (map is outside North America) or
 * when GeoMet fails.
 */
export function useRadar(active: boolean, preferGlobal: boolean): RadarState & { reload: () => void } {
  const [state, setState] = useState<RadarState>({
    status: "idle",
    source: null,
    frames: [],
    nowIndex: 0,
    fetchedAt: null,
    stale: false,
    note: null,
  });
  const seq = useRef(0);
  const shown = useRef<{ source: RadarSource; at: number } | null>(null);

  const load = useCallback(async () => {
    const my = ++seq.current;
    const show = (next: Omit<RadarState, "status" | "note">, note: string | null) => {
      if (my !== seq.current) return;
      shown.current = { source: next.source!, at: Date.now() };
      setState({ ...next, status: "ready", note });
    };
    setState((s) => ({ ...s, status: s.frames.length ? s.status : "loading" }));
    try {
      if (preferGlobal) {
        show(await loadRainViewer(), "Outside Environment Canada radar coverage");
        return;
      }
      // Something on screen fast: the cached frame list, or RainViewer if GeoMet is slow.
      if (!shown.current) {
        try {
          show(await loadGeomet("peek"), null);
        } catch {
          /* no recent cached list */
        }
      }
      const slow = setTimeout(() => {
        if (shown.current || my !== seq.current) return;
        loadRainViewer()
          .then((rv) => {
            if (!shown.current || shown.current.source === "rainviewer") show(rv, "Environment Canada radar is slow to respond. Showing RainViewer until it does.");
          })
          .catch(() => undefined);
      }, GEOMET_SLOW_MS);
      try {
        show(await loadGeomet(), null);
      } catch (err) {
        console.warn("GeoMet radar unavailable, falling back to RainViewer", err);
        show(await loadRainViewer(), "Environment Canada radar unavailable");
      } finally {
        clearTimeout(slow);
      }
    } catch (err) {
      console.error("Radar unavailable", err);
      if (my === seq.current) setState((s) => ({ ...s, status: s.frames.length ? "ready" : "error", stale: true }));
    }
  }, [preferGlobal]);

  const refreshMin = useSettings().radarRefreshMin;
  useEffect(() => {
    if (!active) return;
    // Coming back to the radar: keep the frames on screen unless they're due for a refresh.
    const s = shown.current;
    const fresh = !!s && Date.now() - s.at < refreshMin * 60_000 && (s.source === "rainviewer") === preferGlobal;
    if (!fresh) void load();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, refreshMin * 60_000);
    const onVisible = () => {
      if (document.visibilityState === "visible" && shown.current && Date.now() - shown.current.at >= refreshMin * 60_000) void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, load, refreshMin]);

  return { ...state, reload: load };
}
