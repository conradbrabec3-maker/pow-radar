/**
 * RainViewer global radar: the fallback (PROMPT.md §3.4).
 *
 * Verified 2026-12-19: https://api.rainviewer.com/public/weather-maps.json returns
 * { host: "https://tilecache.rainviewer.com", radar: { past: [{time, path}] (13 × 10 min), nowcast: [] } }.
 * Tiles: {host}{path}/256/{z}/{x}/{y}/{colour}/{smooth}_{snow}.png, CORS-enabled.
 * Free tier: personal use, max zoom 7, one colour scheme (other scheme numbers return the same image),
 * no nowcast. Must show "Weather data by RainViewer" with a link.
 */
import type { RadarFrame } from "./geomet";

export const RAINVIEWER_INDEX = "https://api.rainviewer.com/public/weather-maps.json";
export const RAINVIEWER_MAX_ZOOM = 7;

interface RainViewerIndex {
  host: string;
  radar?: { past?: Array<{ time: number; path: string }>; nowcast?: Array<{ time: number; path: string }> };
}

export function buildRainViewerFrames(json: string): RadarFrame[] {
  const idx = JSON.parse(json) as RainViewerIndex;
  const past = idx.radar?.past ?? [];
  const nowcast = idx.radar?.nowcast ?? [];
  const latest = past[past.length - 1]?.time;
  if (latest === undefined) return [];
  const frame = (f: { time: number; path: string }, kind: RadarFrame["kind"]): RadarFrame => ({
    key: `rainviewer-${kind}-${f.time}`,
    kind,
    time: f.time * 1000,
    offsetMin: Math.round((f.time - latest) / 60),
    // Colour scheme 2 ("Universal Blue"), smoothing on, snow colours on.
    tiles: `${idx.host}${f.path}/256/{z}/{x}/{y}/2/1_1.png`,
  });
  return [...past.map((f) => frame(f, "observed")), ...nowcast.map((f) => frame(f, "nowcast"))];
}
