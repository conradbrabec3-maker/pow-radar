/**
 * Loads and caches blended lattice points for the forecast map layers.
 * One Open-Meteo request per BLOCK×BLOCK block (through the Rust disk cache, 3 h TTL), within a
 * rolling per-minute budget, and only for blocks a visible tile (or a prefetch of the view) needs.
 */
import { blendPoint } from "../blend/blend";
import { DEFAULT_WEIGHTS } from "../blend/forecast";
import { gridUrl, parseForecastResponse } from "../blend/openMeteo";
import { fetchText, TTL } from "../lib/fetchCached";
import { FREE_LIMITS, rateLimited, waitFor, type LimitKind, type Window } from "../lib/openMeteoBudget";
import { blockPoints, blocksFor, latticeSpacing, tileBounds, type PointSeries } from "./downscale";

export interface GridStatus {
  /** Blocks requested and not finished, including `waiting`. */
  loading: number;
  /** Blocks queued until the per-minute request budget frees up. */
  waiting: number;
  /** The free-tier limit holding the grid back (ours or the server's), and when it frees up. */
  limited: { kind: LimitKind; until: number } | null;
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
  const server = rateLimited();
  return { loading, waiting: queue.length, failed, loaded, fetchedAt, stale, limited: server ?? limited };
}

export function onGridStatus(fn: (s: GridStatus) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const emit = () => {
  const s = gridStatus();
  for (const fn of listeners) fn(s);
};

// Spend from the app-wide Open-Meteo ledger (lib/openMeteoBudget.ts) instead of spacing requests
// out: a whole view (usually 10–16 blocks) loads at once. A block is 16 points × (4 variables ×
// 5 models) ≈ 32 calls; cached blocks cost nothing. The grid leaves a fifth of each free limit for
// resort forecasts, so panning about can never starve the resort panel.
export const BLOCK_COST = 32;
const GRID_LIMITS: Record<LimitKind, Window> = {
  minute: { ms: FREE_LIMITS.minute.ms, limit: 480 },
  hour: { ms: FREE_LIMITS.hour.ms, limit: 4_000 },
  day: { ms: FREE_LIMITS.day.ms, limit: 8_000 },
};
/** Queued blocks wait for the minute window; past this they fail now and retry when the map moves. */
const MAX_QUEUE_WAIT_MS = 2 * 60_000;
const MAX_IN_FLIGHT = 4;
let inFlight = 0;
const queue: Array<{ run: () => void; drop: (err: Error) => void }> = [];
let pumpTimer: ReturnType<typeof setTimeout> | null = null;
/** The limit holding the grid back, for the legend; null when nothing is. */
let limited: { kind: LimitKind; until: number } | null = null;

function pump(): void {
  limited = null;
  while (inFlight < MAX_IN_FLIGHT && queue.length) {
    const wait = waitFor(BLOCK_COST, GRID_LIMITS);
    if (wait.ms > 0) {
      limited = { kind: wait.kind ?? "minute", until: Date.now() + wait.ms };
      if (wait.ms > MAX_QUEUE_WAIT_MS) {
        // An hour or a day: don't hold tile requests open that long.
        for (const job of queue.splice(0)) job.drop(new Error(`Open-Meteo ${limited.kind} limit`));
      } else if (!pumpTimer) {
        pumpTimer = setTimeout(() => {
          pumpTimer = null;
          pump();
        }, wait.ms + 50);
      }
      emit();
      return;
    }
    inFlight++;
    queue.shift()!.run();
    emit();
  }
}

/** Run `job` when a request slot and budget are free (fetchText records the cost as it starts). */
function schedule<T>(job: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    queue.push({
      run: () => {
        job()
          .then(resolve, reject)
          .finally(() => {
            inFlight--;
            pump();
          });
      },
      drop: reject,
    });
    pump();
    emit(); // `waiting` changed
  });
}

async function fetchBlock(url: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetchText(url, TTL.openMeteoGrid);
    } catch (err) {
      // Rate-limited anyway (fetchText noted the reason): after a minute limit, wait it out and try
      // again, twice at most. After an hourly or daily one, fail; the legend says when it resets.
      const hit = /\b429\b/.test(String(err)) ? rateLimited() : null;
      if (attempt < 2 && hit?.kind === "minute") {
        await new Promise((r) => setTimeout(r, hit.until - Date.now()));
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

/**
 * Load the blocks a forecast layer would need for this view, before the user switches to one, so the
 * switch is instant. MapLibre draws 256-px raster tiles one level finer than the map's zoom number,
 * so this walks exactly the tiles it will request and asks for the same blocks `renderGridTile` does.
 */
export function prefetchView(bounds: { west: number; south: number; east: number; north: number }, zoom: number, minZoom: number): void {
  const z = Math.min(12, Math.round(zoom + 1));
  if (z < minZoom) return;
  const s = latticeSpacing(z);
  const missing = blocksForView(bounds, z).filter(([bi, bj]) => !blocks.has(`${s}:${bi}:${bj}`));
  // A guess at what the user will look at next: only when it fits the budget without waiting.
  if (!missing.length || waitFor(BLOCK_COST * missing.length, GRID_LIMITS).ms > 0) return;
  for (const [bi, bj] of missing) void ensureBlock(s, bi, bj);
}

/** The lattice blocks every tile covering `bounds` at tile zoom `z` needs (pure; tested). */
export function blocksForView(bounds: { west: number; south: number; east: number; north: number }, z: number): Array<[number, number]> {
  const n = 2 ** z;
  const tx = (lon: number) => Math.min(n - 1, Math.max(0, Math.floor(((lon + 180) / 360) * n)));
  const ty = (lat: number) => {
    const r = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180;
    return Math.min(n - 1, Math.max(0, Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)));
  };
  const s = latticeSpacing(z);
  const seen = new Set<string>();
  const out: Array<[number, number]> = [];
  for (let x = tx(bounds.west); x <= tx(bounds.east); x++) {
    for (let y = ty(bounds.north); y <= ty(bounds.south); y++) {
      for (const [bi, bj] of blocksFor(tileBounds(z, x, y), s)) {
        const k = `${bi}:${bj}`;
        if (!seen.has(k)) {
          seen.add(k);
          out.push([bi, bj]);
        }
      }
    }
  }
  return out;
}
