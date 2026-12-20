import { BellRing, X } from "lucide-react";
import { useEffect, useState } from "react";
import { MODEL_NAMES, type ModelId } from "../blend/models";
import { skillTable, type VerificationLog } from "../alerts/verification";
import { THRESHOLD_OPTIONS } from "../alerts/powder";
import { STATIONS } from "../obs/asws";
import { elev, snow } from "../lib/units";
import type { Resort } from "../types/forecast";

/** Purple in-app banner (§5.5, like the iPhone favourites mock). */
export function PowderBanner({
  active,
  resorts,
  onSelect,
}: {
  active: Array<{ resortId: string; cm: number }>;
  resorts: Resort[];
  onSelect: (id: string) => void;
}) {
  if (active.length === 0) return null;
  const [first, ...rest] = active;
  const name = (id: string) => resorts.find((r) => r.id === id)?.name ?? id;
  return (
    <button type="button" className="powder-banner" onClick={() => onSelect(first.resortId)}>
      <BellRing size={16} />
      <strong>Powder alert · {name(first.resortId)}</strong>
      <span>{snow(first.cm)} in the next 24 h</span>
      {rest.length > 0 && (
        <span className="powder-banner__more">
          + {rest.map((a) => `${name(a.resortId)} ${snow(a.cm)}`).join(", ")}
        </span>
      )}
    </button>
  );
}

export function AlertCard({
  isFavourite,
  threshold,
  onChange,
}: {
  isFavourite: boolean;
  threshold: number;
  onChange: (cm: number) => void;
}) {
  return (
    <div className="card alert-card">
      <div className="card__head">
        <h3 className="card__title">Powder alert</h3>
      </div>
      {isFavourite ? (
        <label className="alert-card__row">
          Notify me when the next 24 h reaches
          <select value={threshold} onChange={(e) => onChange(Number(e.target.value))}>
            {THRESHOLD_OPTIONS.map((v) => (
              <option key={v} value={v}>
                {v === 0 ? "off" : snow(v)}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <div className="conditions__empty">Add this resort to your favourites to get powder alerts.</div>
      )}
    </div>
  );
}

/** §6.7 "Forecast accuracy" debug screen. */
export function AccuracyView({
  log,
  resorts,
  initialId,
  onClose,
}: {
  log: VerificationLog;
  resorts: Resort[];
  initialId: string;
  onClose: () => void;
}) {
  const [id, setId] = useState(initialId);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const now = Date.now();
  const rows = skillTable(log, id, now).filter((r) => r.n > 0);
  const entries = log.entries.filter((e) => e.resortId === id);
  const pending = entries.filter((e) => e.observedCm === undefined).length;
  const stationId = entries.at(-1)?.stationId;
  const station = STATIONS.find((s) => s.id === stationId);
  const first = entries[0]?.date;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal card accuracy" role="dialog" aria-modal="true" aria-label="Forecast accuracy" onClick={(e) => e.stopPropagation()}>
        <div className="modal__head">
          <div>
            <div className="resort-card__region">Verification log · last 30 days</div>
            <h2 className="modal__title">Forecast accuracy</h2>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <label className="alert-card__row">
          Resort
          <select value={id} onChange={(e) => setId(e.target.value)}>
            {resorts.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        {rows.length === 0 ? (
          <p className="modal__note">
            {entries.length === 0
              ? "No forecasts logged for this resort yet. One is saved each day while the app is open."
              : `Collecting: ${entries.length} day${entries.length === 1 ? "" : "s"} logged since ${first}, ${pending} waiting for the 24 h to finish. `}
            {entries.length > 0 && !station && "There is no BC snow station within 60 km, so this resort can't be scored."}
          </p>
        ) : (
          <table className="accuracy__table">
            <thead>
              <tr>
                <th>Forecast</th>
                <th>Days</th>
                <th>Mean error</th>
                <th>Bias</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className={r.key === "blend" ? "accuracy__blend" : ""}>
                  <td>{r.key === "blend" ? "Pow Radar blend" : (MODEL_NAMES[r.key as ModelId] ?? r.key)}</td>
                  <td>{r.n}</td>
                  <td>{snow(r.maeCm)}</td>
                  <td>
                    {r.biasCm! > 0 ? "+" : r.biasCm! < 0 ? "−" : ""}
                    {snow(Math.abs(r.biasCm!))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="modal__note muted">
          Next-24 h summit snowfall compared with the rise in snow depth at
          {station ? ` ${station.name} (${station.id}, ${elev(station.elevationM)})` : " the nearest BC snow station"}.
          Stations sit below most summits and settling hides some new snow, so use this to compare models with each
          other. Weights are not adjusted automatically yet.
        </p>
      </div>
    </div>
  );
}
