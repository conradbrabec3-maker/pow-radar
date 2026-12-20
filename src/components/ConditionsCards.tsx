import { ExternalLink, TriangleAlert } from "lucide-react";
import type { AvalancheState } from "../obs/hooks";
import type { DangerLevel } from "../obs/avalanche";
import { latestObservation, nearbyStations, type AswsTable } from "../obs/asws";
import { dist, elev, snow } from "../lib/units";
import type { Resort } from "../types/forecast";

/** North American Public Avalanche Danger Scale colours. */
const DANGER: Record<DangerLevel, { bg: string; fg: string; short: string }> = {
  low: { bg: "#52BA4A", fg: "#06240A", short: "1 Low" },
  moderate: { bg: "#FFF300", fg: "#3A3500", short: "2 Moderate" },
  considerable: { bg: "#F79218", fg: "#3A1E00", short: "3 Considerable" },
  high: { bg: "#EF1C29", fg: "#FFFFFF", short: "4 High" },
  extreme: { bg: "#1A1A1A", fg: "#FFFFFF", short: "5 Extreme" },
  norating: { bg: "#334155", fg: "#CBD5E1", short: "No rating" },
};

export function AvalancheCard({ state }: { state: AvalancheState }) {
  if (state.status === "none") return null;
  return (
    <div className="card avalanche-card">
      <div className="card__head">
        <h3 className="card__title">Avalanche danger</h3>
        <span className="card__caption">{state.status === "ready" ? state.summary.day : ""}</span>
      </div>
      {state.status === "loading" && <div className="conditions__empty">Loading…</div>}
      {state.status === "error" && <div className="conditions__empty">Avalanche forecast unavailable right now.</div>}
      {state.status === "ready" && (
        <>
          <ul className="danger-list">
            {state.summary.rows.map((r) => (
              <li key={r.band}>
                <span>{r.label}</span>
                <span
                  className="danger-chip"
                  style={{ background: DANGER[r.level].bg, color: DANGER[r.level].fg }}
                  title={r.display}
                >
                  {DANGER[r.level].short}
                </span>
              </li>
            ))}
          </ul>
          <a className="conditions__link" href={state.summary.url}>
            Read the full forecast <ExternalLink size={12} />
          </a>
          <p className="conditions__note">
            <TriangleAlert size={12} /> A summary only. Read the full forecast before going into avalanche terrain
            outside the resort. Forecast: Avalanche Canada
            {state.summary.forecaster && state.summary.forecaster !== "Avalanche Canada"
              ? ` · ${state.summary.forecaster}`
              : ""}
            .
          </p>
        </>
      )}
    </div>
  );
}

/** Max distance (km) for a station to count as "nearby" (§3.8). */
const NEAR_KM = 60;

function agoShort(t: number): string {
  const h = Math.round((Date.now() - t) / 3_600_000);
  return h < 1 ? "just now" : `${h} h ago`;
}

export function ObservedSnowCard({ resort, table }: { resort: Resort; table: AswsTable | null }) {
  const near = nearbyStations(resort.base.coord, NEAR_KM);
  if (near.length === 0) return null; // §3.8: hide when no station is close (e.g. outside BC)
  const obs = table
    ? near
        .map((n) => ({ ...n, obs: latestObservation(table, n.station) }))
        .find((n) => n.obs !== null)
    : undefined;
  return (
    <div className="card observed-card">
      <div className="card__head">
        <h3 className="card__title">Observed snow depth</h3>
        <span className="card__caption">BC snow station</span>
      </div>
      {!table ? (
        <div className="conditions__empty">Loading…</div>
      ) : !obs?.obs ? (
        <div className="conditions__empty">No recent reading from stations within {NEAR_KM} km.</div>
      ) : (
        <>
          <div className="observed__row">
            <span className="observed__value">{snow(obs.obs.value)}</span>
            {obs.obs.change24h !== null && (
              <span className="observed__change">
                {obs.obs.change24h >= 0 ? "+" : "−"}
                {snow(Math.abs(obs.obs.change24h))} in 24 h
              </span>
            )}
          </div>
          <div className="conditions__note">
            {obs.station.name} ({obs.station.id}) · {elev(obs.station.elevationM)} ·{" "}
            {dist(obs.km)} away · {agoShort(obs.obs.time)}
          </div>
          <a className="conditions__link" href="https://www2.gov.bc.ca/gov/content/environment/air-land-water/water/water-science-data/water-data-tools/snow-survey-data/automated-snow-weather-station-data">
            BC Automated Snow Weather Stations <ExternalLink size={12} />
          </a>
        </>
      )}
    </div>
  );
}
