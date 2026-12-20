/**
 * One ledger of Open-Meteo calls for the whole app: resort forecasts, the map grid and time-zone
 * look-ups all record here, and the map grid (the only bulk user) waits when a window is full.
 *
 * Free tier: 600 calls a minute, 5,000 an hour, 10,000 a day. The pricing FAQ (checked 2026-12-20)
 * counts more than 10 variables, or more than 2 weeks, as extra (fractional) calls, and says nothing
 * about extra locations or models. Testing on 2026-12-20 showed it does count them: about 8 cold
 * loads of 5 resorts + 15 grid blocks used up the hourly 5,000. So each location costs
 * max(1, variables × models / 10).
 *
 * The ledger lives in memory: in the desktop app the Rust disk cache means a restart re-spends
 * almost nothing, and a 429 from the server (with its reason) is the backstop.
 */

export interface Window {
  ms: number;
  limit: number;
}
export type LimitKind = "minute" | "hour" | "day";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
export const FREE_LIMITS: Record<LimitKind, Window> = {
  minute: { ms: MINUTE, limit: 600 },
  hour: { ms: HOUR, limit: 5_000 },
  day: { ms: DAY, limit: 10_000 },
};

type Entry = [time: number, cost: number];
const ledger: Entry[] = [];
let blocked: { until: number; kind: LimitKind } | null = null;

/** Pessimistic call cost of an Open-Meteo forecast URL. */
export function estimateCost(url: string): number {
  let q: URLSearchParams;
  try {
    q = new URL(url).searchParams;
  } catch {
    return 1;
  }
  const count = (k: string) => (q.get(k) ? q.get(k)!.split(",").filter(Boolean).length : 0);
  const locations = Math.max(1, count("latitude"));
  const variables = count("hourly") + count("daily") + count("current");
  const models = Math.max(1, count("models"));
  return locations * Math.max(1, (variables * models) / 10);
}

function prune(now: number): void {
  while (ledger.length && now - ledger[0][0] >= DAY) ledger.shift();
}

/** Record a call as it starts; call the returned function to refund it (answered from cache). */
export function record(cost: number, now = Date.now()): () => void {
  prune(now);
  const e: Entry = [now, cost];
  ledger.push(e);
  return () => {
    e[1] = 0;
  };
}

/** Pure: ms until `cost` more fits under every window's limit, given the history (oldest first). */
export function waitForBudget(history: ReadonlyArray<Entry>, now: number, cost: number, windows: ReadonlyArray<Window>): number {
  let wait = 0;
  for (const w of windows) {
    const live = history.filter(([t]) => now - t < w.ms);
    let left = w.limit - live.reduce((s, [, c]) => s + c, 0);
    if (left >= cost) continue;
    let until = w.ms;
    for (const [t, c] of live) {
      left += c;
      if (left >= cost) {
        until = t + w.ms - now;
        break;
      }
    }
    wait = Math.max(wait, until);
  }
  return wait;
}

/**
 * ms the caller should wait before spending `cost` under `windows`, and which window holds it up.
 * A 429 from the server holds everything until the time it implies.
 */
export function waitFor(cost: number, windows: Record<LimitKind, Window>, now = Date.now()): { ms: number; kind: LimitKind | null } {
  prune(now);
  if (blocked && blocked.until > now) return { ms: blocked.until - now, kind: blocked.kind };
  let best: { ms: number; kind: LimitKind | null } = { ms: 0, kind: null };
  for (const kind of ["minute", "hour", "day"] as const) {
    const ms = waitForBudget(ledger, now, cost, [windows[kind]]);
    if (ms > best.ms) best = { ms, kind };
  }
  return best;
}

/**
 * Pure: when to try again after a 429, from Open-Meteo's reason text ("Minutely / Hourly / Daily API
 * request limit exceeded…"). The windows roll rather than reset on the clock (on 2026-12-20 an
 * hourly 429 at 21:12 UTC was still refused at 22:01), and the server doesn't say when they free
 * up, so retry after 15 min (hourly) or 2 h (daily) and back off again if still refused.
 */
export function retryAfter(reason: string, now: number): { until: number; kind: LimitKind } {
  if (/daily/i.test(reason)) return { until: now + 2 * HOUR, kind: "day" };
  if (/hourly/i.test(reason)) return { until: now + 15 * MINUTE, kind: "hour" };
  return { until: now + 61_000, kind: "minute" };
}

/** Note an HTTP 429 from Open-Meteo; every bulk caller then waits until the limit resets. */
export function noteRateLimited(reason: string, now = Date.now()): void {
  const next = retryAfter(reason, now);
  if (!blocked || next.until > blocked.until) blocked = next;
}

/** The limit the server says we hit, while it lasts. */
export function rateLimited(now = Date.now()): { until: number; kind: LimitKind } | null {
  return blocked && blocked.until > now ? blocked : null;
}
