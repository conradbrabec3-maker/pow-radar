import { useEffect, useRef, useState } from "react";
import { ArrowLeft, X } from "lucide-react";
import {
  AttributionControl,
  Map as MLMap,
  NavigationControl,
  type GeoJSONSource,
  type GeoJSONFeature,
  type MapLayerMouseEvent,
} from "maplibre-gl";
import type { FeatureCollection, Point } from "geojson";
import { buildTopoStyle, LIFT_COLOUR, RUN_COLOURS, TOPO_LAYERS } from "../topo/topoStyle";
import { difficultyClass, DIFFICULTY_LABEL, runPieces, type Difficulty } from "../topo/skiData";
import { elevationSampler } from "../topo/dem";
import { aspectName, joinPieces, runStats, type RunStats } from "../topo/runStats";
import { gridTileUrl } from "../map/forecastLayer";
import { dist, elev as fmtElev, snow, unitSystem } from "../lib/units";
import type { LonLat, Resort } from "../types/forecast";

interface Props {
  resort: Resort;
  /** Blended next-24 h summit snowfall, for the Fresh snow legend (null while loading). */
  next24hCm: number | null;
  onClose: () => void;
}

type Toggle = "runs" | "lifts" | "fresh" | "tilt";

interface SelectedRun {
  id: string;
  name: string;
  difficulty: Difficulty;
  stats: RunStats | null | "loading";
}

const HOUR = 3_600_000;
const MARKERS = "topo-markers";

/** The four corners of a GeoJSON geometry's lon/lat extent. */
function bboxOf(coords: LonLat[]): [number, number, number, number] {
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of coords) {
    w = Math.min(w, x);
    s = Math.min(s, y);
    e = Math.max(e, x);
    n = Math.max(n, y);
  }
  return [w, s, e, n];
}

function flatCoords(f: GeoJSONFeature): LonLat[] {
  const g = f.geometry;
  if (g.type === "LineString") return g.coordinates as LonLat[];
  if (g.type === "MultiLineString" || g.type === "Polygon") return (g.coordinates as LonLat[][]).flat();
  if (g.type === "MultiPolygon") return (g.coordinates as LonLat[][][]).flat(2);
  return [];
}

