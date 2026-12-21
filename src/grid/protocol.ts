/**
 * `powradar-grid://{z}/{x}/{y}?layer=snowfall&from=…&to=…`  (or `layer=temperature|snowDepth&at=…`)
 *
 * MapLibre custom protocol for the forecast layers (§5.2). For each tile: fetch the Terrarium DEM
 * tile, make sure the lattice blocks around it are loaded (gridStore), then compute every pixel's
 * value at its own elevation (downscale.ts) and colour it with the §8.4 bands.
 */
import { addProtocol } from "maplibre-gl";
import { RADAR, SNOW_DEPTH_BANDS, SNOWFALL_BANDS, TEMPERATURE_STOPS } from "../map/palettes";
import { snowFraction } from "../blend/blend";
import {
  bandColour,
  bilinear,
  blocksFor,
  curveAt,
  hexToRgb,
  hourIndex,
  LAPSE_C_PER_M,
  latticeSpacing,
  precipKind,
  precipStep,
  snowCurve,
  temperatureBands,
  terrariumElevation,
  tileBounds,
  type PointSeries,
  type RGB,
} from "./downscale";
import { Lru } from "../lib/lru";
import { ensureBlock, getPoint } from "./gridStore";

const SIZE = 256;
/** Forecast layers aren't drawn below this zoom (too many grid points for a whole continent). */
export const GRID_MIN_ZOOM = 5;
const DEM_URL = "https://elevation-tiles-prod.s3.amazonaws.com/terrarium";

const SNOWFALL = SNOWFALL_BANDS.map(([v, c]) => [v, hexToRgb(c)] as [number, RGB]);
const DEPTH = SNOW_DEPTH_BANDS.map(([v, c]) => [v, hexToRgb(c)] as [number, RGB]);
const TEMPERATURE = temperatureBands(TEMPERATURE_STOPS.map(([v, c]) => [v, hexToRgb(c)] as [number, RGB]));

/** `precip`: the forecast-radar frames (model precipitation rate drawn in the radar palette). */
export type GridLayer = "snowfall" | "temperature" | "snowDepth" | "precip";
const RADAR_RGB = {
  snow: RADAR.snow.map(hexToRgb),
  mix: RADAR.mix.map(hexToRgb),
  rain: RADAR.rain.map(hexToRgb),
};

/** Decoded DEM tiles (256 KB each), so changing layer or time doesn't re-download and re-decode them. */
const demCache = new Lru<string, Float32Array>(96);

async function loadDem(z: number, x: number, y: number, signal: AbortSignal): Promise<Float32Array> {
  const key = `${z}/${x}/${y}`;
  const hit = demCache.get(key);
  if (hit) return hit;
  const res = await fetch(`${DEM_URL}/${z}/${x}/${y}.png`, { signal });
  if (!res.ok) throw new Error(`DEM tile ${z}/${x}/${y}: HTTP ${res.status}`);
  const bmp = await createImageBitmap(await res.blob());
  const ctx = new OffscreenCanvas(SIZE, SIZE).getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, SIZE, SIZE);
  bmp.close();
  const px = ctx.getImageData(0, 0, SIZE, SIZE).data;
  const out = new Float32Array(SIZE * SIZE);
  for (let k = 0; k < out.length; k++) out[k] = terrariumElevation(px[4 * k], px[4 * k + 1], px[4 * k + 2]);
  demCache.set(key, out);
  return out;
}

// Snowfall curves are reused by every tile that touches a point; keyed by point + window.
const curveCache = new Map<PointSeries, { key: string; curve: Float32Array }>();
function curveFor(p: PointSeries, from: number, to: number): Float32Array {
  const key = `${from}:${to}`;
  const hit = curveCache.get(p);
  if (hit?.key === key) return hit.curve;
  const curve = snowCurve(p, from, to);
  curveCache.set(p, { key, curve });
  return curve;
}

/** Value of one lattice point at elevation z, or null if it has no data. */
type PointValue = (z: number) => number | null;

