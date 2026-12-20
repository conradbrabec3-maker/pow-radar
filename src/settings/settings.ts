/**
 * App settings (§5.6), kept in the app data folder as settings.json. A tiny global store so
 * non-React code (radar refresh, forecast refresh) can read the current values.
 */
import { useSyncExternalStore } from "react";
import { readDoc, writeDoc } from "../lib/store";
import { setUnitSystem, type UnitSystem } from "../lib/units";

export type MapStart = "region" | "defaultResort" | "lastView";

export interface Settings {
  version: 1;
  units: UnitSystem;
  defaultResortId: string;
  /** Default powder-alert threshold (cm) for resorts without their own. 0 = off. */
  defaultThresholdCm: number;
  radarRefreshMin: number;
  forecastRefreshMin: number;
  mapStart: MapStart;
  lastView: { center: [number, number]; zoom: number } | null;
}

export const RADAR_REFRESH_OPTIONS = [5, 10, 15];
export const FORECAST_REFRESH_OPTIONS = [60, 120, 180];
export const REGION_VIEW = { center: [-118, 51] as [number, number], zoom: 6 };

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  units: "metric",
  defaultResortId: "lake-louise",
  defaultThresholdCm: 15,
  radarRefreshMin: 5,
  forecastRefreshMin: 60,
  mapStart: "region",
  lastView: null,
};

const pick = <T,>(v: unknown, options: readonly T[], fallback: T): T => (options.includes(v as T) ? (v as T) : fallback);

/** Accepts anything read from disk and returns valid settings (unknown or bad values → defaults). */
export function normalizeSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof Settings, unknown>>;
  const d = DEFAULT_SETTINGS;
  const lv = r.lastView as Settings["lastView"];
  const validView =
    lv && Array.isArray(lv.center) && lv.center.length === 2 && lv.center.every(Number.isFinite) && Number.isFinite(lv.zoom);
  return {
    version: 1,
    units: pick(r.units, ["metric", "imperial"] as const, d.units),
    defaultResortId: typeof r.defaultResortId === "string" && r.defaultResortId ? r.defaultResortId : d.defaultResortId,
    defaultThresholdCm:
      typeof r.defaultThresholdCm === "number" && r.defaultThresholdCm >= 0 && r.defaultThresholdCm <= 100
        ? r.defaultThresholdCm
        : d.defaultThresholdCm,
    radarRefreshMin: pick(r.radarRefreshMin, RADAR_REFRESH_OPTIONS, d.radarRefreshMin),
    forecastRefreshMin: pick(r.forecastRefreshMin, FORECAST_REFRESH_OPTIONS, d.forecastRefreshMin),
    mapStart: pick(r.mapStart, ["region", "defaultResort", "lastView"] as const, d.mapStart),
    lastView: validView ? { center: [lv!.center[0], lv!.center[1]], zoom: lv!.zoom } : null,
  };
}

const DOC = "settings.json";
let current: Settings = DEFAULT_SETTINGS;
const listeners = new Set<() => void>();

export function getSettings(): Settings {
  return current;
}

/** Load once at startup, before the first render. */
export async function initSettings(): Promise<Settings> {
  current = normalizeSettings(await readDoc(DOC));
  setUnitSystem(current.units);
  return current;
}

export function updateSettings(patch: Partial<Settings>): void {
  current = normalizeSettings({ ...current, ...patch });
  setUnitSystem(current.units);
  void writeDoc(DOC, current);
  listeners.forEach((l) => l());
}

export function useSettings(): Settings {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}
