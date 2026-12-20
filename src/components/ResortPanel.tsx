import { CloudRain, CloudSnow, CloudSun, Cloud, Heart, Snowflake, Sun } from "lucide-react";
import { snowBarColor, snowTextColor } from "../map/palettes";
import { formatCm, formatTemp, monthDay, weekdayLong, weekdayShort } from "../lib/format";
import { elev, snow, snowUnit, snowValue, tempUnit, wind } from "../lib/units";
import type { DailySummary, Resort, ResortForecast } from "../types/forecast";
import type { AvalancheState } from "../obs/hooks";
import type { AswsTable } from "../obs/asws";
import { AvalancheCard, ObservedSnowCard } from "./ConditionsCards";
import { AlertCard } from "./AlertsUi";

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
      <DailySnowChart days={forecast?.daily.slice(0, 7) ?? []} status={status} onOpenDay={onOpenDay} />
      <button type="button" className="primary-button" onClick={onOpenTopo}>
        Open topo map
      </button>
      <NextDaysCard resort={resort} days={forecast?.daily.slice(0, 3) ?? []} status={status} onOpenDay={onOpenDay} />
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
  return lo === hi ? `models agree on ${snow(lo)}` : `models ${snowValue(lo)}–${snow(hi)}`;
}

function DailySnowChart({
  days,
  status,
  onOpenDay,
}: {
  days: DailySummary[];
  status: Props["status"];
  onOpenDay: (date: string) => void;
}) {
  const max = Math.max(10, ...days.map((d) => d.snowTotalCm));
  const CHART_H = 96;
  return (
    <div className="card chart-card">
      <div className="card__head">
        <h3 className="card__title">Daily snowfall</h3>
        <span className="card__caption" title="Summit snow per day. The thin line on each bar is the range of the individual models. Click a day to see every model.">
          summit · {snowUnit()}
        </span>
      </div>
      {days.length === 0 ? (
        status === "error" ? (
          <div className="bars bars--empty">No forecast</div>
        ) : (
          <div className="bars bars--skeleton" aria-label="Loading">
            {[38, 62, 30, 80, 46, 24, 54].map((h, i) => (
              <span key={i} className="skeleton" style={{ height: h }} />
            ))}
          </div>
        )
      ) : (
        <div className="bars">
          {days.map((d) => {
            const h = Math.max(6, (d.snowTotalCm / max) * CHART_H);
            const label = `${weekdayLong(d.date)}: ${snow(d.snowTotalCm)} (day ${snowValue(d.snowDayCm)} · night ${snowValue(d.snowNightCm)})${
              d.spreadCm ? `, ${spreadText(d)}` : ""
            }`;
            return (
              <button key={d.date} type="button" className="bar" onClick={() => onOpenDay(d.date)} aria-label={label}>
                <span className="bar__value">{snowValue(d.snowTotalCm)}</span>
                <span className="bar__fill" style={{ height: h, background: snowBarColor(d.snowTotalCm) }}>
                  {/* Model range as a thin whisker over the bar. */}
                  {d.spreadCm && d.spreadCm[1] > d.spreadCm[0] && (
                    <span
                      className="bar__range"
                      style={{
                        bottom: `${(d.spreadCm[0] / max) * CHART_H}px`,
                        height: `${((d.spreadCm[1] - d.spreadCm[0]) / max) * CHART_H}px`,
                      }}
                    />
                  )}
                </span>
                <span className="bar__day">{weekdayShort(d.date)}</span>
                <span className="bar__tip" role="tooltip">
                  <strong>{weekdayLong(d.date)}</strong>
                  <span>
                    day {snowValue(d.snowDayCm)} · night {snow(d.snowNightCm)}
                  </span>
                  {d.spreadCm && <span>{spreadText(d)}</span>}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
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
  return (
    <div className="card next-days">
      <h3 className="card__title">Next 3 days</h3>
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
        {days.map((d, i) => (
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
              </div>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
