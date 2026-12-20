import { useEffect } from "react";
import { X } from "lucide-react";
import { snowBarColor } from "../map/palettes";
import { monthDay, weekdayLong } from "../lib/format";
import { elev, snow, snowUnit, snowValue, temp, tempUnit, windUnit, windValue } from "../lib/units";
import type { DailySummary, Resort } from "../types/forecast";

interface Props {
  resort: Resort;
  day: DailySummary;
  onClose: () => void;
}

const CONFIDENCE = {
  high: "High confidence: the models agree within 30 % of the blend.",
  medium: "Medium confidence.",
  low: "Low confidence: the models disagree by more than 70 % of the blend.",
} as const;

/** §6.6 "model breakdown view": every model's total for the day next to the blend. */
export function ModelBreakdown({ resort, day, onClose }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const rows = day.modelTotals ?? [];
  const max = Math.max(5, day.snowTotalCm, ...rows.map((r) => r.totalCm ?? 0));
  const bar = (cm: number) => `${Math.max(2, (cm / max) * 100)}%`;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal card"
        role="dialog"
        aria-modal="true"
        aria-label={`Model forecasts for ${weekdayLong(day.date)}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal__head">
          <div>
            <div className="resort-card__region">
              {resort.name} summit · {elev(resort.summit.elevationM)}
            </div>
            <h2 className="modal__title">
              {weekdayLong(day.date)} <span className="muted">{monthDay(day.date)}</span>
            </h2>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="breakdown">
          <div className="breakdown__row breakdown__row--blend">
            <span className="breakdown__name">Pow Radar blend</span>
            <span className="breakdown__track">
              <span className="breakdown__fill" style={{ width: bar(day.snowTotalCm), background: snowBarColor(day.snowTotalCm) }} />
            </span>
            <span className="breakdown__val">{snow(day.snowTotalCm)}</span>
          </div>
          {rows.map((r) => (
            <div key={r.model} className="breakdown__row">
              <span className="breakdown__name">{r.name}</span>
              <span className="breakdown__track">
                {r.totalCm !== null && <span className="breakdown__fill breakdown__fill--model" style={{ width: bar(r.totalCm) }} />}
              </span>
              <span className="breakdown__val">{r.totalCm === null ? <span className="muted">no data</span> : snow(r.totalCm)}</span>
            </div>
          ))}
        </div>

        <table className="breakdown-table">
          <thead>
            <tr>
              <th scope="col">Model</th>
              <th scope="col">High °{tempUnit()}</th>
              <th scope="col">Low °{tempUnit()}</th>
              <th scope="col">Wind {windUnit()}</th>
              <th scope="col">Depth {snowUnit()}</th>
            </tr>
          </thead>
          <tbody>
            <tr className="breakdown-table__blend">
              <th scope="row">Blend</th>
              <td>{temp(day.highC)}</td>
              <td>{temp(day.lowC)}</td>
              <td>{day.windKmh == null ? "—" : windValue(day.windKmh)}</td>
              <td>{day.depthCm == null ? "—" : snowValue(day.depthCm)}</td>
            </tr>
            {rows.map((r) => (
              <tr key={r.model}>
                <th scope="row">{r.name}</th>
                <td>{temp(r.highC)}</td>
                <td>{temp(r.lowC)}</td>
                <td>{r.windKmh == null ? "—" : windValue(r.windKmh)}</td>
                <td>{r.depthCm == null ? "—" : snowValue(r.depthCm)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <p className="modal__note">
          Day {snow(day.snowDayCm)} · night {snow(day.snowNightCm)}
          {day.spreadCm ? ` · range ${snowValue(day.spreadCm[0])}–${snow(day.spreadCm[1])}` : ""}
          {day.confidence ? `. ${CONFIDENCE[day.confidence]}` : ""}
        </p>
        <p className="modal__note muted">
          Each model's total uses the same snow-to-liquid rules as the blend. "No data" means the model doesn't reach this
          far ahead (HRDPS about 2 days, GEM Regional about 3.5, ICON about 7.5). A dash means that model doesn't
          supply the value (some leave out snow depth).
        </p>
      </div>
    </div>
  );
}
