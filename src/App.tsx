import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import resortSeed from "./data/resorts.json";
import { Header } from "./components/Header";
import { FavouritesSidebar } from "./components/FavouritesSidebar";
import { MapView } from "./components/MapView";
import { TimeSlider } from "./components/TimeSlider";
import { ResortPanel } from "./components/ResortPanel";
import { ModelBreakdown } from "./components/ModelBreakdown";
import { TopoView } from "./components/TopoView";
import { AccuracyView, PowderBanner } from "./components/AlertsUi";
import { usePowderAlerts, useVerificationLog } from "./alerts/hooks";
import { thresholdFor } from "./alerts/powder";
import { useForecasts } from "./blend/useForecasts";
import { installExternalLinkHandler } from "./lib/externalLinks";
import { formatOffset } from "./radar/geomet";
import { useRadar } from "./radar/useRadar";
import type { ForecastLegendInfo, RadarLegendInfo } from "./components/MapLegend";
import type { ForecastLayerParams } from "./map/forecastLayer";
import { GRID_MIN_ZOOM } from "./grid/protocol";
import { gridStatus, onGridStatus, type GridStatus } from "./grid/gridStore";
import { useAswsDepth, useAvalanche } from "./obs/hooks";
import { latestObservation, STATIONS } from "./obs/asws";
import type { FeatureCollection, Point } from "geojson";
import type { MapLayerId, Resort, ResortForecast } from "./types/forecast";

const RESORTS = resortSeed.resorts as Resort[];
const DEFAULT_ID = resortSeed.defaultResortId;

// Phase 1 keeps favourites in localStorage; Phase 3 moves them to the app data folder (§2, §5.4).
const FAV_KEY = "powradar.favourites.v1";
const INITIAL_FAVS = ["revelstoke", "lake-louise", "kicking-horse", "whistler-blackcomb", "fernie"];

/** Forecast-layer slider steps (hours ahead): temperature / snow depth at that time. */
const FORECAST_STEPS = [0, 6, 12, 18, 24, 30, 36, 42, 48, 54, 60, 66, 72];
const FORECAST_LABELS = FORECAST_STEPS.map((h) => (h === 0 ? "Now" : `+${h}h`));
/** Snowfall slider: accumulation over the next N hours (§5.2: next 24/48/72 h selectable). */
const SNOWFALL_STEPS = [6, 12, 24, 36, 48, 72];
const SNOWFALL_LABELS = SNOWFALL_STEPS.map((h) => `next ${h} h`);
const SNOWFALL_DEFAULT = SNOWFALL_STEPS.indexOf(24);
const HOUR = 3_600_000;

function dayClock(t: number): string {
  return new Date(t).toLocaleString("en-CA", { weekday: "short", hour: "numeric", timeZone: DISPLAY_TZ });
}

function useGridStatus(): GridStatus {
  const [s, set] = useState(gridStatus);
  useEffect(() => onGridStatus(set), []);
  return s;
}

/** Rough bounds of the GeoMet North American radar composite. Outside it we use RainViewer. */
function inGeometCoverage([lon, lat]: [number, number]): boolean {
  return lat >= 24 && lat <= 75 && lon >= -170 && lon <= -50;
}

/** App-wide display time zone (§1). Per-resort local time comes with the forecast panel in Phase 3. */
const DISPLAY_TZ = "America/Edmonton";

function clock(t: number): string {
  return new Date(t).toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit", timeZone: DISPLAY_TZ });
}

function ago(t: number | null): string | null {
  if (!t) return null;
  const min = Math.round((Date.now() - t) / 60_000);
  if (min < 1) return "Updated just now";
  if (min < 60) return `Updated ${min} min ago`;
  return `Updated ${Math.round(min / 60)} h ago`;
}

