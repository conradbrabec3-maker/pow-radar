/**
 * Keeps one MapLibre raster source + layer per radar frame. Only the current frame and the next one
 * (preloading, opacity 0) are visible, so tiles are fetched lazily as the animation reaches each frame
 * instead of all ~17 frames at once: kinder to the free services (§3.11).
 */
import type { Map as MLMap } from "maplibre-gl";
import type { RadarFrame } from "../radar/geomet";
import type { RadarSource } from "../radar/useRadar";
import { RAINVIEWER_MAX_ZOOM } from "../radar/rainviewer";
import { GEOMET_TILE_SIZE } from "../radar/protocol";
import { GRID_MIN_ZOOM } from "../grid/protocol";

const PREFIX = "radar-";
const OPACITY = 0.85;
/** Radar draws above terrain/water/roads but under place labels and resort pins. */
const BEFORE_LAYER = "place-labels";

const ATTRIBUTION: Record<RadarSource, string> = {
  geomet:
    'Radar: <a href="https://eccc-msc.github.io/open-data/msc-geomet/readme_en/">Environment and Climate Change Canada (MSC GeoMet)</a>',
  rainviewer: '<a href="https://www.rainviewer.com/">Weather data by RainViewer</a>',
};

const FORECAST_ATTRIBUTION = 'Forecast: <a href="https://open-meteo.com/">Weather data by Open-Meteo.com</a> (CC BY 4.0)';

export class RadarLayers {
  private ids: string[] = [];

  constructor(private map: MLMap) {}

  private idFor(frame: RadarFrame) {
    return PREFIX + frame.key;
  }

  /**
   * `playing`: preload the next frame only while the loop plays. When paused it would compete with
   * the frame on screen for GeoMet's slow WMS.
   */
  sync(frames: RadarFrame[], source: RadarSource | null, visible: boolean, index: number, playing = false): void {
    const map = this.map;
    const wanted = new Set(frames.map((f) => this.idFor(f)));

    // Drop frames that aged out after a refresh.
    for (const id of this.ids) {
      if (!wanted.has(id)) {
        if (map.getLayer(id)) map.removeLayer(id);
        if (map.getSource(id)) map.removeSource(id);
      }
    }
    this.ids = frames.map((f) => this.idFor(f));

    const n = frames.length;
    frames.forEach((frame, i) => {
      const id = this.idFor(frame);
      const isCurrent = visible && i === index;
      const isNext = visible && playing && n > 1 && i === (index + 1) % n;
      if (!map.getSource(id)) {
        if (!isCurrent && !isNext) return; // created lazily when first needed
        const forecast = frame.kind === "forecast";
        map.addSource(id, {
          type: "raster",
          tiles: [frame.tiles],
          // GeoMet: fewer, bigger tiles (see radar/protocol.ts). RainViewer and the model grid: 256 px.
          tileSize: forecast || source === "rainviewer" ? 256 : GEOMET_TILE_SIZE,
          minzoom: forecast ? GRID_MIN_ZOOM : 0,
          maxzoom: forecast ? 12 : source === "rainviewer" ? RAINVIEWER_MAX_ZOOM : 12,
          attribution: forecast ? FORECAST_ATTRIBUTION : source ? ATTRIBUTION[source] : undefined,
        });
        map.addLayer(
          {
            id,
            type: "raster",
            source: id,
            layout: { visibility: "none" },
            paint: { "raster-opacity": 0, "raster-fade-duration": 0, "raster-resampling": "nearest" },
          },
          map.getLayer(BEFORE_LAYER) ? BEFORE_LAYER : undefined,
        );
      }
      map.setLayoutProperty(id, "visibility", isCurrent || isNext ? "visible" : "none");
      map.setPaintProperty(id, "raster-opacity", isCurrent ? OPACITY : 0);
    });
  }

  /** True once every visible tile of frame `index` has loaded (used to pace the animation). */
  isFrameLoaded(frames: RadarFrame[], index: number): boolean {
    const frame = frames[index];
    if (!frame) return false;
    const id = this.idFor(frame);
    try {
      return !!this.map.getSource(id) && this.map.isSourceLoaded(id);
    } catch {
      return false;
    }
  }

  removeAll(): void {
    for (const id of this.ids) {
      if (this.map.getLayer(id)) this.map.removeLayer(id);
      if (this.map.getSource(id)) this.map.removeSource(id);
    }
    this.ids = [];
  }
}
