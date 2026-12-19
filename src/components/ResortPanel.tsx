import { CloudSnow, CloudSun, Heart, Snowflake, Sun } from "lucide-react";
import { snowBarColor, snowTextColor } from "../map/palettes";
import { formatCm, formatTemp, monthDay, weekdayLong, weekdayShort } from "../lib/format";
import type { DailySummary, Resort, ResortForecast } from "../types/forecast";

interface Props {
  resort: Resort;
  forecast: ResortForecast | undefined;
  isFavourite: boolean;
  onToggleFavourite: () => void;
  onOpenTopo: () => void;
}

export function ResortPanel({ resort, forecast, isFavourite, onToggleFavourite, onOpenTopo }: Props) {
  return (
    <section className="resort-panel" aria-label={`${resort.name} forecast`}>
      <ResortCard resort={resort} forecast={forecast} isFavourite={isFavourite} onToggleFavourite={onToggleFavourite} />
      <DailySnowChart days={forecast?.daily.slice(0, 7) ?? []} isSample={forecast?.isSample ?? false} />
      <button type="button" className="primary-button" onClick={onOpenTopo}>
        Open topo map
      </button>
      <NextDaysCard resort={resort} days={forecast?.daily.slice(0, 3) ?? []} isSample={forecast?.isSample ?? false} />
    </section>
  );
}

function ResortCard({
  resort,
  forecast,
  isFavourite,
  onToggleFavourite,
}: {
  resort: Resort;
  forecast: ResortForecast | undefined;
  isFavourite: boolean;
  onToggleFavourite: () => void;
}) {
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
      <div className="resort-card__stats">
        <div>
          <div className="stat-label">Next 24h</div>
          <div className="stat-big" style={{ color: "var(--snow-purple)" }}>
            {formatCm(forecast?.next24hCm)}
          </div>
          <div className="stat-small">
            Base <strong>{formatCm(forecast?.baseDepthCm)}</strong>
          </div>
        </div>
        <div>
          <div className="stat-label">Next 5 days</div>
          <div className="stat-big" style={{ color: "var(--snow-blue)" }}>
            {formatCm(forecast?.next5dCm)}
          </div>
          <div className="stat-small">
            Summit <strong>{forecast?.summitTempC == null ? "—" : `${formatTemp(forecast.summitTempC)}C`}</strong>
          </div>
        </div>
      </div>
      {forecast?.isSample && <div className="sample-tag">sample data</div>}
    </div>
  );
}

function DailySnowChart({ days, isSample }: { days: DailySummary[]; isSample: boolean }) {
  const max = Math.max(10, ...days.map((d) => d.snowTotalCm));
  const CHART_H = 96;
  return (
    <div className="card chart-card">
      <div className="card__head">
        <h3 className="card__title">Daily snowfall</h3>
        {isSample && <span className="card__caption">sample data</span>}
      </div>
      <div className="bars" role="img" aria-label={days.map((d) => `${weekdayShort(d.date)} ${d.snowTotalCm} cm`).join(", ")}>
        {days.map((d) => {
          const h = Math.max(6, (d.snowTotalCm / max) * CHART_H);
          return (
            <div
              key={d.date}
              className="bar"
              title={`${weekdayLong(d.date)}: ${d.snowTotalCm} cm (day ${d.snowDayCm} · night ${d.snowNightCm})`}
            >
              <span className="bar__value">{d.snowTotalCm}</span>
              <span className="bar__fill" style={{ height: h, background: snowBarColor(d.snowTotalCm) }} />
              <span className="bar__day">{weekdayShort(d.date)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function conditionIcon(d: DailySummary) {
  if (d.snowTotalCm >= 5) return <CloudSnow size={18} />;
  if (d.snowTotalCm >= 1) return <Snowflake size={18} />;
  if (d.condition.toLowerCase().includes("clear")) return <CloudSun size={18} />;
  return <Sun size={18} />;
}

function NextDaysCard({ resort, days, isSample }: { resort: Resort; days: DailySummary[]; isSample: boolean }) {
  return (
    <div className="card next-days">
      <h3 className="card__title">Next 3 days</h3>
      <div className="card__subtitle">
        {resort.name} summit{isSample ? " · sample data" : ""}
      </div>
      <ul className="next-days__list">
        {days.map((d, i) => (
          <li key={d.date} className="day-row">
            <div className="day-row__icon">{conditionIcon(d)}</div>
            <div className="day-row__main">
              <div className="day-row__title">
                <strong>{i === 0 ? "Today" : weekdayLong(d.date)}</strong>{" "}
                <span className="muted">
                  {i === 0 ? `${weekdayShort(d.date)} ` : ""}
                  {monthDay(d.date)}
                </span>
              </div>
              <div className="day-row__cond">{d.condition}</div>
              <div className="day-row__meta">
                {formatTemp(d.highC)} / {formatTemp(d.lowC)} · {d.windKmh ?? "—"} km/h {d.windDir ?? ""}
              </div>
            </div>
            <div className="day-row__side">
              <div className="day-row__snow" style={{ color: snowTextColor(d.snowTotalCm) }}>
                {d.snowTotalCm} cm
              </div>
              <div className="day-row__split">
                day {d.snowDayCm} · night {d.snowNightCm}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