function pointValue(p: PointSeries | null | undefined, layer: GridLayer, q: URLSearchParams): PointValue | null {
  if (!p) return null;
  if (layer === "snowfall") {
    const curve = curveFor(p, Number(q.get("from")), Number(q.get("to")));
    return (z) => curveAt(curve, z);
  }
  const h = hourIndex(p.times, Number(q.get("at")));
  if (h < 0) return null;
  if (layer === "temperature") {
    const t = p.tempC[h];
    return t === null ? null : (z) => t + LAPSE_C_PER_M * (z - p.elevationM);
  }
  const d = p.snowDepthM[h];
  return d === null ? null : () => d * 100;
}

const empty = () => createImageBitmap(new ImageData(SIZE, SIZE));

export async function renderGridTile(
  z: number,
  x: number,
  y: number,
  layer: GridLayer,
  q: URLSearchParams,
  signal: AbortSignal,
): Promise<ImageBitmap> {
  if (z < GRID_MIN_ZOOM) return empty();
  const s = latticeSpacing(z);
  const b = tileBounds(z, x, y);
  const [dem] = await Promise.all([loadDem(z, x, y, signal), ...blocksFor(b, s).map(([bi, bj]) => ensureBlock(s, bi, bj))]);

  // Point values for the lattice cells this tile spans (+1 on each side).
  const i0 = Math.floor(b.west / s);
  const j0 = Math.floor(b.south / s);
  const ni = Math.floor(b.east / s) - i0 + 2;
  const nj = Math.floor(b.north / s) - j0 + 2;
  if (layer === "precip") return renderPrecip(dem, z, y, b, s, i0, j0, ni, nj, Number(q.get("at")));
  const vals: Array<PointValue | null> = [];
  for (let dj = 0; dj < nj; dj++) {
    for (let di = 0; di < ni; di++) vals.push(pointValue(getPoint(s, i0 + di, j0 + dj), layer, q));
  }
  if (vals.every((v) => v === null)) return empty();

  const bands = layer === "snowfall" ? SNOWFALL : layer === "temperature" ? TEMPERATURE : DEPTH;
  // Topo "Fresh snow" overlay (§5.3): one purple, more opaque with more snow (1 → 25 cm).
  const fresh = layer === "snowfall" && q.get("style") === "fresh";
  const out = new ImageData(SIZE, SIZE);
  const px = out.data;
  const n = 2 ** z;
  let any = false;
  for (let py = 0; py < SIZE; py++) {
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + (py + 0.5) / SIZE)) / n))) * 180) / Math.PI;
    const fj = lat / s - j0;
    const cj = Math.min(Math.max(Math.floor(fj), 0), nj - 2);
    const ty = fj - cj;
    for (let pxl = 0; pxl < SIZE; pxl++) {
      const k = py * SIZE + pxl;
      const elev = dem[k];
      if (elev <= 0) continue; // sea: leave transparent
      const lon = b.west + ((pxl + 0.5) / SIZE) * (b.east - b.west);
      const fi = lon / s - i0;
      const ci = Math.min(Math.max(Math.floor(fi), 0), ni - 2);
      const tx = fi - ci;
      const at = (di: number, dj: number) => vals[(cj + dj) * ni + ci + di]?.(elev) ?? null;
      const v = bilinear(at(0, 0), at(1, 0), at(0, 1), at(1, 1), tx, ty);
      if (v === null) continue;
      if (fresh) {
        if (v < 1) continue;
        px[4 * k] = 139;
        px[4 * k + 1] = 92;
        px[4 * k + 2] = 246;
        px[4 * k + 3] = Math.round(60 + Math.min(v / 25, 1) * 170);
        any = true;
        continue;
      }
      const c = bandColour(v, bands);
      if (!c) continue;
      px[4 * k] = c[0];
      px[4 * k + 1] = c[1];
      px[4 * k + 2] = c[2];
      px[4 * k + 3] = 255;
      any = true;
    }
  }
  return any ? createImageBitmap(out) : empty();
}

