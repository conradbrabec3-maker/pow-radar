import { useCallback, useEffect, useRef, useState } from "react";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { isTauri } from "../lib/externalLinks";
import { readDoc, writeDoc } from "../lib/store";
import { snow } from "../lib/units";
import { latestObservation, nearbyStations, type AswsTable } from "../obs/asws";
import type { Resort, ResortForecast } from "../types/forecast";
import { EMPTY_ALERTS, evaluateAlerts, type AlertResult, type AlertState } from "./powder";
import { addForecast, addObservations, EMPTY_LOG, type VerificationLog } from "./verification";

const ALERTS_DOC = "alerts.json";
const LOG_DOC = "verification-log.json";

async function notify(title: string, body: string): Promise<void> {
  try {
    if (isTauri()) {
      let ok = await isPermissionGranted();
      if (!ok) ok = (await requestPermission()) === "granted";
      if (ok) sendNotification({ title, body });
    } else if ("Notification" in window && Notification.permission === "granted") {
      new Notification(title, { body });
    }
  } catch (e) {
    console.error("Notification failed", e);
  }
}

/** §5.5 powder alerts for favourites: banner list, per-resort thresholds, one notification per storm. */
export function usePowderAlerts(favourites: Resort[], forecasts: Record<string, ResortForecast>, defaultCm: number) {
  const [state, setState] = useState<AlertState | null>(null);
  const [active, setActive] = useState<AlertResult["active"]>([]);
  useEffect(() => {
    void readDoc<AlertState>(ALERTS_DOC).then((s) => setState(s ?? EMPTY_ALERTS));
  }, []);

  const key = favourites.map((r) => `${r.id}:${forecasts[r.id]?.next24hCm ?? "-"}`).join(",");
  useEffect(() => {
    if (!state) return;
    const next24h: Record<string, number> = {};
    for (const r of favourites) {
      const f = forecasts[r.id];
      if (f && !f.stale) next24h[r.id] = f.next24hCm;
    }
    const res = evaluateAlerts(state, next24h, Date.now(), defaultCm);
    setActive(res.active);
    for (const n of res.notify) {
      const r = favourites.find((x) => x.id === n.resortId);
      if (r) void notify(`Powder alert · ${r.name}`, `${snow(n.cm)} forecast at the summit in the next 24 h.`);
    }
    if (JSON.stringify(res.next.notified) !== JSON.stringify(state.notified)) {
      setState(res.next);
      void writeDoc(ALERTS_DOC, res.next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, state?.thresholds, defaultCm]);

  const setThreshold = useCallback((resortId: string, cm: number) => {
    setState((s) => {
      const next = { ...(s ?? EMPTY_ALERTS), thresholds: { ...(s ?? EMPTY_ALERTS).thresholds, [resortId]: cm } };
      void writeDoc(ALERTS_DOC, next);
      return next;
    });
  }, []);

  return { state: state ?? EMPTY_ALERTS, active, setThreshold };
}

function localDate(ms: number, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
}

/** §6.7: log each resort's next-24 h forecast once a day and fill in station observations later. */
export function useVerificationLog(resorts: Resort[], forecasts: Record<string, ResortForecast>, table: AswsTable | null) {
  const [log, setLog] = useState<VerificationLog | null>(null);
  const saved = useRef("");
  useEffect(() => {
    void readDoc<VerificationLog>(LOG_DOC).then((l) => {
      const v = l?.version === 1 ? l : EMPTY_LOG;
      saved.current = JSON.stringify(v);
      setLog(v);
    });
  }, []);

  const key = resorts.map((r) => `${r.id}:${forecasts[r.id]?.updatedAt ?? "-"}`).join(",");
  useEffect(() => {
    if (!log) return;
    const now = Date.now();
    const hour = Math.floor(now / 3_600_000) * 3_600_000;
    let next = log;
    for (const r of resorts) {
      const f = forecasts[r.id];
      if (!f || f.stale || f.next24hExactCm === undefined || !f.next24hModelCm) continue;
      // Nearest station within 60 km that is reporting snow depth.
      const near = nearbyStations(r.base.coord, 60);
      const station = table ? near.find((n) => latestObservation(table, n.station)) : near[0];
      next = addForecast(
        next,
        {
          resortId: r.id,
          date: localDate(now, r.timezone),
          start: hour,
          end: hour + 24 * 3_600_000,
          blendCm: f.next24hExactCm,
          models: f.next24hModelCm,
          stationId: station?.station.id ?? null,
        },
        now,
      );
    }
    if (table) next = addObservations(next, table, now);
    const s = JSON.stringify(next);
    if (s !== saved.current) {
      saved.current = s;
      setLog(next);
      void writeDoc(LOG_DOC, next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, table, log === null]);

  return log ?? EMPTY_LOG;
}