function loadFavourites(): string[] {
  try {
    const raw = localStorage.getItem(FAV_KEY);
    if (raw) {
      const ids = JSON.parse(raw);
      if (Array.isArray(ids)) return ids.filter((x): x is string => typeof x === "string");
    }
  } catch {
    /* fall through to defaults */
  }
  return INITIAL_FAVS;
}

export default function App() {
  const [favouriteIds, setFavouriteIds] = useState<string[]>(loadFavourites);
  const [selectedId, setSelectedId] = useState<string>(DEFAULT_ID);
  const [activeLayer, setActiveLayer] = useState<MapLayerId>("radar");
  const [flyToken, setFlyToken] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // ---- Radar (Phase 2) ----
  const [viewCenter, setViewCenter] = useState<[number, number]>([-118, 51]);
  const [viewZoom, setViewZoom] = useState(6);
  const radarActive = activeLayer === "radar";
  const radar = useRadar(radarActive, !inGeometCoverage(viewCenter));
  const [radarIndex, setRadarIndex] = useState(0);
  const [radarPlaying, setRadarPlaying] = useState(false);
  const radarReadyRef = useRef<((i: number) => boolean) | null>(null);

  // Jump to "Now" whenever a new frame list arrives (first load, 5-min refresh, source switch),
  // unless the user is mid-animation.
  const framesKey = radar.frames.map((f) => f.key).join("|");
  useEffect(() => {
    if (!radarPlaying) setRadarIndex(radar.nowIndex);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [framesKey]);

  // Playback: advance only once the next frame's tiles are in, and pause on the last frame.
  useEffect(() => {
    if (!radarPlaying || !radarActive || radar.frames.length < 2) return;
    let holdUntil = 0;
    const t = setInterval(() => {
      if (Date.now() < holdUntil) return;
      setRadarIndex((i) => {
        const next = (i + 1) % radar.frames.length;
        const ready = radarReadyRef.current?.(next) ?? true;
        if (!ready) return i;
        if (next === radar.frames.length - 1) holdUntil = Date.now() + 1500;
        return next;
      });
    }, 450);
    return () => clearInterval(t);
  }, [radarPlaying, radarActive, radar.frames.length]);

  const radarLabels = useMemo(() => radar.frames.map((f) => formatOffset(f.offsetMin)), [radar.frames]);
  const currentFrame = radar.frames[Math.min(radarIndex, radar.frames.length - 1)];
  const radarLegend: RadarLegendInfo = {
    status: radar.status,
    frameCaption: currentFrame
      ? `${clock(currentFrame.time)}${currentFrame.kind === "nowcast" ? " · nowcast" : ""}`
      : "",
    source: radar.source,
    updated: radar.fetchedAt ? `${ago(radar.fetchedAt)}${radar.stale ? " · offline" : ""}` : null,
    note: radar.note,
  };

  // ---- Forecast layers (Phase 4): blended model grid, downscaled to the terrain ----
  const [forecastIndex, setForecastIndex] = useState(0);
  const [snowfallIndex, setSnowfallIndex] = useState(SNOWFALL_DEFAULT);
  const [forecastPlaying, setForecastPlaying] = useState(false);
  const isSnowfall = activeLayer === "snowfall";
  const steps = isSnowfall ? SNOWFALL_STEPS : FORECAST_STEPS;
  const stepIndex = isSnowfall ? snowfallIndex : forecastIndex;
  const setStepIndex = isSnowfall ? setSnowfallIndex : setForecastIndex;
  useEffect(() => {
    if (!forecastPlaying || radarActive) return;
    // Slow enough for freshly requested tiles to draw.
    const t = setInterval(() => setStepIndex((i) => (i + 1) % steps.length), 1400);
    return () => clearInterval(t);
  }, [forecastPlaying, radarActive, steps.length, setStepIndex]);

  // Hour-aligned "now" so tiles stay cacheable; ticks over each hour.
  const [nowHour, setNowHour] = useState(() => Math.floor(Date.now() / HOUR) * HOUR);
  useEffect(() => {
    const t = setInterval(() => setNowHour(Math.floor(Date.now() / HOUR) * HOUR), 60_000);
    return () => clearInterval(t);
  }, []);
  const forecastParams: ForecastLayerParams | null = radarActive
    ? null
    : isSnowfall
      ? { layer: "snowfall", from: nowHour, to: nowHour + SNOWFALL_STEPS[snowfallIndex] * HOUR }
      : { layer: activeLayer as "temperature" | "snowDepth", at: nowHour + FORECAST_STEPS[forecastIndex] * HOUR };
  const grid = useGridStatus();

  // ---- Observations (Phase 4) ----
  const asws = useAswsDepth(true);
  const stationDots = useMemo<FeatureCollection<Point> | null>(() => {
    if (!asws.table) return null;
    return {
      type: "FeatureCollection",
      features: STATIONS.flatMap((st) => {
        const o = latestObservation(asws.table!, st);
        return o
          ? [
              {
                type: "Feature" as const,
                geometry: { type: "Point" as const, coordinates: st.coord },
                properties: { id: st.id, name: st.name, elevationM: st.elevationM, depthCm: Math.round(o.value) },
              },
            ]
          : [];
      }),
    };
  }, [asws.table]);
  const forecastLegend: ForecastLegendInfo = {
    caption: isSnowfall
      ? SNOWFALL_LABELS[snowfallIndex]
      : FORECAST_STEPS[forecastIndex] === 0
        ? "now"
        : dayClock(nowHour + FORECAST_STEPS[forecastIndex] * HOUR),
    status:
      viewZoom < GRID_MIN_ZOOM
        ? "Zoom in to see the forecast"
        : grid.loading > 0
          ? "Loading model grid…"
          : grid.failed > 0 && grid.loaded === 0
            ? "Forecast grid unavailable. Retrying when you move the map."
            : `${ago(grid.fetchedAt) ?? ""}${grid.stale ? " · offline" : ""}`,
    note:
      activeLayer === "snowDepth" && stationDots
        ? `Dots: observed depth at ${stationDots.features.length} BC snow stations`
        : null,
  };

  useEffect(() => installExternalLinkHandler(), []);
  useEffect(() => localStorage.setItem(FAV_KEY, JSON.stringify(favouriteIds)), [favouriteIds]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3200);
    return () => clearTimeout(t);
  }, [notice]);

  // Live blended forecasts (Phase 3) for favourites plus whichever resort is selected.
  const forecastTargets = useMemo(
    () => RESORTS.filter((r) => favouriteIds.includes(r.id) || r.id === selectedId),
    [favouriteIds, selectedId],
  );
  const forecastEntries = useForecasts(forecastTargets);
  const forecasts = useMemo<Record<string, ResortForecast>>(
    () =>
      Object.fromEntries(
        Object.entries(forecastEntries).flatMap(([id, e]) => (e.forecast ? [[id, e.forecast] as const] : [])),
      ),
    [forecastEntries],
  );
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [topoOpen, setTopoOpen] = useState(false);
  const [accuracyOpen, setAccuracyOpen] = useState(false);

  const favourites = useMemo(() => RESORTS.filter((r) => favouriteIds.includes(r.id)), [favouriteIds]);
  const selected = RESORTS.find((r) => r.id === selectedId) ?? RESORTS[0];
  const avalanche = useAvalanche(selected);
  const alerts = usePowderAlerts(favourites, forecasts);
  const verificationLog = useVerificationLog(favourites, forecasts, asws.table);

  const toggleFavourite = useCallback((id: string) => {
    setFavouriteIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  }, []);

  const selectAndFly = useCallback((id: string) => {
    setSelectedId(id);
    setFlyToken((t) => t + 1);
  }, []);

  return (
    <div className="app">
      <Header
        ref={searchRef}
        resorts={RESORTS}
        activeLayer={activeLayer}
        onLayerChange={setActiveLayer}
        onPickResort={selectAndFly}
      />
      <main className="layout">
        <FavouritesSidebar
          favourites={favourites}
          forecasts={forecasts}
          selectedId={selectedId}
          onSelect={selectAndFly}
          onToggleFavourite={toggleFavourite}
          onAddResort={() => searchRef.current?.focus()}
          onOpenAccuracy={() => setAccuracyOpen(true)}
        />
        <div className="map-column">
          <PowderBanner active={alerts.active} resorts={RESORTS} onSelect={selectAndFly} />
          <MapView
            resorts={RESORTS}
            favouriteIds={favouriteIds}
            selectedId={selectedId}
            activeLayer={activeLayer}
            flyToken={flyToken}
            onSelectResort={setSelectedId}
            radar={{ frames: radar.frames, index: radarIndex, source: radar.source, legend: radarLegend }}
            radarReadyRef={radarReadyRef}
            onViewChange={(center, zoom) => {
              setViewCenter(center);
              setViewZoom(zoom);
            }}
            forecast={forecastParams}
            stations={activeLayer === "snowDepth" ? stationDots : null}
            forecastLegend={forecastLegend}
          />
          {radarActive ? (
            <TimeSlider
              prefix="Radar"
              labels={radarLabels}
              index={radarIndex}
              onIndexChange={setRadarIndex}
              playing={radarPlaying}
              onPlayingChange={(play) => {
                // Starting from "Now" or the end replays the whole loop from 2 h ago, like OpenSnow.
                if (play && (radarIndex === radar.nowIndex || radarIndex === radar.frames.length - 1)) setRadarIndex(0);
                setRadarPlaying(play);
              }}
              nowIndex={radar.nowIndex}
              disabled={radar.status !== "ready"}
            />
          ) : (
            <TimeSlider
              prefix={isSnowfall ? "Snowfall" : "Forecast"}
              labels={isSnowfall ? SNOWFALL_LABELS : FORECAST_LABELS}
              index={stepIndex}
              onIndexChange={setStepIndex}
              playing={forecastPlaying}
              onPlayingChange={setForecastPlaying}
            />
          )}
        </div>
        <ResortPanel
          resort={selected}
          forecast={forecasts[selected.id]}
          status={forecastEntries[selected.id]?.status ?? "loading"}
          updatedText={
            forecasts[selected.id]
              ? `${ago(Date.parse(forecasts[selected.id].updatedAt))}${forecasts[selected.id].stale ? " · offline" : ""}`
              : null
          }
          onOpenDay={setOpenDay}
          avalanche={avalanche}
          alertThreshold={thresholdFor(alerts.state, selected.id)}
          onAlertThreshold={(cm) => alerts.setThreshold(selected.id, cm)}
          aswsTable={asws.table}
          isFavourite={favouriteIds.includes(selected.id)}
          onToggleFavourite={() => toggleFavourite(selected.id)}
          onOpenTopo={() => setTopoOpen(true)}
        />
        {topoOpen && <TopoView
            resort={selected}
            next24hCm={forecasts[selected.id]?.next24hCm ?? null}
            onClose={() => setTopoOpen(false)}
          />}
      </main>
      {openDay && forecasts[selected.id]?.daily.find((d) => d.date === openDay) && (
        <ModelBreakdown
          resort={selected}
          day={forecasts[selected.id].daily.find((d) => d.date === openDay)!}
          onClose={() => setOpenDay(null)}
        />
      )}
      {accuracyOpen && (
        <AccuracyView
          log={verificationLog}
          resorts={favourites.length ? favourites : RESORTS}
          initialId={favouriteIds.includes(selected.id) ? selected.id : (favourites[0]?.id ?? selected.id)}
          onClose={() => setAccuracyOpen(false)}
        />
      )}
      {notice && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}
    </div>
  );
}
