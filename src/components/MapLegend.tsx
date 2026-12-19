import { LEGENDS } from "../map/palettes";
import type { MapLayerId } from "../types/forecast";

/** Which phase brings live data for the forecast layers; shown until the layer is wired up. */
const PENDING: Partial<Record<MapLayerId, string>> = {
  snowfall: "Forecast layer arrives in Phase 4",
  temperature: "Forecast layer arrives in Phase 4",
  snowDepth: "Forecast layer arrives in Phase 4",
};

export interface RadarLegendInfo {
  status: "idle" | "loading" | "ready" | "error";
  /** e.g. "12:42 p.m." or "1:06 p.m. · nowcast" */
  frameCaption: string;
  source: "geomet" | "rainviewer" | null;
  /** e.g. "Updated 3 min ago" or "Updated 2 h ago · offline" */
  updated: string | null;
  /** Why we fell back to RainViewer, if we did. */
  note: string | null;
}

function RadarFooter({ info }: { info: RadarLegendInfo }) {
  if (info.status === "loading" || info.status === "idle") return <>Loading live radar…</>;
  if (info.status === "error") return <>Radar unavailable right now. Will retry in 5 min.</>;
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

export function MapLegend({ layer, radar }: { layer: MapLayerId; radar: RadarLegendInfo }) {
  const spec = LEGENDS[layer];
  const isRadar = layer === "radar";
  return (
    <div className="map-legend" aria-label={`${spec.title} legend`}>
      <div className="map-legend__head">
        <span>{spec.title}</span>
        <span>{isRadar && radar.status === "ready" ? radar.frameCaption : spec.caption}</span>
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
      <div className="map-legend__pending">{isRadar ? <RadarFooter info={radar} /> : PENDING[layer]}</div>
    </div>
  );
}
