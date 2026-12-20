import { useState } from "react";
import { SNOW_DEPTH_BANDS, TEMPERATURE_STOPS, snowBarColor } from "../map/palettes";
import { weekdayLong, weekdayShort } from "../lib/format";
import { snow, snowUnit, snowValue, temp, tempUnit, wind, windUnit, windValue } from "../lib/units";
import { weekSummary } from "../blend/daily";
import type { DailySummary } from "../types/forecast";

export type OutlookMetric = "snow" | "temp" | "wind" | "depth";

const METRICS: Array<{ id: OutlookMetric; label: string }> = [
  { id: "snow", label: "Snow" },
  { id: "temp", label: "Temp" },
  { id: "wind", label: "Wind" },
  { id: "depth", label: "Depth" },
];

interface Column {
  date: string;
  /** Bar from `from` to `to` (metric units). */
  from: number;
  to: number;
  /** Low–high of the models, drawn as a thin line. */
  range?: [number, number];
  color: string;
  top: string;
  /** Small line under the day name: the low–high, or the low temperature. */
  sub: string;
  tip: string[];
}

const CHART_H = 96;

/** Last stop at or below `v` (stops are ascending). */
function stepColor(stops: Array<[number, string]>, v: number): string {
  let c = stops[0][1];
  for (const [t, col] of stops) if (v >= t) c = col;
  return c;
}

/** "3–11", or "−17° to −15°" when a minus sign would make an en dash unreadable. */
const span = (r: [number, number] | undefined, f: (v: number) => string) => {
  if (!r) return "";
  const [a, b] = [f(r[0]), f(r[1])];
  if (a === b) return a;
  return `${a}${a.startsWith("−") || b.startsWith("−") ? " to " : "–"}${b}`;
};

function columns(days: DailySummary[], metric: OutlookMetric): Column[] {
  return days.map((d): Column => {
    switch (metric) {
      case "snow":
        return {
          date: d.date,
          from: 0,
          to: d.snowTotalCm,
          range: d.spreadCm,
          color: snowBarColor(d.snowTotalCm),
          top: snowValue(d.snowTotalCm),
          sub: span(d.spreadCm, snowValue),
          tip: [
            `day ${snowValue(d.snowDayCm)} · night ${snow(d.snowNightCm)}`,
            d.spreadCm ? `models ${span(d.spreadCm, snowValue)} ${snowUnit()}` : "one model only",
          ],
        };
      case "temp": {
        const lo = d.lowC ?? 0;
        const hi = d.highC ?? 0;
        const range: [number, number] | undefined =
          d.lowRangeC && d.highRangeC ? [d.lowRangeC[0], d.highRangeC[1]] : undefined;
        return {
          date: d.date,
          from: lo,
          to: hi,
          range,
          color: `linear-gradient(to top, ${stepColor(TEMPERATURE_STOPS, lo)}, ${stepColor(TEMPERATURE_STOPS, hi)})`,
          top: temp(d.highC),
          sub: temp(d.lowC),
          tip: [
            `high ${temp(d.highC)}${d.highRangeC ? ` (models ${span(d.highRangeC, temp)})` : ""}`,
            `low ${temp(d.lowC)}${d.lowRangeC ? ` (models ${span(d.lowRangeC, temp)})` : ""}`,
          ],
        };
      }
      case "wind":
        return {
          date: d.date,
          from: 0,
          to: d.windKmh ?? 0,
          range: d.windRangeKmh,
          color: "var(--snow-blue)",
          top: d.windKmh == null ? "—" : windValue(d.windKmh),
          sub: span(d.windRangeKmh, windValue),
          tip: [
            `daytime wind ${wind(d.windKmh)} ${d.windDir ?? ""}`.trim(),
            d.windRangeKmh ? `models ${span(d.windRangeKmh, windValue)} ${windUnit()}` : "one model only",
          ],
        };
      case "depth":
        return {
          date: d.date,
          from: 0,
          to: d.depthCm ?? 0,
          range: d.depthRangeCm,
          color: stepColor(SNOW_DEPTH_BANDS, d.depthCm ?? 0),
          top: d.depthCm == null ? "—" : snowValue(d.depthCm),
          sub: span(d.depthRangeCm, snowValue),
          tip: [
            `on the ground at the end of the day: ${snow(d.depthCm)}`,
            d.depthRangeCm ? `models ${span(d.depthRangeCm, snowValue)} ${snowUnit()}` : "one model only",
          ],
        };
    }
  }).map((c, i) => ({ ...c, tip: [weekdayLong(days[i].date), ...c.tip] }));
}

