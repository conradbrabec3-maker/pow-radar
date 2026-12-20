import { useState } from "react";
import { CloudRain, CloudSnow, CloudSun, Cloud, Heart, Snowflake, Sun } from "lucide-react";
import { snowTextColor } from "../map/palettes";
import { formatCm, formatTemp, monthDay, weekdayLong, weekdayShort } from "../lib/format";
import { elev, snow, snowValue, tempUnit, wind } from "../lib/units";
import type { DailySummary, Resort, ResortForecast } from "../types/forecast";
import type { AvalancheState } from "../obs/hooks";
import type { AswsTable } from "../obs/asws";
import { AvalancheCard, ObservedSnowCard } from "./ConditionsCards";
import { AlertCard } from "./AlertsUi";
import { OutlookChart } from "./OutlookChart";

interface Props {
  resort: Resort;
  forecast: ResortForecast | undefined;
  status: "loading" | "ready" | "error";
  /** e.g. "Updated 12 min ago" (+ " · offline") */
  updatedText: string | null;
  isFavourite: boolean;
  onToggleFavourite: () => void;
  onOpenTopo: () => void;
  onOpenDay: (date: string) => void;
  avalanche: AvalancheState;
  aswsTable: AswsTable | null;
  alertThreshold: number;
  onAlertThreshold: (cm: number) => void;
}

export function ResortPanel({
  resort,
  forecast,
  status,
  updatedText,
  isFavourite,
  onToggleFavourite,
  onOpenTopo,
  onOpenDay,
  avalanche,
  aswsTable,
  alertThreshold,
  onAlertThreshold,
}: Props) {
  return (
    <section className="resort-panel" aria-label={`${resort.name} forecast`}>
      <ResortCard
        resort={resort}
        forecast={forecast}
        status={status}
        updatedText={updatedText}
        isFavourite={isFavourite}
        onToggleFavourite={onToggleFavourite}
      />
      <OutlookChart days={forecast?.daily.slice(0, 7) ?? []} status={status} onOpenDay={onOpenDay} />
      <button type="button" className="primary-button" onClick={onOpenTopo}>
        Open topo map
      </button>
      <NextDaysCard resort={resort} days={forecast?.daily.slice(0, 7) ?? []} status={status} onOpenDay={onOpenDay} />
      <AvalancheCard state={avalanche} />
      <ObservedSnowCard resort={resort} table={aswsTable} />
      <AlertCard isFavourite={isFavourite} threshold={alertThreshold} onChange={onAlertThreshold} />
    </section>
  );
}

function ResortCard({
  resort,
  forecast,
  status,
  updatedText,
  isFavourite,
  onToggleFavourite,
}: {
  resort: Resort;
  forecast: ResortForecast | undefined;
  status: Props["status"];
  updatedText: string | null;
  isFavourite: boolean;
  onToggleFavourite: () => void;
}) {
  const loading = status === "loading" && !forecast;
  return (
    <div className="card resort-card">
      <div className="resort-card__top">
        <div>
          <div className="resort-card__region">{resort.region}</div>
          <h2 className="resort-card__name">{resort.name}</h2>
        </div>
        <button
          type="button"
          className={`heart-toggle ${isFavourite ? "heart-toggle--on" : ""}`}
          onClick={onToggleFavourite}
          aria-pressed={isFavourite}
          aria-label={isFavourite ? `Remove ${resort.name} from favourites` : `Add ${resort.name} to favourites`}
          title={isFavourite ? "Remove from favourites" : "Add to favourites"}
        >
          <Heart size={18} fill={isFavourite ? "currentColor" : "none"} />
        </button>
      </div>
      <div className={`resort-card__stats ${loading ? "is-loading" : ""}`}>
        <div>
          <div className="stat-label">Next 24h</div>
          <div className="stat-big" style={{ color: "var(--snow-purple)" }}>
            {formatCm(forecast?.next24hCm)}
          </div>
          <div className="stat-small" title="Modelled snow on the ground at the base. Models are rough here; check the resort's snow report.">
            Base <strong>{formatCm(forecast?.baseDepthCm)}</strong> <span className="muted">model</span>
          </div>
        </div>
        <div>
          <div className="stat-label">Next 5 days</div>
          <div className="stat-big" style={{ color: "var(--snow-blue)" }}>
            {formatCm(forecast?.next5dCm)}
          </div>
          <div className="stat-small">
            Summit <strong>{forecast?.summitTempC == null ? "—" : `${formatTemp(forecast.summitTempC)}${tempUnit()}`}</strong>
          </div>
        </div>
      </div>
      <div className={`resort-card__foot ${forecast?.stale ? "resort-card__foot--warn" : ""}`}>
        {status === "error" && !forecast
          ? "Forecast unavailable. Retrying hourly."
          : loading
            ? "Loading the model blend…"
            : `${elev(resort.summit.elevationM)} summit · 7 models${updatedText ? ` · ${updatedText}` : ""}`}
      </div>
    </div>
  );
}

