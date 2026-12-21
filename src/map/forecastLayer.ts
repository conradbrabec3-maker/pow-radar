/**
 * One raster layer for the active forecast map layer (snowfall / temperature / snow depth), drawn
 * by the `powradar-grid` protocol. Changing the layer or time only swaps the tile URL.
 */
import type { Map as MLMap, RasterTileSource } from "maplibre-gl";
import { GRID_MIN_ZOOM, type GridLayer } from "../grid/protocol";

const SOURCE = "forecast-grid";
const LAYER = "forecast-grid";
const BEFORE_LAYER = "place-labels";

/** §5.2 opacities. */
const OPACITY: Record<GridLayer, number> = { snowfall: 0.65, temperature: 0.6, snowDepth: 0.6, precip: 0.85 };

export interface ForecastLayerParams {
  layer: GridLayer;
  /** Snowfall window (epoch ms, hours ending in (from, to]). */
  from?: number;
  to?: number;
  /** Temperature / snow depth valid time (epoch ms). */
  at?: number;
}

export function gridTileUrl(p: ForecastLayerParams): string {
  const q = new URLSearchParams({ layer: p.layer });
  if (p.layer === "snowfall") {
    q.set("from", String(p.from));
    q.set("to", String(p.to));
  } else q.set("at", String(p.at));
  return `powradar-grid://{z}/{x}/{y}?${q.toString()}`;
}

export class ForecastLayer {
  private url: string | null = null;

  constructor(private map: MLMap) {}

  /** Show the given layer/time, or hide everything when params is null. */
  sync(params: ForecastLayerParams | null): void {
    const map = this.map;
    if (!params) {
      if (map.getLayer(LAYER)) map.setLayoutProperty(LAYER, "visibility", "none");
      return;
    }
    const url = gridTileUrl(params);
    if (!map.getSource(SOURCE)) {
      map.addSource(SOURCE, {
        type: "raster",
        tiles: [url],
        tileSize: 256,
        minzoom: GRID_MIN_ZOOM,
        // Beyond z12 MapLibre scales up z12 tiles: the DEM there is already ~25 m per pixel.
        maxzoom: 12,
        attribution: '<a href="https://open-meteo.com/">Weather data by Open-Meteo.com</a> (CC BY 4.0)',
      });
      map.addLayer(
        {
          id: LAYER,
          type: "raster",
          source: SOURCE,
          paint: { "raster-opacity": OPACITY[params.layer], "raster-fade-duration": 150, "raster-resampling": "linear" },
        },
        map.getLayer(BEFORE_LAYER) ? BEFORE_LAYER : undefined,
      );
      this.url = url;
    } else if (url !== this.url) {
      (map.getSource(SOURCE) as RasterTileSource).setTiles([url]);
      this.url = url;
    }
    map.setPaintProperty(LAYER, "raster-opacity", OPACITY[params.layer]);
    map.setLayoutProperty(LAYER, "visibility", "visible");
  }
}
