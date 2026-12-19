import { LEGENDS } from "../map/palettes";
import type { MapLayerId } from "../types/forecast";

/** Which phase brings live data for each layer; shown until the layer is wired up. */
const PENDING: Record<MapLayerId, string> = {
  radar: "Live radar arrives in Phase 2",
  snowfall: "Forecast layer arrives in Phase 4",
  temperature: "Forecast layer arrives in Phase 4",
  snowDepth: "Forecast layer arrives in Phase 4",
};

export function MapLegend({ layer }: { layer: MapLayerId }) {
  const spec = LEGENDS[layer];
  return (
    <div className="map-legend" aria-label={`${spec.title} legend`}>
      <div className="map-legend__head">
        <span>{spec.title}</span>
        <span>{spec.caption}</span>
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
      <div className="map-legend__pending">{PENDING[layer]}</div>
    </div>
  );
}
