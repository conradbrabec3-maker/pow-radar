/**
 * Run statistics from the DEM (PROMPT.md §5.3): length, vertical, average and maximum slope angle,
 * and aspect. Pure functions; the elevation sampler is passed in. Tested in runStats.test.ts.
 */
import type { LonLat } from "../types/forecast";

export type ElevationFn = (lon: number, lat: number) => number | null;

const R = 6_371_008.8;
const RAD = Math.PI / 180;

/** Local metres per degree at a latitude (equirectangular, fine over a ski run). */
export function metresPerDegree(lat: number): { x: number; y: number } {
  return { x: R * RAD * Math.cos(lat * RAD), y: R * RAD };
}

export function segmentLengthM(a: LonLat, b: LonLat): number {
  const m = metresPerDegree((a[1] + b[1]) / 2);
  return Math.hypot((b[0] - a[0]) * m.x, (b[1] - a[1]) * m.y);
}

const key = (p: LonLat) => `${p[0].toFixed(7)},${p[1].toFixed(7)}`;

/**
 * Join line pieces (e.g. from several vector tiles) into as few chains as possible, matching
 * pieces whose ends share a coordinate; reverses pieces when needed. Duplicate segments are dropped.
 */
export function joinPieces(pieces: LonLat[][]): LonLat[][] {
  // Unique segments first: neighbouring tiles repeat the segments that cross their shared edge.
  const seen = new Set<string>();
  const segs: Array<[LonLat, LonLat]> = [];
  for (const piece of pieces) {
    for (let i = 0; i < piece.length - 1; i++) {
      const a = piece[i];
      const b = piece[i + 1];
      if (key(a) === key(b)) continue;
      const k1 = `${key(a)}|${key(b)}`;
      const k2 = `${key(b)}|${key(a)}`;
      if (seen.has(k1) || seen.has(k2)) continue;
      seen.add(k1);
      segs.push([a, b]);
    }
  }
  const chains: LonLat[][] = segs.map(([a, b]) => [a, b]);
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < chains.length; i++) {
      for (let j = 0; j < chains.length; j++) {
        if (i === j) continue;
        const a = chains[i];
        const b = chains[j];
        let joined: LonLat[] | null = null;
        if (key(a[a.length - 1]) === key(b[0])) joined = [...a, ...b.slice(1)];
        else if (key(a[a.length - 1]) === key(b[b.length - 1])) joined = [...a, ...b.slice(0, -1).reverse()];
        else if (key(a[0]) === key(b[b.length - 1])) joined = [...b, ...a.slice(1)];
        else if (key(a[0]) === key(b[0])) joined = [...b.slice().reverse(), ...a.slice(1)];
        if (joined) {
          chains[i] = joined;
          chains.splice(j, 1);
          merged = true;
          break outer;
        }
      }
    }
  }
  return chains;
}

/** Points every `stepM` metres along a chain (always including both ends). */
export function resample(chain: LonLat[], stepM: number): Array<{ p: LonLat; d: number }> {
  const out: Array<{ p: LonLat; d: number }> = [{ p: chain[0], d: 0 }];
  let dist = 0;
  let next = stepM;
  for (let i = 0; i < chain.length - 1; i++) {
    const a = chain[i];
    const b = chain[i + 1];
    const len = segmentLengthM(a, b);
    while (len > 0 && next <= dist + len) {
      const t = (next - dist) / len;
      out.push({ p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], d: next });
      next += stepM;
    }
    dist += len;
  }
  if (dist - out[out.length - 1].d > 1) out.push({ p: chain[chain.length - 1], d: dist });
  return out;
}

export interface RunStats {
  lengthM: number;
  verticalM: number;
  topM: number;
  bottomM: number;
  avgSlopeDeg: number;
  maxSlopeDeg: number;
  /** Direction the slope faces (downhill), degrees from north, or null on flat ground. */
  aspectDeg: number | null;
}

/** Window over which the steepest pitch is measured: shorter windows mostly measure DEM noise. */
export const MAX_SLOPE_WINDOW_M = 30;

/**
 * Stats for a run made of one or more chains. Length is horizontal. Average slope = total descent
 * over length along the fall of each chain; max slope = steepest MAX_SLOPE_WINDOW_M stretch;
 * aspect = slope-weighted mean of the terrain's downhill direction at every sample.
 */
export function runStats(chains: LonLat[][], elev: ElevationFn, stepM = 10): RunStats | null {
  let lengthM = 0;
  let descent = 0;
  let top = -Infinity;
  let bottom = Infinity;
  let maxSlope = 0;
  let ax = 0;
  let ay = 0;
  for (const chain of chains) {
    if (chain.length < 2) continue;
    const samples = resample(chain, stepM)
      .map((s) => ({ ...s, z: elev(s.p[0], s.p[1]) }))
      .filter((s): s is { p: LonLat; d: number; z: number } => s.z !== null);
    if (samples.length < 2) continue;
    const len = samples[samples.length - 1].d - samples[0].d;
    lengthM += len;
    const zs = samples.map((s) => s.z);
    top = Math.max(top, ...zs);
    bottom = Math.min(bottom, ...zs);
    descent += Math.abs(zs[0] - zs[zs.length - 1]);

    const w = Math.max(1, Math.round(MAX_SLOPE_WINDOW_M / stepM));
    for (let i = 0; i + w < samples.length; i++) {
      const dz = Math.abs(samples[i + w].z - samples[i].z);
      const dd = samples[i + w].d - samples[i].d;
      if (dd > 0) maxSlope = Math.max(maxSlope, Math.atan(dz / dd) / RAD);
    }

    // Terrain aspect from central differences (±15 m) at each sample.
    for (const s of samples) {
      const m = metresPerDegree(s.p[1]);
      const h = 15;
      const ze = elev(s.p[0] + h / m.x, s.p[1]);
      const zw = elev(s.p[0] - h / m.x, s.p[1]);
      const zn = elev(s.p[0], s.p[1] + h / m.y);
      const zs2 = elev(s.p[0], s.p[1] - h / m.y);
      if (ze === null || zw === null || zn === null || zs2 === null) continue;
      const dzdx = (ze - zw) / (2 * h);
      const dzdy = (zn - zs2) / (2 * h);
      // Downhill vector = −gradient; weight by its steepness.
      ax += -dzdx;
      ay += -dzdy;
    }
  }
  if (lengthM <= 0) return null;
  const aspectDeg = Math.hypot(ax, ay) < 1e-6 ? null : (Math.atan2(ax, ay) / RAD + 360) % 360;
  return {
    lengthM,
    verticalM: top - bottom,
    topM: top,
    bottomM: bottom,
    avgSlopeDeg: Math.atan(descent / lengthM) / RAD,
    maxSlopeDeg: maxSlope,
    aspectDeg,
  };
}

const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
export function aspectName(deg: number): string {
  return COMPASS[Math.round(deg / 45) % 8];
}