/**
 * A forecast-radar tile: the hour's precipitation (blended water, interpolated between lattice
 * points) coloured snow / mix / rain from the temperature moved to each pixel's elevation, like the
 * snowfall layer. Unlike the other layers it also draws over the sea, so storms can be seen coming in.
 */
async function renderPrecip(
  dem: Float32Array,
  z: number,
  y: number,
  b: { west: number; east: number },
  s: number,
  i0: number,
  j0: number,
  ni: number,
  nj: number,
  at: number,
): Promise<ImageBitmap> {
  type Cell = { p: number; t: number | null; fl: number | null; z: number };
  const cells: Array<Cell | null> = [];
  for (let dj = 0; dj < nj; dj++) {
    for (let di = 0; di < ni; di++) {
      const pt = getPoint(s, i0 + di, j0 + dj);
      const h = pt ? hourIndex(pt.times, at) : -1;
      const p = h >= 0 ? pt!.precipMm[h] : null;
      cells.push(p === null || h < 0 ? null : { p, t: pt!.tempC[h], fl: pt!.freezingLevelM[h], z: pt!.elevationM });
    }
  }
  if (cells.every((c) => c === null || c.p < 0.05)) return empty();

  const out = new ImageData(SIZE, SIZE);
  const px = out.data;
  const n = 2 ** z;
  let any = false;
  for (let py = 0; py < SIZE; py++) {
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + (py + 0.5) / SIZE)) / n))) * 180) / Math.PI;
    const fj = lat / s - j0;
    const cj = Math.min(Math.max(Math.floor(fj), 0), nj - 2);
    const ty = fj - cj;
    for (let pxl = 0; pxl < SIZE; pxl++) {
      const k = py * SIZE + pxl;
      const lon = b.west + ((pxl + 0.5) / SIZE) * (b.east - b.west);
      const fi = lon / s - i0;
      const ci = Math.min(Math.max(Math.floor(fi), 0), ni - 2);
      const tx = fi - ci;
      const c = (di: number, dj: number) => cells[(cj + dj) * ni + ci + di];
      const water = bilinear(c(0, 0)?.p ?? null, c(1, 0)?.p ?? null, c(0, 1)?.p ?? null, c(1, 1)?.p ?? null, tx, ty);
      if (water === null) continue;
      const step = precipStep(water);
      if (step < 0) continue;
      const elev = Math.max(0, dem[k]);
      const tAt = (cell: Cell | null) => (cell?.t == null ? null : cell.t + LAPSE_C_PER_M * (elev - cell.z));
      const temp = bilinear(tAt(c(0, 0)), tAt(c(1, 0)), tAt(c(0, 1)), tAt(c(1, 1)), tx, ty);
      const fl = bilinear(c(0, 0)?.fl ?? null, c(1, 0)?.fl ?? null, c(0, 1)?.fl ?? null, c(1, 1)?.fl ?? null, tx, ty);
      const kind = temp === null ? "snow" : precipKind(snowFraction(temp, fl, elev));
      const col = RADAR_RGB[kind][step];
      px[4 * k] = col[0];
      px[4 * k + 1] = col[1];
      px[4 * k + 2] = col[2];
      px[4 * k + 3] = 255;
      any = true;
    }
  }
  return any ? createImageBitmap(out) : empty();
}

let installed = false;

export function installGridProtocol(): void {
  if (installed) return;
  installed = true;
  addProtocol("powradar-grid", async (params, abort) => {
    const m = /^powradar-grid:\/\/(\d+)\/(\d+)\/(\d+)\?(.*)$/.exec(params.url);
    if (!m) throw new Error(`Bad grid tile URL: ${params.url}`);
    const q = new URLSearchParams(m[4]);
    const layer = (q.get("layer") ?? "snowfall") as GridLayer;
    return { data: await renderGridTile(Number(m[1]), Number(m[2]), Number(m[3]), layer, q, abort.signal) };
  });
}
