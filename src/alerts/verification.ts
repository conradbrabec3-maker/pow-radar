/**
 * Forecast verification log (PROMPT.md §6.7). Once per resort per local day, the blend's and each
 * model's next-24 h summit snowfall is stored. When the 24 h are over, the observed new snow at the
 * nearest BC snow station (rise in snow depth, ASWS) is added. A per-model mean absolute error and
 * bias over the last 30 days is then shown on the "Forecast accuracy" screen.
 *
 * Caveats (also shown in the UI): stations are rarely at the summit, and a depth rise undercounts
 * new snow when the pack settles. The numbers compare models with each other more than with truth.
 * Weight nudging (§6.7 "optionally") is NOT applied yet: it needs weeks of matched days.
 */
import type { AswsTable } from "../obs/asws";

export interface LogEntry {
  resortId: string;
  /** Local date (resort tz) the forecast was logged, YYYY-MM-DD. */
  date: string;
  /** Window start/end, epoch ms (hours ending in (start, end]). */
  start: number;
  end: number;
  blendCm: number;
  models: Record<string, number | null>;
  stationId: string | null;
  /** Observed new snow (cm) at the station, once known (null = station had no data). */
  observedCm?: number | null;
}

export interface VerificationLog {
  version: 1;
  entries: LogEntry[];
}

export const EMPTY_LOG: VerificationLog = { version: 1, entries: [] };
export const LOG_DAYS = 45;

/** Add today's entry for a resort if it doesn't have one yet; drops entries older than LOG_DAYS. */
export function addForecast(log: VerificationLog, e: LogEntry, nowMs: number): VerificationLog {
  const cutoff = nowMs - LOG_DAYS * 86_400_000;
  const kept = log.entries.filter((x) => x.end > cutoff);
  if (kept.some((x) => x.resortId === e.resortId && x.date === e.date)) return { ...log, entries: kept };
  return { ...log, entries: [...kept, e] };
}

/** Value of a station column at the row nearest `t` (within 2 h), or null. */
function depthAt(table: AswsTable, stationId: string, t: number): number | null {
  const col = table.columns.get(stationId);
  if (!col) return null;
  let best: number | null = null;
  let bestDt = 2 * 3_600_000 + 1;
  for (let i = 0; i < table.times.length; i++) {
    const dt = Math.abs(table.times[i] - t);
    if (dt < bestDt && col[i] !== null) {
      bestDt = dt;
      best = col[i];
    }
  }
  return best;
}

/** Fill in observations for finished windows (≥ 2 h after their end). */
export function addObservations(log: VerificationLog, table: AswsTable, nowMs: number): VerificationLog {
  let changed = false;
  const entries = log.entries.map((e) => {
    if (e.observedCm !== undefined || !e.stationId || nowMs < e.end + 2 * 3_600_000) return e;
    const a = depthAt(table, e.stationId, e.start);
    const b = depthAt(table, e.stationId, e.end);
    changed = true;
    return { ...e, observedCm: a === null || b === null ? null : Math.max(0, Math.round((b - a) * 10) / 10) };
  });
  return changed ? { ...log, entries } : log;
}

export interface SkillRow {
  /** "blend" or a model id. */
  key: string;
  n: number;
  maeCm: number | null;
  biasCm: number | null;
}

/** MAE and bias (forecast − observed) per model and for the blend, over the last `days` days. */
export function skillTable(log: VerificationLog, resortId: string, nowMs: number, days = 30): SkillRow[] {
  const since = nowMs - days * 86_400_000;
  const matched = log.entries.filter(
    (e) => e.resortId === resortId && e.end > since && e.observedCm !== undefined && e.observedCm !== null,
  );
  const keys = ["blend", ...new Set(matched.flatMap((e) => Object.keys(e.models)))];
  return keys.map((key) => {
    const pairs = matched.flatMap((e) => {
      const f = key === "blend" ? e.blendCm : e.models[key];
      return f === null || f === undefined ? [] : [[f, e.observedCm!] as const];
    });
    if (pairs.length === 0) return { key, n: 0, maeCm: null, biasCm: null };
    const mae = pairs.reduce((s, [f, o]) => s + Math.abs(f - o), 0) / pairs.length;
    const bias = pairs.reduce((s, [f, o]) => s + (f - o), 0) / pairs.length;
    return { key, n: pairs.length, maeCm: Math.round(mae * 10) / 10, biasCm: Math.round(bias * 10) / 10 };
  });
}
