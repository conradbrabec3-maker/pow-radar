/**
 * Loads and caches blended lattice points for the forecast map layers.
 * One Open-Meteo request per BLOCK×BLOCK block (through the Rust disk cache, 3 h TTL), at most two
 * in flight, and only for blocks a visible tile actually needs.
 */
import { blendPoint } from "../blend/blend";
import { DEFAULT_WEIGHTS } from "../blend/forecast";
import { gridUrl, parseForecastResponse } from "../blend/openMeteo";
import { fetchText, TTL } from "../lib/fetchCached";
import { blockPoints, type PointSeries } from "./downscale";

export interface GridStatus {
  loading: number;
  failed: number;
  loaded: number;
  /** Oldest fetch time among loaded blocks, and whether any came from an expired cache. */
  fetchedAt: number | null;
  stale: boolean;
}

type Block = Map<string, PointSeries | null>;

const blocks = new Map<string, Promise<Block>>();
const meta = new Map<string, { fetchedAt: number; stale: boolean } | "failed" | "loading">();
const listeners = new Set<(s: GridStatus) => void>();

export const pointKey = (s: number, i: number, j: number) => `${s}:${i}:${j}`;
const points = new Map<string, PointSeries | null>();

export function getPoint(s: number, i: number, j: number): PointSeries | null | undefined {
  return points.get(pointKey(s, i, j));
}

export function gridStatus(): GridStatus {
  let loading = 0;
  let failed = 0;
  let loaded = 0;
  let fetchedAt: number | null = null;
  let stale = false;
  for (const m of meta.values()) {
    if (m === "loading") loading++;
    else if (m === "failed") failed++;
    else {
      loaded++;
      fetchedAt = fetchedAt === null ? m.fetchedAt : Math.min(fetchedAt, m.fetchedAt);
      stale ||= m.stale;
    }
  }
  return { loading, failed, loaded, fetchedAt, stale };
}

export function onGridStatus(fn: (s: GridStatus) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const emit = () => {
  const s = gridStatus();
  for (const fn of listeners) fn(s);
};

// One request at a time, at least 1.5 s apart: a block of 16 points costs ~32 Open-Meteo calls and
// the free tier allows 600 per minute (shared with the resort forecasts).
const MAX_IN_FLIGHT = 1;
const MIN_GAP_MS = 1500;
/** After an HTTP 429 the whole queue waits until this time. */
let pausedUntil = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let inFlight = 0;
const queue: Array<() => void> = [];
function schedule<T>(job: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const run = () => {
      inFlight++;
      (async () => {
        const wait = pausedUntil - Date.now();
        if (wait > 0) await sleep(wait);
        return job();
      })()
        .then(resolve, reject)
        .finally(() => {
          setTimeout(() => {
            inFlight--;
            queue.shift()?.();
          }, MIN_GAP_MS);
        });
    };
    if (inFlight < MAX_IN_FLIGHT) run();
    else queue.push(run);
  });
}

async function fetchBlock(url: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetchText(url, TTL.openMeteoGrid);
    } catch (err) {
      // Rate-limited: pause every grid request for a minute, then try again (twice at most).
      if (attempt < 2 && /429/.test(String(err))) {
        pausedUntil = Date.now() + 61_000;
        await sleep(61_000);
        continue;
      }
      throw err;
    }
  }
}

async function loadBlock(s: number, bi: number, bj: number): Promise<Block> {
  const pts = blockPoints(bi, bj, s);
  const res = await fetchBlock(gridUrl(pts));
  const parsed = parseForecastResponse(res.body);
  const out: Block = new Map();
  pts.forEach((p, k) => {
    const d = parsed[k];
    if (!d) return out.set(pointKey(s, p.i, p.j), null);
    const b = blendPoint(d, DEFAULT_WEIGHTS, res.fetchedAt, { windAdjust: false });
    out.set(pointKey(s, p.i, p.j), {
      elevationM: b.elevationM,
      times: b.hourly.map((h) => h.t),
      tempC: b.hourly.map((h) => h.temperatureC),
      precipMm: b.hourly.map((h) => h.precipMm),
      freezingLevelM: b.hourly.map((h) => h.freezingLevelM),
      snowDepthM: b.hourly.map((h) => h.snowDepthM),
    });
  });
  meta.set(`${s}:${bi}:${bj}`, { fetchedAt: res.fetchedAt, stale: res.stale });
  return out;
}

/** Load a block once (per session or until `refreshGrid`); resolves when its points are available. */
export function ensureBlock(s: number, bi: number, bj: number): Promise<Block> {
  const key = `${s}:${bi}:${bj}`;
  let p = blocks.get(key);
  if (!p) {
    meta.set(key, "loading");
    emit();
    p = schedule(() => loadBlock(s, bi, bj)).then(
      (b) => {
        for (const [k, v] of b) points.set(k, v);
        emit();
        return b;
      },
      (err: unknown) => {
        console.error("Forecast grid block failed", key, err);
        meta.set(key, "failed");
        blocks.delete(key); // retry on the next tile request
        emit();
        return new Map() as Block;
      },
    );
    blocks.set(key, p);
  }
  return p;
}

/** Forget loaded blocks so the next render refetches (the disk cache still applies its TTL). */
export function refreshGrid(): void {
  blocks.clear();
  meta.clear();
  points.clear();
  emit();
}
