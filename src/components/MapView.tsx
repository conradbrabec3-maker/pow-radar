import { useEffect, useRef, useState, type MutableRefObject } from "react";
import {
  AttributionControl,
  Map as MLMap,
  type ExpressionSpecification,
  type GeoJSONSource,
  type MapLayerMouseEvent,
} from "maplibre-gl";
import { SNOW_DEPTH_BANDS } from "../map/palettes";
import type { FeatureCollection, Point } from "geojson";
import { buildBaseStyle } from "../map/mapStyle";
import { RadarLayers } from "../map/radarLayers";
import { ForecastLayer, type ForecastLayerParams } from "../map/forecastLayer";
import type { RadarFrame } from "../radar/geomet";
import type { RadarSource } from "../radar/useRadar";
import type { MapLayerId, Resort } from "../types/forecast";
import { prefetchCurrentView, setPrefetchView } from "../grid/viewPrefetch";
import { GRID_MIN_ZOOM } from "../grid/protocol";
import { MapLegend, type ForecastLegendInfo, type RadarLegendInfo } from "./MapLegend";

interface Props {
  resorts: Resort[];
  favouriteIds: string[];
  selectedId: string;
  activeLayer: MapLayerId;
  /** Increment-only token: when it changes, the map flies to the selected resort. */
  flyToken: number;
  onSelectResort: (id: string) => void;
  radar: {
    frames: RadarFrame[];
    index: number;
    source: RadarSource | null;
    legend: RadarLegendInfo;
    playing: boolean;
  };
  /** Filled in by the map so the animation can wait for a frame's tiles before showing it. */
  radarReadyRef: MutableRefObject<((index: number) => boolean) | null>;
  onViewChange: (center: [number, number], zoom: number) => void;
  /** Where the map opens (Settings → Map at start); null = the default region bounds. */
  initialView?: { center: [number, number]; zoom: number } | null;
  /** Forecast layer to draw (null while radar is shown). */
  forecast: ForecastLayerParams | null;
  forecastLegend: ForecastLegendInfo;
  /** Snow-station dots (shown on the snow-depth layer), or null to hide them. */
  stations: FeatureCollection<Point> | null;
}

/** Initial view: southern BC / AB Rockies, covering all seeded resorts (like the reference). */
const INITIAL_BOUNDS: [[number, number], [number, number]] = [
  [-123.9, 48.9],
  [-114.2, 52.3],
];

const RESORT_SOURCE = "resorts";
const STATION_SOURCE = "asws-stations";
/** Station dot colour from the §8.4 snow-depth bands. */
const stationColour: ExpressionSpecification = [
  "step",
  ["get", "depthCm"],
  "#26364A",
  ...SNOW_DEPTH_BANDS.flatMap(([v, c]) => [v, c]),
] as unknown as ExpressionSpecification;

function resortFeatures(resorts: Resort[], favs: string[], selectedId: string): FeatureCollection<Point> {
  return {
    type: "FeatureCollection",
    features: resorts.map((r) => ({
      type: "Feature",
      id: r.id,
      geometry: { type: "Point", coordinates: r.base.coord },
      properties: { id: r.id, name: r.name, favourite: favs.includes(r.id), selected: r.id === selectedId },
    })),
  };
}

