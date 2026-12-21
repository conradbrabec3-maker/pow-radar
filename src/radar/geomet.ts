/**
 * Environment and Climate Change Canada MSC GeoMet radar (PROMPT.md §3.2).
 *
 * Verified 2026-12-19 with GetCapabilities on https://geo.weather.gc.ca/geomet:
 *  - RADAR_1KM_RSNO            "Radar precipitation rate for snow [cm/h]", time = last 3 h, PT6M.
 *    NOTE: RSNO and RADAR_1KM_RRAI show the SAME echoes (one reflectivity field, two Z-R conversions);
 *    they are not masked by precipitation type. We use RSNO purely as the intensity field.
 *  - Radar_1km_SfcPrecipType   "Radar surface precipitation type", time = last 3 h, PT6M (often one
 *    step behind RSNO). Classes: light/moderate/heavy snow, mix, rain, plus hail and freezing rain.
 *  - Radar_1km_SnowPrecipRate-Extrapolation: nowcast, time = latest + 6..72 min, PT6M; also has a
 *    `reference_time` dimension that defaults to the latest run.
 *  - Styles used: `Radar-Snow_Dis-14colors` (14 discrete classes) and `SfcPrecipType_Dis` (12 classes).
 *  - Responses send `Access-Control-Allow-Origin: *`, so MapLibre can load them as WebGL textures.
 *  - The North American composite includes US radars, so MRMS (§3.3) isn't needed for BC/AB/US-border.
 */

export const GEOMET_WMS = "https://geo.weather.gc.ca/geomet";

export const GEOMET_LAYERS = {
  rate: { name: "RADAR_1KM_RSNO", style: "Radar-Snow_Dis-14colors" },
  rateNowcast: { name: "Radar_1km_SnowPrecipRate-Extrapolation", style: "Radar-Snow_Dis-14colors" },
  type: { name: "Radar_1km_SfcPrecipType", style: "SfcPrecipType_Dis" },
} as const;

export function capabilitiesUrl(layer: string): string {
  return `${GEOMET_WMS}?service=WMS&version=1.3.0&request=GetCapabilities&layer=${encodeURIComponent(layer)}`;
}

/** Parse an ISO-8601 duration like PT6M, PT1H, PT1H30M, P1D into milliseconds. */
export function parseIsoDuration(text: string): number {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(text.trim());
  if (!m) throw new Error(`Unsupported ISO 8601 duration: ${text}`);
  const [, d, h, min, s] = m;
  return (((Number(d ?? 0) * 24 + Number(h ?? 0)) * 60 + Number(min ?? 0)) * 60 + Number(s ?? 0)) * 1000;
}

/**
 * Expand a WMS time dimension value into epoch-ms instants. Handles "start/end/period",
 * comma-separated lists, and lists of intervals.
 */
