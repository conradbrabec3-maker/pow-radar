/**
 * Elevation sampler over AWS Terrain Tiles (Terrarium), for run statistics. Tiles are fetched once
 * and kept in a small cache; sampling is bilinear.
 */
import { terrariumElevation } from "../grid/downscale";
import type { ElevationFn } from "./runStats";

const URL_BASE = "https://elevation-tiles-prod.s3.amazonaws.com/terrarium";
/** z14 ≈ 6 m per pixel at 51° N (the source data in Canada is CDEM, ~20 m). */
export const DEM_ZOOM = 14;
const SIZE = 256;
const cache = new Map<string, Promise<Float32Array | null>>();

function tileKey(z: number, x: number, y: number) {
  return `${z}/${x}/${y}`;
}

function loadTile(z: number, x: number, y: number): Promise<Float32Array | null> {
  const k = tileKey(z, x, y);
  let p = cache.get(k);
  if (!p) {
    p = (async () => {
      const res = await fetch(`${URL_BASE}/${k}.png`);
      if (!res.ok) return null;
      const bmp = await createImageBitmap(await res.blob());
      const ctx = new OffscreenCanvas(SIZE, SIZE).getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(bmp, 0, 0);
      bmp.close();
      const px = ctx.getImageData(0, 0, SIZE, SIZE).data;
      const out = new Float32Array(SIZE * SIZE);
      for (let i = 0; i < out.length; i++) out[i] = terrariumElevation(px[4 * i], px[4 * i + 1], px[4 * i + 2]);
      return out;
    })().catch(() => null);
    cache.set(k, p);
    if (cache.size > 200) cache.delete(cache.keys().next().value!);
  }
  return p;
}

/** Fractional global pixel coordinates of a lon/lat at zoom z. */
function worldPixel(lon: number, lat: number, z: number): [number, number] {
  const n = 2 ** z * SIZE;
  const x = ((lon + 180) / 360) * n;
  const s = Math.sin((lat * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
  return [x, y];
}

/**
 * Load every DEM tile under a bbox (with a margin) and return a synchronous sampler over them.
 * Points outside the loaded tiles return null.
 */
export async function elevationSampler(bbox: [number, number, number, number], z = DEM_ZOOM): Promise<ElevationFn> {
  const [w, s, e, n] = bbox;
  const [x0, y0] = worldPixel(w, n, z).map((v) => Math.floor(v / SIZE) - 0);
  const [x1, y1] = worldPixel(e, s, z).map((v) => Math.floor(v / SIZE));
  const tiles = new Map<string, Float32Array | null>();
  const jobs: Array<Promise<void>> = [];
  for (let x = x0 - 1; x <= x1 + 1; x++) {
    for (let y = y0 - 1; y <= y1 + 1; y++) jobs.push(loadTile(z, x, y).then((t) => void tiles.set(tileKey(z, x, y), t)));
  }
  await Promise.all(jobs);

  const pixel = (gx: number, gy: number): number | null => {
    const tx = Math.floor(gx / SIZE);
    const ty = Math.floor(gy / SIZE);
    const t = tiles.get(tileKey(z, tx, ty));
    if (!t) return null;
    return t[(gy - ty * SIZE) * SIZE + (gx - tx * SIZE)];
  };
  return (lon, lat) => {
    const [fx, fy] = worldPixel(lon, lat, z);
    const gx = Math.floor(fx - 0.5);
    const gy = Math.floor(fy - 0.5);
    const tx = fx - 0.5 - gx;
    const ty = fy - 0.5 - gy;
    const a = pixel(gx, gy);
    const b = pixel(gx + 1, gy);
    const c = pixel(gx, gy + 1);
    const d = pixel(gx + 1, gy + 1);
    if (a === null || b === null || c === null || d === null) return null;
    return a * (1 - tx) * (1 - ty) + b * tx * (1 - ty) + c * (1 - tx) * ty + d * tx * ty;
  };
}
