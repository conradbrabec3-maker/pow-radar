/**
 * Forecast map layers (PROMPT.md §5.2): the blend evaluated on a coarse lat/lon lattice, then
 * downscaled to every DEM pixel with a lapse rate ("mountain-aware downscaling").
 *
 * How a pixel gets its value:
 *  1. The four lattice points around it each have a blended hourly series (blend.ts) at the
 *     elevation Open-Meteo used for that point (its own 90 m DEM).
 *  2. Each point's value is moved to the PIXEL's elevation: temperature by the lapse rate; snowfall
 *     by re-running snow fraction + snow-to-liquid ratio with the adjusted temperature, so peaks
 *     get snow while valleys get rain. Precipitation water itself is not adjusted.
 *  3. The four values are blended bilinearly, then coloured with the §8.4 bands.
 *
 * Pure functions only; tested in downscale.test.ts.
 */
import { hourlySnowCm, snowFraction, snowLiquidRatio } from "../blend/blend";

/** Standard-atmosphere lapse rate, °C per metre (§5.2: ≈ −6.5 °C/km). */
export const LAPSE_C_PER_M = -0.0065;

/** Elevation levels (m) at which each point's snowfall is precomputed; pixels interpolate between. */
export const SNOW_LEVELS: number[] = Array.from({ length: 21 }, (_, i) => i * 250); // 0 … 5000 m

/**
 * Lattice spacing (degrees) used for tiles at zoom z: about 2.5 points across a tile, so a full map
 * view needs ~6 blocks (~100 points) at any zoom: about 200 Open-Meteo calls, well inside the free
 * 600/min and 10 000/day. z7 (the default view) → 1.125°; finest 0.07° (≈ 5–8 km) at z11+. The
 * precipitation pattern is therefore smoothed at low zoom; the DEM supplies the terrain detail.
 */
export function latticeSpacing(z: number): number {
  return 144 / 2 ** Math.min(Math.max(Math.floor(z), 5), 11);
}

/** Lattice points are grouped into BLOCK×BLOCK blocks; one Open-Meteo request per block. */
export const BLOCK = 4;

export interface LatticePoint {
  i: number;
  j: number;
  lon: number;
  lat: number;
}

export function latticePoint(i: number, j: number, s: number): LatticePoint {
  return { i, j, lon: +(i * s).toFixed(5), lat: +(j * s).toFixed(5) };
}

export interface LonLatBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** Web-Mercator tile → lon/lat bounds. */
export function tileBounds(z: number, x: number, y: number): LonLatBounds {
  const n = 2 ** z;
  const lon = (xx: number) => (xx / n) * 360 - 180;
  const lat = (yy: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * yy) / n))) * 180) / Math.PI;
  return { west: lon(x), east: lon(x + 1), north: lat(y), south: lat(y + 1) };
}

/** Blocks (bi, bj) whose points are needed to interpolate anywhere inside the bounds. */
export function blocksFor(b: LonLatBounds, s: number): Array<[number, number]> {
  const i0 = Math.floor(b.west / s);
  const i1 = Math.floor(b.east / s) + 1;
  const j0 = Math.floor(b.south / s);
  const j1 = Math.floor(b.north / s) + 1;
  const out: Array<[number, number]> = [];
  for (let bi = Math.floor(i0 / BLOCK); bi <= Math.floor(i1 / BLOCK); bi++) {
    for (let bj = Math.floor(j0 / BLOCK); bj <= Math.floor(j1 / BLOCK); bj++) out.push([bi, bj]);
  }
  return out;
}

export function blockPoints(bi: number, bj: number, s: number): LatticePoint[] {
  const pts: LatticePoint[] = [];
  for (let dj = 0; dj < BLOCK; dj++) {
    for (let di = 0; di < BLOCK; di++) pts.push(latticePoint(bi * BLOCK + di, bj * BLOCK + dj, s));
  }
  return pts;
}

/** The blended hourly series a lattice point needs (from blendPoint). */
export interface PointSeries {
  /** Elevation (m) the series are valid at. */
  elevationM: number;
  /** End-of-hour epoch ms. */
  times: number[];
  tempC: Array<number | null>;
  precipMm: Array<number | null>;
  freezingLevelM: Array<number | null>;
  snowDepthM: Array<number | null>;
}

/**
 * Snowfall (cm) at each SNOW_LEVELS elevation for hours ending in (fromMs, toMs]. No wind
 * adjustment on the grid (wind isn't requested, to keep the request small).
 */
export function snowCurve(p: PointSeries, fromMs: number, toMs: number, lapse = LAPSE_C_PER_M): Float32Array {
  const curve = new Float32Array(SNOW_LEVELS.length);
  for (let h = 0; h < p.times.length; h++) {
    const t = p.times[h];
    if (t <= fromMs || t > toMs) continue;
    const P = p.precipMm[h];
    const T = p.tempC[h];
    if (P === null || T === null || P <= 0) continue;
    const FL = p.freezingLevelM[h];
    for (let k = 0; k < SNOW_LEVELS.length; k++) {
      const z = SNOW_LEVELS[k];
      const tz = T + lapse * (z - p.elevationM);
      curve[k] += hourlySnowCm(P, snowFraction(tz, FL, z), snowLiquidRatio(tz, null, null, false));
    }
  }
  return curve;
}

