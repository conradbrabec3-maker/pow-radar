/**
 * Powder alerts (PROMPT.md §5.5): when a favourite's blended next-24 h summit snowfall reaches its
 * threshold (default 15 cm), show a banner and send one desktop notification per storm.
 * "One per storm": after notifying, the resort is re-armed only once its next-24 h total drops
 * below half the threshold. Pure; tested in alerts.test.ts.
 */

export const DEFAULT_THRESHOLD_CM = 15;
export const THRESHOLD_OPTIONS = [0, 5, 10, 15, 20, 25, 30, 40]; // 0 = off

export interface AlertState {
  /** Per-resort threshold (cm); missing = default, 0 = off. */
  thresholds: Record<string, number>;
  /** Resorts already notified for the current storm. */
  notified: Record<string, { at: number; cm: number }>;
}

export const EMPTY_ALERTS: AlertState = { thresholds: {}, notified: {} };

export function thresholdFor(state: AlertState, resortId: string, defaultCm = DEFAULT_THRESHOLD_CM): number {
  return state.thresholds[resortId] ?? defaultCm;
}

export interface AlertResult {
  /** Resorts at or over their threshold right now (banner). */
  active: Array<{ resortId: string; cm: number; threshold: number }>;
  /** Resorts that just crossed their threshold for a new storm (send a notification). */
  notify: Array<{ resortId: string; cm: number }>;
  next: AlertState;
}

export function evaluateAlerts(
  state: AlertState,
  next24h: Record<string, number>,
  nowMs: number,
  defaultCm = DEFAULT_THRESHOLD_CM,
): AlertResult {
  const notified = { ...state.notified };
  const active: AlertResult["active"] = [];
  const notify: AlertResult["notify"] = [];
  for (const [id, cm] of Object.entries(next24h)) {
    const threshold = thresholdFor(state, id, defaultCm);
    if (threshold <= 0) {
      delete notified[id];
      continue;
    }
    if (cm >= threshold) {
      active.push({ resortId: id, cm, threshold });
      if (!notified[id]) {
        notify.push({ resortId: id, cm });
        notified[id] = { at: nowMs, cm };
      }
    } else if (notified[id] && cm < threshold / 2) {
      delete notified[id]; // storm over: re-arm
    }
  }
  active.sort((a, b) => b.cm - a.cm);
  return { active, notify, next: { ...state, notified } };
}