export function parseTimeDimension(text: string): number[] {
  const out: number[] = [];
  for (const part of text.split(",").map((p) => p.trim()).filter(Boolean)) {
    const pieces = part.split("/");
    if (pieces.length === 3) {
      const start = Date.parse(pieces[0]);
      const end = Date.parse(pieces[1]);
      const step = parseIsoDuration(pieces[2]);
      if (Number.isNaN(start) || Number.isNaN(end) || step <= 0) throw new Error(`Bad time interval: ${part}`);
      for (let t = start; t <= end; t += step) out.push(t);
    } else {
      const t = Date.parse(part);
      if (Number.isNaN(t)) throw new Error(`Bad time value: ${part}`);
      out.push(t);
    }
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

/** Pull the `time` dimension text for one layer out of a GetCapabilities document. */
export function extractTimeDimension(capabilitiesXml: string, layerName: string): string | null {
  // Regex rather than DOMParser so this also runs in tests and workers.
  const escaped = layerName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const layer = new RegExp(`<Name>${escaped}</Name>([\\s\\S]*?)</Layer>`).exec(capabilitiesXml);
  if (!layer) return null;
  const dim = /<Dimension[^>]*name="time"[^>]*>([^<]+)<\/Dimension>/.exec(layer[1]);
  return dim ? dim[1].trim() : null;
}

/** `forecast`: model precipitation after the nowcast (radar/forecastFrames.ts), not radar. */
export type FrameKind = "observed" | "nowcast" | "forecast";

export interface RadarFrame {
  /** Stable id for map sources/layers. */
  key: string;
  kind: FrameKind;
  /** Epoch ms of the frame. */
  time: number;
  /** Minutes relative to the latest observed frame (0 = now). */
  offsetMin: number;
  /** Tile URL template for MapLibre. */
  tiles: string;
}

export interface GeometFrameInput {
  observed: number[];
  nowcast: number[];
  type: number[];
}

export interface FrameOptions {
  /** Minutes between frames shown in the animation. GeoMet has 6-min data; 12 halves the tile load. */
  stepMin?: number;
  /** How far back the animation starts. */
  historyMin?: number;
}

/** Latest instant in `times` that is <= t, or the earliest one if all are later. */
export function nearestAtOrBefore(times: number[], t: number): number | undefined {
  let best: number | undefined;
  for (const x of times) if (x <= t && (best === undefined || x > best)) best = x;
  return best ?? times[0];
}

/** Choose which observed + nowcast instants become animation frames. Pure, so it's tested. */
export function selectFrameTimes(input: GeometFrameInput, opts: FrameOptions = {}) {
  const stepMs = (opts.stepMin ?? 12) * 60_000;
  const historyMs = (opts.historyMin ?? 120) * 60_000;
  const latest = input.observed[input.observed.length - 1];
  if (latest === undefined) return { latest: undefined, observed: [] as number[], nowcast: [] as number[] };

  // Walk back from the latest frame in whole steps, so "Now" is always included.
  const observed = input.observed.filter((t) => latest - t <= historyMs && (latest - t) % stepMs === 0);
  const nowcast = input.nowcast.filter((t) => t > latest && (t - latest) % stepMs === 0);
  return { latest, observed, nowcast };
}

const iso = (t: number) => new Date(t).toISOString().replace(/\.\d{3}Z$/, "Z");

/** Build MapLibre frames that use the `powradar-geomet://` recolouring protocol (see protocol.ts). */
export function buildGeometFrames(input: GeometFrameInput, opts: FrameOptions = {}): RadarFrame[] {
  const { latest, observed, nowcast } = selectFrameTimes(input, opts);
  if (latest === undefined) return [];
  const latestType = input.type[input.type.length - 1];

  const frame = (t: number, kind: FrameKind): RadarFrame => {
    const rateLayer = kind === "observed" ? GEOMET_LAYERS.rate.name : GEOMET_LAYERS.rateNowcast.name;
    // Precip type has no nowcast; reuse the latest observed type for future frames.
    const typeTime = kind === "observed" ? nearestAtOrBefore(input.type, t) : latestType;
    const q = new URLSearchParams({ layer: rateLayer, time: iso(t) });
    if (typeTime !== undefined) q.set("typeTime", iso(typeTime));
    return {
      key: `geomet-${kind}-${t}`,
      kind,
      time: t,
      offsetMin: Math.round((t - latest) / 60_000),
      tiles: `powradar-geomet://{z}/{x}/{y}?${q.toString()}`,
    };
  };

  return [...observed.map((t) => frame(t, "observed")), ...nowcast.map((t) => frame(t, "nowcast"))];
}

/** "Now", "−1h 12m", "+36m". Uses a real minus sign. */
export function formatOffset(offsetMin: number): string {
  if (offsetMin === 0) return "Now";
  const sign = offsetMin < 0 ? "−" : "+";
  const abs = Math.abs(offsetMin);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `${sign}${h ? `${h}h` : ""}${h && m ? " " : ""}${m || !h ? `${m}m` : ""}`;
}

/** EPSG:3857 bbox of an XYZ tile, as "minx,miny,maxx,maxy". */
export function tileBbox3857(z: number, x: number, y: number): string {
  const R = 20037508.342789244;
  const size = (2 * R) / 2 ** z;
  const minx = -R + x * size;
  const maxy = R - y * size;
  return [minx, maxy - size, minx + size, maxy].map((v) => v.toFixed(3)).join(",");
}

export function getMapUrl(layer: string, style: string, time: string, bbox: string, size = 256): string {
  const q = new URLSearchParams({
    service: "WMS",
    version: "1.3.0",
    request: "GetMap",
    layers: layer,
    styles: style,
    crs: "EPSG:3857",
    bbox,
    width: String(size),
    height: String(size),
    format: "image/png",
    transparent: "true",
    time,
  });
  return `${GEOMET_WMS}?${q.toString()}`;
}