/** §5.3 terrain view: light topo, real runs and lifts, slope angle and aspect on click. */
export function TopoView({ resort, next24hCm, onClose }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const [on, setOn] = useState<Record<Toggle, boolean>>({ runs: true, lifts: true, fresh: false, tilt: false });
  const [selected, setSelected] = useState<SelectedRun | null>(null);
  const [skiArea, setSkiArea] = useState<{ name: string; runs: number; lifts: number } | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Create the map once per resort.
  useEffect(() => {
    if (!containerRef.current) return;
    const map = new MLMap({
      container: containerRef.current,
      style: buildTopoStyle(unitSystem()),
      center: resort.base.coord,
      zoom: 13.4,
      maxZoom: 17,
      minZoom: 9,
      attributionControl: false,
      maxPitch: 70,
    });
    map.addControl(new AttributionControl({ compact: true }), "bottom-right");
    map.addControl(new NavigationControl({ visualizePitch: true }), "top-right");
    mapRef.current = map;
    if (import.meta.env.DEV) (window as unknown as { __topo?: MLMap }).__topo = map;

    // Framing runs on "idle" up to 3 times: each fit loads more tiles, which may reveal more lifts.
    let fits = 0;
    let lastBox = "";
    map.on("load", () => {
      map.addSource(MARKERS, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: "topo-marker-dots",
        type: "circle",
        source: MARKERS,
        paint: { "circle-radius": 5, "circle-color": "#0B1220", "circle-stroke-color": "#FFFFFF", "circle-stroke-width": 2 },
      });
      map.addLayer({
        id: "topo-marker-labels",
        type: "symbol",
        source: MARKERS,
        layout: {
          "text-field": ["get", "label"],
          "text-font": ["Noto Sans Bold"],
          "text-size": 12,
          "text-anchor": ["get", "anchor"],
          "text-offset": [0, 0.9],
          "text-allow-overlap": true,
        },
        paint: { "text-color": "#0B1220", "text-halo-color": "#FFFFFF", "text-halo-width": 2 },
      });
      map.addLayer({
        id: "ski-run-selected",
        type: "line",
        source: "openskimap",
        "source-layer": "runs",
        filter: ["==", ["get", "id"], ""],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#FACC15", "line-width": 8, "line-opacity": 0.75 },
      }, "ski-runs");
      setReady(true);
    });

    // Once the ski area's tiles are in: find the ski area, frame its lifts, place summit/base markers.
    map.on("idle", () => {
      if (fits >= 3) return;
      const areas = map.querySourceFeatures("openskimap", { sourceLayer: "skiareas" });
      if (areas.length === 0) return;
      const near = areas
        .map((a) => {
          const [x, y] = (a.geometry as Point).coordinates;
          return { a, d: Math.hypot(x - resort.base.coord[0], y - resort.base.coord[1]) };
        })
        .sort((p, q) => p.d - q.d)[0];
      if (!near || near.d > 0.08) return;
      const areaId = String(near.a.properties.id);
      const ofArea = (f: GeoJSONFeature) => String(f.properties.skiAreas ?? "").includes(areaId);
      const lifts = map.querySourceFeatures("openskimap", { sourceLayer: "lifts" }).filter(ofArea);
      const runs = map.querySourceFeatures("openskimap", { sourceLayer: "runs" }).filter(ofArea);
      if (lifts.length === 0) return;
      setSkiArea({
        name: String(near.a.properties.name ?? resort.name),
        runs: new Set(runs.map((r) => r.properties.id)).size,
        lifts: new Set(lifts.map((l) => l.properties.id)).size,
      });
      const pts = lifts.flatMap(flatCoords);
      const [w, s, e, n] = bboxOf(pts);
      const box = [w, s, e, n].map((v) => v.toFixed(3)).join();
      if (box === lastBox) {
        fits = 3;
        return;
      }
      lastBox = box;
      fits++;
      map.fitBounds(
        [
          [w, s],
          [e, n],
        ],
        { padding: 70, duration: 800, maxZoom: 14.5 },
      );
      // Highest lift top and lowest lift bottom, by DEM.
      void elevationSampler([w, s, e, n], 13).then((elev) => {
        let top: { p: LonLat; z: number } | null = null;
        let bottom: { p: LonLat; z: number } | null = null;
        for (const l of lifts) {
          const c = flatCoords(l);
          for (const p of [c[0], c[c.length - 1]]) {
            const z = elev(p[0], p[1]);
            if (z === null) continue;
            if (!top || z > top.z) top = { p, z };
            if (!bottom || z < bottom.z) bottom = { p, z };
          }
        }
        if (!top || !bottom) return;
        const fc: FeatureCollection<Point> = {
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              geometry: { type: "Point", coordinates: top.p },
              properties: { label: `▲ Top ${fmtElev(resort.summit.elevationM)}`, anchor: "top" },
            },
            {
              type: "Feature",
              geometry: { type: "Point", coordinates: bottom.p },
              properties: { label: `Base ${fmtElev(resort.base.elevationM)}`, anchor: "top" },
            },
          ],
        };
        (map.getSource(MARKERS) as GeoJSONSource | undefined)?.setData(fc);
      });
    });

    // Click a run → slope angle and aspect from the DEM.
    let clickSeq = 0;
    const onRunClick = async (e: MapLayerMouseEvent) => {
      const f = e.features?.[0];
      if (!f) return;
      const id = String(f.properties.id);
      const seq = ++clickSeq;
      setSelected({
        id,
        name: String(f.properties.name ?? "Unnamed run"),
        difficulty: difficultyClass(f.properties.difficulty),
        stats: "loading",
      });
      map.setFilter("ski-run-selected", ["==", ["get", "id"], id]);
      // The run's extent from every rendered piece of it, then full geometry from z14 tiles.
      const pieces = map.querySourceFeatures("openskimap", { sourceLayer: "runs", filter: ["==", ["get", "id"], id] });
      const [w, s, ee, n] = bboxOf(pieces.flatMap(flatCoords));
      const pad = 0.002;
      const bbox: [number, number, number, number] = [w - pad, s - pad, ee + pad, n + pad];
      const [geom, elev] = await Promise.all([runPieces(id, bbox), elevationSampler(bbox)]);
      if (seq !== clickSeq) return;
      const stats = runStats(joinPieces(geom), elev);
      setSelected((cur) => (cur && cur.id === id ? { ...cur, stats } : cur));
    };
    map.on("click", "ski-runs", onRunClick);
    map.on("click", "ski-run-areas", onRunClick);
    for (const l of ["ski-runs", "ski-run-areas"]) {
      map.on("mouseenter", l, () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", l, () => (map.getCanvas().style.cursor = ""));
    }

    const resize = new ResizeObserver(() => map.resize());
    resize.observe(containerRef.current);
    return () => {
      resize.disconnect();
      map.remove();
      mapRef.current = null;
      setReady(false);
    };
  }, [resort]);

  // Toggles.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    for (const l of TOPO_LAYERS.runs) map.setLayoutProperty(l, "visibility", on.runs ? "visible" : "none");
    map.setLayoutProperty("ski-run-selected", "visibility", on.runs ? "visible" : "none");
    for (const l of TOPO_LAYERS.lifts) map.setLayoutProperty(l, "visibility", on.lifts ? "visible" : "none");

    // Fresh snow: blended next-24 h snowfall, downscaled to the terrain, semi-transparent purple.
    const now = Math.floor(Date.now() / HOUR) * HOUR;
    const url = `${gridTileUrl({ layer: "snowfall", from: now, to: now + 24 * HOUR })}&style=fresh`;
    if (on.fresh && !map.getSource("fresh-snow")) {
      map.addSource("fresh-snow", {
        type: "raster",
        tiles: [url],
        tileSize: 256,
        maxzoom: 12,
        attribution: '<a href="https://open-meteo.com/">Weather data by Open-Meteo.com</a>',
      });
      map.addLayer({ id: "fresh-snow", type: "raster", source: "fresh-snow", paint: { "raster-opacity": 0.55 } }, "contour-minor");
    }
    if (map.getLayer("fresh-snow")) map.setLayoutProperty("fresh-snow", "visibility", on.fresh ? "visible" : "none");

    if (on.tilt) {
      map.setTerrain({ source: "dem-3d", exaggeration: 1.2 });
      map.easeTo({ pitch: 60, duration: 600 });
    } else {
      map.setTerrain(null);
      map.easeTo({ pitch: 0, bearing: 0, duration: 600 });
    }
  }, [on, ready]);

  const vertical = resort.summit.elevationM - resort.base.elevationM;
  const toggle = (k: Toggle) => setOn((o) => ({ ...o, [k]: !o[k] }));
  const pills: Array<[Toggle, string]> = [
    ["runs", "Runs"],
    ["lifts", "Lifts"],
    ["fresh", "Fresh snow"],
    ["tilt", "3D"],
  ];

  return (
    <section className="topo" aria-label={`${resort.name} terrain`}>
      <div className="topo__head">
        <button type="button" className="icon-button topo__back" onClick={onClose} aria-label="Back to the main map">
          <ArrowLeft size={18} />
        </button>
        <div>
          <h2 className="topo__title">{resort.name} terrain</h2>
          <div className="topo__subtitle">
            Contours every {unitSystem() === "imperial" ? "200 ft" : "50 m"} from the DEM · runs and lifts from OpenSkiMap
            {skiArea ? ` · ${skiArea.runs} runs, ${skiArea.lifts} lifts` : ""}
          </div>
        </div>
        <nav className="layer-pills topo__pills" aria-label="Topo layers">
          {pills.map(([k, label]) => (
            <button key={k} type="button" className={`pill ${on[k] ? "pill--active" : ""}`} aria-pressed={on[k]} onClick={() => toggle(k)}>
              {label}
            </button>
          ))}
        </nav>
      </div>

      <div className="topo__map-shell">
        <div ref={containerRef} className="topo__map" />
        <div className="topo__legend">
          <span>
            <i style={{ background: RUN_COLOURS.easy }} /> Beginner
          </span>
          <span>
            <i style={{ background: RUN_COLOURS.intermediate }} /> Intermediate
          </span>
          <span>
            <i style={{ background: RUN_COLOURS.advanced }} /> Expert
          </span>
          <span>
            <i style={{ background: RUN_COLOURS.freeride }} /> Freeride
          </span>
          <span>
            <i className="topo__legend-lift" style={{ borderColor: LIFT_COLOUR }} /> Lift
          </span>
          {on.fresh && (
            <span>
              <i style={{ background: "#8B5CF6" }} /> Next 24 h snow
              {next24hCm !== null ? ` (summit ${snow(next24hCm)}${next24hCm < 1 ? ": nothing to show" : ""})` : ""}
            </span>
          )}
        </div>
      </div>

      <div className="topo__foot">
        <div className="card topo__stat">
          <div className="stat-label">Vertical drop</div>
          <div className="stat-big">{fmtElev(vertical)}</div>
          <div className="stat-small muted">
            {fmtElev(resort.base.elevationM).replace(/ (m|ft)$/, "")} → {fmtElev(resort.summit.elevationM)}
          </div>
        </div>
        <div className="card topo__run">
          {!selected ? (
            <div className="topo__hint">
              Click any run for its <strong>slope angle and aspect</strong>
            </div>
          ) : (
            <>
              <div className="topo__run-head">
                <div>
                  <span className="topo__run-chip" style={{ background: RUN_COLOURS[selected.difficulty] }}>
                    {DIFFICULTY_LABEL[selected.difficulty]}
                  </span>
                  <strong className="topo__run-name">{selected.name}</strong>
                </div>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Clear the selected run"
                  onClick={() => {
                    setSelected(null);
                    mapRef.current?.setFilter("ski-run-selected", ["==", ["get", "id"], ""]);
                  }}
                >
                  <X size={16} />
                </button>
              </div>
              {selected.stats === "loading" ? (
                <div className="topo__hint">Measuring the run on the DEM…</div>
              ) : selected.stats === null ? (
                <div className="topo__hint">No elevation data for this run.</div>
              ) : (
                <dl className="topo__stats">
                  <div>
                    <dt>Length</dt>
                    <dd>{dist(selected.stats.lengthM / 1000)}</dd>
                  </div>
                  <div>
                    <dt>Vertical</dt>
                    <dd>{fmtElev(selected.stats.verticalM)}</dd>
                  </div>
                  <div>
                    <dt>Avg slope</dt>
                    <dd>{Math.round(selected.stats.avgSlopeDeg)}°</dd>
                  </div>
                  <div>
                    <dt>Max slope</dt>
                    <dd>{Math.round(selected.stats.maxSlopeDeg)}°</dd>
                  </div>
                  <div>
                    <dt>Aspect</dt>
                    <dd>
                      {selected.stats.aspectDeg === null
                        ? "—"
                        : `${aspectName(selected.stats.aspectDeg)} ${Math.round(selected.stats.aspectDeg)}°`}
                    </dd>
                  </div>
                </dl>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
