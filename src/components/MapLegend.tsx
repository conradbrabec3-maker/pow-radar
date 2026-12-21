import { legendFor } from "../map/palettes";
import type { MapLayerId } from "../types/forecast";

export interface ForecastLegendInfo {
  /** e.g. "next 24 h" or "Sat 2 p.m." */
  caption: string;
  /** e.g. "Loading model grid…", "Zoom in to see the forecast", "Updated 20 min ago" */
  status: string;
  /** Extra line, e.g. the snow-station dots on the snow-depth layer. */
  note?: string | null;
}

export interface RadarLegendInfo {
  status: "idle" | "loading" | "ready" | "error";
  /** e.g. "12:42 p.m." or "1:06 p.m. · nowcast" */
  frameCaption: string;
  source: "geomet" | "rainviewer" | null;
  /** e.g. "Updated 3 min ago" or "Updated 2 h ago · offline" */
  updated: string | null;
  /** Why we fell back to RainViewer, if we did. */
  note: string | null;
  /** Set while a model-forecast frame is shown (after the nowcast). */
  forecastNote?: string | null;
}

function RadarFooter({ info }: { info: RadarLegendInfo }) {
  if (info.status === "loading" || info.status === "idle") return <>Loading live radar…</>;
  if (info.status === "error") return <>Radar unavailable right now. Will retry in 5 min.</>;
  if (info.forecastNote)
    return (
      <>
        <a href="https://open-meteo.com/">Open-Meteo</a> model blend · {info.forecastNote}
      </>
    );
  return (
    <>
      {info.source === "geomet" ? (
        <a href="https://eccc-msc.github.io/open-data/msc-geomet/readme_en/">Environment Canada radar</a>
      ) : (
        <a href="https://www.rainviewer.com/">Weather data by RainViewer</a>
      )}
      {info.updated ? ` · ${info.updated}` : ""}
      {info.note ? ` · ${info.note}` : ""}
    </>
  );
}

function ForecastFooter({ info }: { info: ForecastLegendInfo }) {
  return (
    <>
      <a href="https://open-meteo.com/">Open-Meteo</a> 7-model blend, adjusted to terrain · {info.status}
      {info.note ? <div>{info.note}</div> : null}
    </>
  );
}

export function MapLegend({ layer, radar, forecast }: { layer: MapLayerId; radar: RadarLegendInfo; forecast: ForecastLegendInfo }) {
  const spec = legendFor(layer);
  const isRadar = layer === "radar";
  return (
    <div className="map-legend" aria-label={`${spec.title} legend`}>
      <div className="map-legend__head">
        <span>{spec.title}</span>
        <span>{isRadar ? (radar.status === "ready" ? radar.frameCaption : spec.caption) : forecast.caption}</span>
      </div>
      {spec.kind === "swatches" ? (
        <div className="map-legend__swatches">
          {spec.items.map((it) => (
            <div key={it.label} className="map-legend__swatch">
              <span className="map-legend__bar" style={{ background: it.color }} />
              <span>{it.label}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="map-legend__ramp">
          <div className="map-legend__ramp-bar">
            {spec.items.map((it) => (
              <span key={it.label} style={{ background: it.color }} />
            ))}
          </div>
          <div className="map-legend__ramp-labels">
            {spec.items.map((it) => (
              <span key={it.label}>{it.label}</span>
            ))}
          </div>
        </div>
      )}
      <div className="map-legend__pending">{isRadar ? <RadarFooter info={radar} /> : <ForecastFooter info={forecast} />}</div>
    </div>
  );
}