/** Linear interpolation of a SNOW_LEVELS curve at elevation z (clamped to the ends). */
export function curveAt(curve: Float32Array, z: number): number {
  const step = SNOW_LEVELS[1] - SNOW_LEVELS[0];
  const f = Math.min(Math.max(z / step, 0), SNOW_LEVELS.length - 1);
  const k = Math.min(Math.floor(f), SNOW_LEVELS.length - 2);
  const t = f - k;
  return curve[k] * (1 - t) + curve[k + 1] * t;
}

/** Index of the hour whose period contains ms (first hour ending at or after it), or -1. */
export function hourIndex(times: number[], ms: number): number {
  for (let i = 0; i < times.length; i++) if (times[i] >= ms) return i;
  return -1;
}

/**
 * Bilinear blend of four corner values (sw, se, nw, ne) at fractions tx (west→east) and ty
 * (south→north). Missing corners are dropped and the remaining weights renormalized.
 */
export function bilinear(
  sw: number | null,
  se: number | null,
  nw: number | null,
  ne: number | null,
  tx: number,
  ty: number,
): number | null {
  let sum = 0;
  let w = 0;
  const add = (v: number | null, weight: number) => {
    if (v === null || weight <= 0) return;
    sum += v * weight;
    w += weight;
  };
  add(sw, (1 - tx) * (1 - ty));
  add(se, tx * (1 - ty));
  add(nw, (1 - tx) * ty);
  add(ne, tx * ty);
  return w > 0.05 ? sum / w : null;
}

/** Decode a Terrarium DEM pixel: (R × 256 + G + B / 256) − 32768 metres. */
export function terrariumElevation(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

// ---- Colour bands (§8.4) ----

export type RGB = [number, number, number];

export function hexToRgb(hex: string): RGB {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Discrete bands: [threshold, colour] ascending; below the first threshold → transparent (null). */
export function bandColour(v: number, bands: Array<[number, RGB]>): RGB | null {
  if (v < bands[0][0]) return null;
  for (let i = bands.length - 1; i >= 0; i--) if (v >= bands[i][0]) return bands[i][1];
  return null;
}

function lerpRgb(a: RGB, b: RGB, t: number): RGB {
  return [0, 1, 2].map((k) => Math.round(a[k] + (b[k] - a[k]) * t)) as RGB;
}

/** Colour at value v on a continuous ramp of [value, colour] stops (clamped). */
export function rampColour(v: number, stops: Array<[number, RGB]>): RGB {
  if (v <= stops[0][0]) return stops[0][1];
  for (let i = 0; i < stops.length - 1; i++) {
    const [v0, c0] = stops[i];
    const [v1, c1] = stops[i + 1];
    if (v <= v1) return lerpRgb(c0, c1, (v - v0) / (v1 - v0));
  }
  return stops[stops.length - 1][1];
}

/**
 * §5.2 temperature: 2 °C bands from −26 to +10 °C, each coloured at its midpoint on the §8.4 ramp.
 * Returned as discrete bands for bandColour (everything below −26 gets the first band).
 */
export function temperatureBands(stops: Array<[number, RGB]>): Array<[number, RGB]> {
  const out: Array<[number, RGB]> = [[-1000, stops[0][1]]];
  for (let lo = -26; lo < 10; lo += 2) out.push([lo, rampColour(lo + 1, stops)]);
  out.push([10, stops[stops.length - 1][1]]);
  return out;
}

// ---- Forecast radar (model precipitation drawn like radar) ----

/**
 * Water-equivalent rate (mm/h) thresholds for the 7 radar palette steps (§8.4 RADAR). Chosen to
 * line up with the GeoMet snow-rate classes we recolour (≈ 1 cm/h of snow ≈ 1 mm/h of water), so a
 * forecast frame and a radar frame of the same storm look alike.
 */
export const PRECIP_STEPS_MM = [0.1, 0.3, 0.6, 1, 2, 4, 8];

/** Palette step (0–6) for a precipitation rate, or -1 when it's too light to draw. */
export function precipStep(mmPerH: number): number {
  if (!(mmPerH >= PRECIP_STEPS_MM[0])) return -1;
  let k = 0;
  while (k + 1 < PRECIP_STEPS_MM.length && mmPerH >= PRECIP_STEPS_MM[k + 1]) k++;
  return k;
}

/** Snow / mix / rain from the snow fraction (as precipTypeOf in the blend). */
export function precipKind(snowFrac: number): "snow" | "mix" | "rain" {
  return snowFrac >= 0.95 ? "snow" : snowFrac <= 0.05 ? "rain" : "mix";
}
