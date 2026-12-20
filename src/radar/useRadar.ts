import { useCallback, useEffect, useRef, useState } from "react";
import { fetchText, TTL } from "../lib/fetchCached";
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


async function times(layer: string): Promise<{ times: number[]; fetchedAt: number; stale: boolean }> {
  const res = await fetchText(capabilitiesUrl(layer), TTL.geometCapabilities);
  const dim = extractTimeDimension(res.body, layer);
  if (!dim) throw new Error(`No time dimension for ${layer}`);
  return { times: parseTimeDimension(dim), fetchedAt: res.fetchedAt, stale: res.stale };
}

async function loadGeomet(): Promise<Omit<RadarState, "status" | "note">> {
  const [rate, nowcast, type] = await Promise.all([
    times(GEOMET_LAYERS.rate.name),
    times(GEOMET_LAYERS.rateNowcast.name).catch(() => ({ times: [], fetchedAt: 0, stale: false })),
    times(GEOMET_LAYERS.type.name).catch(() => ({ times: [], fetchedAt: 0, stale: false })),
  ]);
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

  const load = useCallback(async () => {
    const my = ++seq.current;
    setState((s) => ({ ...s, status: s.frames.length ? s.status : "loading" }));
    try {
      let next: Omit<RadarState, "status" | "note">;
      let note: string | null = null;
      if (preferGlobal) {
        next = await loadRainViewer();
        note = "Outside Environment Canada radar coverage";
      } else {
        try {
          next = await loadGeomet();
        } catch (err) {
          console.warn("GeoMet radar unavailable, falling back to RainViewer", err);
          next = await loadRainViewer();
          note = "Environment Canada radar unavailable";
        }
      }
      if (my === seq.current) setState({ ...next, status: "ready", note });
    } catch (err) {
      console.error("Radar unavailable", err);
      if (my === seq.current) setState((s) => ({ ...s, status: s.frames.length ? "ready" : "error", stale: true }));
    }
  }, [preferGlobal]);

  const refreshMin = useSettings().radarRefreshMin;
  useEffect(() => {
    if (!active) return;
    void load();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, refreshMin * 60_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [active, load, refreshMin]);

  return { ...state, reload: load };
}
