import { useEffect, useRef } from "react";
import { AttributionControl, Map as MLMap, type GeoJSONSource, type MapLayerMouseEvent } from "maplibre-gl";
import type { FeatureCollection, Point } from "geojson";
import { buildBaseStyle } from "../map/mapStyle";
import type { MapLayerId, Resort } from "../types/forecast";
import { MapLegend } from "./MapLegend";

interface Props {
  resorts: Resort[];
  favouriteIds: string[];
  selectedId: string;
  activeLayer: MapLayerId;
  /** Increment-only token: when it changes, the map flies to the selected resort. */
  flyToken: number;
  onSelectResort: (id: string) => void;
}

/** Initial view: southern BC / AB Rockies, covering all seeded resorts (like the reference). */
const INITIAL_BOUNDS: [[number, number], [number, number]] = [
  [-123.9, 48.9],
  [-114.2, 52.3],
];

const RESORT_SOURCE = "resorts";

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

export function MapView({ resorts, favouriteIds, selectedId, activeLayer, flyToken, onSelectResort }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const onSelectRef = useRef(onSelectResort);
  onSelectRef.current = onSelectResort;
  const latest = useRef({ resorts, favouriteIds, selectedId });
  latest.current = { resorts, favouriteIds, selectedId };

  // Create the map once.
  useEffect(() => {
    if (!containerRef.current) return;
    const map = new MLMap({
      container: containerRef.current,
      style: buildBaseStyle(),
      bounds: INITIAL_BOUNDS,
      fitBoundsOptions: { padding: 24 },
      maxZoom: 15,
      minZoom: 2,
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
    });
    map.touchZoomRotate.disableRotation();
    map.addControl(new AttributionControl({ compact: true }), "bottom-right");
    mapRef.current = map;

    map.on("load", () => {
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
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Keep the pin data in sync with favourites and selection.
  useEffect(() => {
    const src = mapRef.current?.getSource(RESORT_SOURCE) as GeoJSONSource | undefined;
    src?.setData(resortFeatures(resorts, favouriteIds, selectedId));
  }, [resorts, favouriteIds, selectedId]);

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
      <div className="map-badge">Terrain: AWS Terrain Tiles</div>
      <MapLegend layer={activeLayer} />
    </div>
  );
}