export function MapView({
  resorts,
  favouriteIds,
  selectedId,
  activeLayer,
  flyToken,
  onSelectResort,
  radar,
  radarReadyRef,
  onViewChange,
  forecast,
  forecastLegend,
  stations,
  initialView,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const onSelectRef = useRef(onSelectResort);
  onSelectRef.current = onSelectResort;
  const radarLayersRef = useRef<RadarLayers | null>(null);
  const forecastLayerRef = useRef<ForecastLayer | null>(null);
  const [styleReady, setStyleReady] = useState(false);
  const onViewRef = useRef(onViewChange);
  onViewRef.current = onViewChange;
  const latest = useRef({ resorts, favouriteIds, selectedId });
  latest.current = { resorts, favouriteIds, selectedId };

  // Create the map once.
  useEffect(() => {
    if (!containerRef.current) return;
    const map = new MLMap({
      container: containerRef.current,
      style: buildBaseStyle(),
      ...(initialView
        ? { center: initialView.center, zoom: initialView.zoom }
        : { bounds: INITIAL_BOUNDS, fitBoundsOptions: { padding: 24 } }),
      maxZoom: 15,
      minZoom: 2,
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
    });
    map.touchZoomRotate.disableRotation();
    map.addControl(new AttributionControl({ compact: true }), "bottom-right");
    mapRef.current = map;
    // Dev-only handle for debugging in the browser console.
    if (import.meta.env.DEV) (window as unknown as { __map?: MLMap }).__map = map;

    const reportView = () => {
      const c = map.getCenter();
      onViewRef.current([c.lng, c.lat], map.getZoom());
      const b = map.getBounds();
      setPrefetchView({ bounds: { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() }, zoom: map.getZoom() }, GRID_MIN_ZOOM);
    };
    map.on("moveend", reportView);
    // Load the forecast grid for the opening view in the background, once the radar and resort
    // forecasts have had a head start, so the first switch to a forecast layer is instant.
    map.once("idle", () => {
      reportView();
      setTimeout(prefetchCurrentView, 4000);
    });

    map.on("load", () => {
      radarLayersRef.current = new RadarLayers(map);
      forecastLayerRef.current = new ForecastLayer(map);
      setStyleReady(true);
      reportView();
      const { resorts: rs, favouriteIds: favs, selectedId: sel } = latest.current;
      map.addSource(RESORT_SOURCE, { type: "geojson", data: resortFeatures(rs, favs, sel) });
      map.addLayer({
        id: "resort-selected-ring",
        type: "circle",
        source: RESORT_SOURCE,
        filter: ["==", ["get", "selected"], true],
        paint: {
          "circle-radius": 11,
          "circle-color": "rgba(125, 211, 252, 0.18)",
          "circle-stroke-color": "#7DD3FC",
          "circle-stroke-width": 1.5,
        },
      });
      map.addLayer({
        id: "resort-pins",
        type: "circle",
        source: RESORT_SOURCE,
        paint: {
          "circle-radius": 6,
          "circle-color": ["case", ["get", "favourite"], "#FB7185", "#FFFFFF"],
          "circle-stroke-color": "#0B1220",
          "circle-stroke-width": 2,
        },
      });
      map.addLayer({
        id: "resort-labels",
        type: "symbol",
        source: RESORT_SOURCE,
        layout: {
          "text-field": ["get", "name"],
          "text-font": ["Noto Sans Bold"],
          "text-size": 13,
          "text-anchor": "left",
          "text-offset": [0.85, 0],
          "text-allow-overlap": true,
          "text-ignore-placement": true,
        },
        paint: {
          "text-color": "#F8FAFC",
          "text-halo-color": "#0B1220",
          "text-halo-width": 1.8,
        },
      });

      for (const layer of ["resort-pins", "resort-labels"]) {
        map.on("click", layer, (e: MapLayerMouseEvent) => {
          const id = e.features?.[0]?.properties?.id;
          if (typeof id === "string") onSelectRef.current(id);
        });
        map.on("mouseenter", layer, () => (map.getCanvas().style.cursor = "pointer"));
        map.on("mouseleave", layer, () => (map.getCanvas().style.cursor = ""));
      }
    });

    const resize = new ResizeObserver(() => map.resize());
    resize.observe(containerRef.current);

    return () => {
      resize.disconnect();
      radarLayersRef.current = null;
      forecastLayerRef.current = null;
      setStyleReady(false);
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Keep the pin data in sync with favourites and selection.
  useEffect(() => {
    const src = mapRef.current?.getSource(RESORT_SOURCE) as GeoJSONSource | undefined;
    src?.setData(resortFeatures(resorts, favouriteIds, selectedId));
  }, [resorts, favouriteIds, selectedId]);

  // Radar frames: show the current one, preload the next, hide the rest.
  const radarVisible = activeLayer === "radar";
  useEffect(() => {
    const layers = radarLayersRef.current;
    if (!styleReady || !layers) return;
    layers.sync(radar.frames, radar.source, radarVisible, radar.index, radar.playing);
    radarReadyRef.current = (i: number) => layers.isFrameLoaded(radar.frames, i);
  }, [styleReady, radar.frames, radar.source, radar.index, radar.playing, radarVisible, radarReadyRef]);

  // Forecast grid layer (Phase 4).
  const forecastUrlKey = forecast ? JSON.stringify(forecast) : "";
  useEffect(() => {
    if (!styleReady) return;
    forecastLayerRef.current?.sync(forecast);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styleReady, forecastUrlKey]);

  // BC snow-station dots with observed depth.
  useEffect(() => {
    const map = mapRef.current;
    if (!styleReady || !map) return;
    const data = stations ?? { type: "FeatureCollection" as const, features: [] };
    const src = map.getSource(STATION_SOURCE) as GeoJSONSource | undefined;
    if (src) src.setData(data);
    else {
      map.addSource(STATION_SOURCE, {
        type: "geojson",
        data,
        attribution: "Snow stations: BC Government (ASWS)",
      });
      map.addLayer(
        {
          id: "station-dots",
          type: "circle",
          source: STATION_SOURCE,
          paint: {
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 5, 4, 9, 7],
            "circle-color": stationColour,
            "circle-stroke-color": "#0B1220",
            "circle-stroke-width": 1.5,
          },
        },
        "resort-selected-ring",
      );
      map.addLayer(
        {
          id: "station-labels",
          type: "symbol",
          source: STATION_SOURCE,
          minzoom: 6.5,
          layout: {
            "text-field": ["get", "label"],
            "text-font": ["Noto Sans Regular"],
            "text-size": 11,
            "text-anchor": "top",
            "text-offset": [0, 0.7],
          },
          paint: { "text-color": "#E2E8F0", "text-halo-color": "#0B1220", "text-halo-width": 1.4 },
        },
        "resort-selected-ring",
      );
    }
  }, [styleReady, stations]);

  // Fly to the selected resort when asked (search, sidebar click).
  useEffect(() => {
    if (flyToken === 0) return;
    const map = mapRef.current;
    const r = resorts.find((x) => x.id === latest.current.selectedId);
    if (!map || !r) return;
    map.flyTo({ center: r.base.coord, zoom: Math.max(map.getZoom(), 8.5), duration: 1200, essential: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flyToken]);

  return (
    <div className="map-shell">
      <div ref={containerRef} className="map-canvas" />
      <div className="map-badge">
        {radarVisible && radar.source
          ? `Radar: ${radar.source === "geomet" ? "Environment Canada" : "RainViewer"} · Terrain: AWS Terrain Tiles`
          : forecast
            ? "Forecast: Open-Meteo 7-model blend · Terrain: AWS Terrain Tiles"
            : "Terrain: AWS Terrain Tiles"}
      </div>
      <MapLegend layer={activeLayer} radar={radar.legend} forecast={forecastLegend} />
    </div>
  );
}