function spreadText(d: DailySummary): string {
  if (!d.spreadCm) return "";
  const [lo, hi] = d.spreadCm;
  return lo === hi ? `models agree` : `models ${snowValue(lo)}–${snow(hi)}`;
}

function conditionIcon(d: DailySummary) {
  const c = d.condition.toLowerCase();
  if (c.includes("rain")) return <CloudRain size={18} />;
  if (d.snowTotalCm >= 5) return <CloudSnow size={18} />;
  if (d.snowTotalCm >= 1) return <Snowflake size={18} />;
  if (c.includes("clear") || c.includes("sun and")) return <CloudSun size={18} />;
  if (c.includes("cloudy")) return <Cloud size={18} />;
  return <Sun size={18} />;
}

const CONFIDENCE_LABEL = { high: "High conf.", medium: "Medium conf.", low: "Low conf." } as const;

function NextDaysCard({
  resort,
  days,
  status,
  onOpenDay,
}: {
  resort: Resort;
  days: DailySummary[];
  status: Props["status"];
  onOpenDay: (date: string) => void;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? days : days.slice(0, 3);
  return (
    <div className="card next-days">
      <h3 className="card__title">{all ? `Next ${days.length} days` : "Next 3 days"}</h3>
      <div className="card__subtitle">{resort.name} summit · days 06–18, nights 18–06</div>
      {days.length === 0 &&
        (status === "error" ? (
          <div className="next-days__empty">No forecast</div>
        ) : (
          <div className="next-days__skeleton" aria-label="Loading">
            {[0, 1, 2].map((i) => (
              <span key={i} className="skeleton" style={{ height: 52 }} />
            ))}
          </div>
        ))}
      <ul className="next-days__list">
        {shown.map((d, i) => (
          <li key={d.date}>
            <button type="button" className="day-row" onClick={() => onOpenDay(d.date)} title="Show every model's forecast">
              <div className="day-row__icon">{conditionIcon(d)}</div>
              <div className="day-row__main">
                <div className="day-row__title">
                  <strong>{i === 0 ? "Today" : weekdayLong(d.date)}</strong>{" "}
                  <span className="muted">
                    {i === 0 ? `${weekdayShort(d.date)} ` : ""}
                    {monthDay(d.date)}
                  </span>
                </div>
                <div className="day-row__cond">
                  {d.condition}
                  {d.confidence && (
                    <span className={`confidence confidence--${d.confidence}`}>{CONFIDENCE_LABEL[d.confidence]}</span>
                  )}
                </div>
                <div className="day-row__meta">
                  {formatTemp(d.highC)} / {formatTemp(d.lowC)} · {wind(d.windKmh)} {d.windDir ?? ""}
                </div>
              </div>
              <div className="day-row__side">
                <div className="day-row__snow" style={{ color: snowTextColor(d.snowTotalCm) }}>
                  {snow(d.snowTotalCm)}
                </div>
                <div className="day-row__split">
                  day {snowValue(d.snowDayCm)} · night {snowValue(d.snowNightCm)}
                </div>
                {d.spreadCm && <div className="day-row__split">{spreadText(d)}</div>}
              </div>
            </button>
          </li>
        ))}
      </ul>
      {days.length > 3 && (
        <button type="button" className="link-button next-days__more" onClick={() => setAll(!all)}>
          {all ? "Show 3 days" : `Show all ${days.length} days`}
        </button>
      )}
    </div>
  );
}
