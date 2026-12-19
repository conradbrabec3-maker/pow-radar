/**
 * Avalanche Canada public API (PROMPT.md §3.9).
 *
 * Verified 2026-12-19: GET https://avcan-services-api.prod.avalanche.ca/forecasts/en/products/point?lat=…&long=…
 * returns the forecast product covering that point (JSON): `url` (the public bulletin),
 * `report.title`, `report.forecaster` (e.g. "Parks Canada"), `report.dateIssued`, `report.validUntil`,
 * `report.timezone`, and `report.dangerRatings[]` = { date: {value, display},
 * ratings: { alp|tln|btl: { display, rating: { value, display } } } } for today and the next days.
 */

export const AVCAN_API = "https://avcan-services-api.prod.avalanche.ca";

export function avalanchePointUrl(lon: number, lat: number): string {
  return `${AVCAN_API}/forecasts/en/products/point?lat=${lat.toFixed(4)}&long=${lon.toFixed(4)}`;
}

export type DangerLevel = "low" | "moderate" | "considerable" | "high" | "extreme" | "norating";

export interface DangerRow {
  band: "alp" | "tln" | "btl";
  label: string;
  level: DangerLevel;
  /** e.g. "3 - Considerable" */
  display: string;
}

export interface AvalancheSummary {
  title: string;
  forecaster: string | null;
  url: string;
  issued: string | null;
  validUntil: string | null;
  /** e.g. "Saturday" */
  day: string;
  rows: DangerRow[];
}

const LEVELS: DangerLevel[] = ["low", "moderate", "considerable", "high", "extreme"];
const BAND_LABEL = { alp: "Alpine", tln: "Treeline", btl: "Below treeline" } as const;

interface RawRating {
  display?: string;
  rating?: { value?: string; display?: string };
}

/** Pick today's ratings (the first day whose valid date hasn't passed). Pure; tested. */
export function parseAvalanche(json: string, nowMs = Date.now()): AvalancheSummary | null {
  const d = JSON.parse(json) as {
    url?: string;
    report?: {
      title?: string;
      forecaster?: string;
      dateIssued?: string;
      validUntil?: string;
      dangerRatings?: Array<{ date?: { value?: string; display?: string }; ratings?: Record<string, RawRating> }>;
    };
  } | null;
  const report = d?.report;
  const days = report?.dangerRatings ?? [];
  if (!d?.url || !report || days.length === 0) return null;
  const today = days.find((x) => x.date?.value && Date.parse(x.date.value) >= nowMs) ?? days[0];
  const rows: DangerRow[] = (["alp", "tln", "btl"] as const).map((band) => {
    const r = today.ratings?.[band];
    const v = (r?.rating?.value ?? "").toLowerCase();
    return {
      band,
      label: BAND_LABEL[band],
      level: (LEVELS as string[]).includes(v) ? (v as DangerLevel) : "norating",
      display: r?.rating?.display ?? "No rating",
    };
  });
  return {
    title: report.title ?? "Avalanche forecast",
    forecaster: report.forecaster ?? null,
    url: d.url,
    issued: report.dateIssued ?? null,
    validUntil: report.validUntil ?? null,
    day: today.date?.display ?? "Today",
    rows,
  };
}