function caption(metric: OutlookMetric): string {
  switch (metric) {
    case "snow":
      return `summit · ${snowUnit()}`;
    case "temp":
      return `summit high / low · °${tempUnit()}`;
    case "wind":
      return `summit, 06–18 · ${windUnit()}`;
    case "depth":
      return `summit, model · ${snowUnit()}`;
  }
}

/**
 * The 7-day outlook: one metric at a time, each day's blend as a bar and the range of the individual
 * models (the "low guess" and "high guess") as a thin line, with the numbers under each day.
 */
export function OutlookChart({
  days,
  status,
  onOpenDay,
}: {
  days: DailySummary[];
  status: "loading" | "ready" | "error";
  onOpenDay: (date: string) => void;
}) {
  const [metric, setMetric] = useState<OutlookMetric>("snow");
  const cols = columns(days, metric);
  const lows = cols.flatMap((c) => [c.from, c.range?.[0] ?? c.from]);
  const highs = cols.flatMap((c) => [c.to, c.range?.[1] ?? c.to]);
  const floor = metric === "temp" ? Math.min(...lows) - 2 : 0;
  const ceil = Math.max(floor + (metric === "temp" ? 10 : metric === "wind" ? 20 : 10), ...highs);
  const y = (v: number) => ((v - floor) / (ceil - floor)) * CHART_H;
  const week = metric === "snow" && days.length ? weekSummary(days) : null;

  return (
    <div className="card chart-card outlook">
      <div className="card__head">
        <h3 className="card__title">7-day outlook</h3>
        <span className="card__caption">{caption(metric)}</span>
      </div>
      <div className="segmented segmented--small outlook__tabs" role="tablist" aria-label="Outlook metric">
        {METRICS.map((m) => (
          <button
            key={m.id}
            type="button"
            role="tab"
            aria-selected={metric === m.id}
            className={metric === m.id ? "is-on" : ""}
            onClick={() => setMetric(m.id)}
          >
            {m.label}
          </button>
        ))}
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
        <div className="outlook__cols" style={{ gridTemplateColumns: `repeat(${cols.length}, 1fr)` }}>
          {cols.map((c) => {
            const bottom = y(Math.min(c.from, c.to));
            const height = Math.max(metric === "temp" ? 4 : 6, Math.abs(y(c.to) - y(c.from)));
            return (
              <button
                key={c.date}
                type="button"
                className="bar outlook__col"
                onClick={() => onOpenDay(c.date)}
                aria-label={c.tip.join(", ")}
              >
                {/* Room above the plot for the number that sits on the tallest bar. */}
                <span className="outlook__plot" style={{ height: CHART_H + 16 }}>
                  {/* Above the bar, or above the model-range line when that reaches higher, so they don't overlap. */}
                  <span className="bar__value outlook__value" style={{ bottom: Math.max(bottom + height, c.range ? y(c.range[1]) : 0) + 2 }}>
                    {c.top}
                  </span>
                  <span className="outlook__fill" style={{ bottom, height, background: c.color }} />
                  {c.range && c.range[1] > c.range[0] && (
                    <span className="bar__range" style={{ bottom: y(c.range[0]), height: y(c.range[1]) - y(c.range[0]) }} />
                  )}
                </span>
                <span className="bar__day">{weekdayShort(c.date)}</span>
                <span className="outlook__sub">{c.sub || " "}</span>
                <span className="bar__tip" role="tooltip">
                  {c.tip.map((t, i) => (i === 0 ? <strong key={i}>{t}</strong> : <span key={i}>{t}</span>))}
                </span>
              </button>
            );
          })}
        </div>
      )}
      {days.length > 0 && (
        <div className="outlook__foot">
          {week && (
            <span>
              Week <strong>{snow(week.totalCm)}</strong>
              {week.rangeCm ? ` · models ${span(week.rangeCm, snowValue)} ${snowUnit()}` : ""}
            </span>
          )}
          <span className="muted">
            {metric === "temp" ? "Bar: low to high · line: coldest to warmest model" : "Bar: blend · line and small numbers: lowest to highest model"}
            {" · "}days 4–7 rest on fewer models
          </span>
        </div>
      )}
    </div>
  );
}
