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
import { buildForecastFrames, forecastFrameTimes } from "./radar/forecastFrames";
import type { ForecastLegendInfo, RadarLegendInfo } from "./components/MapLegend";
import type { ForecastLayerParams } from "./map/forecastLayer";
import { GRID_MIN_ZOOM } from "./grid/protocol";
import { gridStatus, onGridStatus, type GridStatus } from "./grid/gridStore";
import { useAswsDepth, useAvalanche } from "./obs/hooks";
import { latestObservation, STATIONS } from "./obs/asws";
import { SettingsView } from "./components/SettingsUi";
import { getSettings, REGION_VIEW, updateSettings, useSettings } from "./settings/settings";
import { initialFavourites, saveFavourites } from "./resorts/favourites";
import { resortFromEntry, type SkiAreaEntry } from "./resorts/catalog";
import { timezoneAt } from "./resorts/timezone";
import { snow } from "./lib/units";
import type { FeatureCollection, Point } from "geojson";
import type { MapLayerId, Resort, ResortForecast } from "./types/forecast";

const SEED = resortSeed.resorts as Resort[];
const DEFAULT_ID = resortSeed.defaultResortId;

/**
 * Forecast-layer slider steps (hours ahead): temperature / snow depth at that time. Every 6 h for
 * three days, then every 12 h out to a week (the 7-day outlook).
 */
const FORECAST_STEPS = [0, 6, 12, 18, 24, 30, 36, 42, 48, 54, 60, 66, 72, 84, 96, 108, 120, 132, 144, 156, 168];
const FORECAST_LABELS = FORECAST_STEPS.map((h) => (h === 0 ? "Now" : h > 72 && h % 24 === 0 ? `+${h / 24}d` : `+${h}h`));
/** Snowfall slider: accumulation over the next N hours (§5.2: next 24/48/72 h, now out to 7 days). */
const SNOWFALL_STEPS = [6, 12, 24, 36, 48, 72, 96, 120, 168];
const SNOWFALL_LABELS = SNOWFALL_STEPS.map((h) => (h > 72 ? `next ${h / 24} days` : `next ${h} h`));
const SNOWFALL_DEFAULT = SNOWFALL_STEPS.indexOf(24);
const HOUR = 3_600_000;

function dayClock(t: number): string {
  return new Date(t).toLocaleString("en-CA", { weekday: "short", hour: "numeric", timeZone: DISPLAY_TZ });
}

function clockTime(t: number): string {
  return new Date(t).toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit", timeZone: DISPLAY_TZ });
}

function useGridStatus(): GridStatus {
  const [s, set] = useState(gridStatus);
  useEffect(() => onGridStatus(set), []);
  // A free-tier limit ends on its own: re-read the status then so the legend clears.
  const until = s.limited?.until;
  useEffect(() => {
    if (!until) return;
    const t = setTimeout(() => set(gridStatus()), Math.max(0, until - Date.now()) + 100);
    return () => clearTimeout(t);
  }, [until]);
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

function mergeResorts(...lists: Resort[][]): Resort[] {
  const out = new Map<string, Resort>();
  for (const list of lists) for (const r of list) if (!out.has(r.id)) out.set(r.id, r);
  return [...out.values()];
}

/** Where the map opens, from Settings → Map at start. */
function startView(resorts: Resort[]): { center: [number, number]; zoom: number } | null {
  const s = getSettings();
  if (s.mapStart === "lastView" && s.lastView) return s.lastView;
  if (s.mapStart === "defaultResort") {
    const r = resorts.find((x) => x.id === s.defaultResortId);
    if (r) return { center: r.base.coord, zoom: 9 };
  }
  return null;
}

export default function App() {
  const settings = useSettings();
  const [favouriteIds, setFavouriteIds] = useState<string[]>(() => initialFavourites().ids);
  /** Resorts added from the OpenSkiMap search: saved ones (favourites) plus this session's look-ups. */
  const [customResorts, setCustomResorts] = useState<Resort[]>(() => initialFavourites().custom);
  const RESORTS = useMemo(() => mergeResorts(SEED, customResorts), [customResorts]);
  const [selectedId, setSelectedId] = useState<string>(() => {
    const want = getSettings().defaultResortId;
    return mergeResorts(SEED, initialFavourites().custom).some((r) => r.id === want) ? want : DEFAULT_ID;
  });
  const [initialView] = useState(() => startView(mergeResorts(SEED, initialFavourites().custom)));
  const [reloadToken, setReloadToken] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [activeLayer, setActiveLayer] = useState<MapLayerId>("radar");
  const [flyToken, setFlyToken] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // ---- Radar (Phase 2) ----
  const [viewCenter, setViewCenter] = useState<[number, number]>(initialView?.center ?? REGION_VIEW.center);
  const [viewZoom, setViewZoom] = useState(initialView?.zoom ?? REGION_VIEW.zoom);
  // Remember the view for "Map at start → Where I left it" (written a moment after the map stops).
  useEffect(() => {
    const t = setTimeout(() => {
      const center: [number, number] = [Math.round(viewCenter[0] * 1e4) / 1e4, Math.round(viewCenter[1] * 1e4) / 1e4];
      const zoom = Math.round(viewZoom * 100) / 100;
      const last = getSettings().lastView;
      if (!last || last.center[0] !== center[0] || last.center[1] !== center[1] || last.zoom !== zoom) {
        updateSettings({ lastView: { center, zoom } });
      }
    }, 1500);
    return () => clearTimeout(t);
  }, [viewCenter, viewZoom]);
  const radarActive = activeLayer === "radar";
  // Hour-aligned "now" so tiles stay cacheable; ticks over each hour.
  const [nowHour, setNowHour] = useState(() => Math.floor(Date.now() / HOUR) * HOUR);
  useEffect(() => {
    const t = setInterval(() => setNowHour(Math.floor(Date.now() / HOUR) * HOUR), 60_000);
    return () => clearInterval(t);
  }, []);
  const radarFeed = useRadar(radarActive, !inGeometCoverage(viewCenter));
  // The radar timeline continues past the nowcast with the model forecast (radar/forecastFrames.ts).
  const radar = useMemo(() => {
    const observed = radarFeed.frames.filter((f) => f.kind === "observed");
    const last = radarFeed.frames[radarFeed.frames.length - 1];
    if (!last || !observed.length) return radarFeed;
    const latest = observed[observed.length - 1].time;
    const forecast = buildForecastFrames(forecastFrameTimes(last.time, nowHour), latest);
    return { ...radarFeed, frames: [...radarFeed.frames, ...forecast] };
  }, [radarFeed, nowHour]);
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

  const radarLabels = useMemo(
    () => radar.frames.map((f) => (f.kind === "forecast" ? dayClock(f.time) : formatOffset(f.offsetMin))),
    [radar.frames],
  );
  const currentFrame = radar.frames[Math.min(radarIndex, radar.frames.length - 1)];
  const onForecastFrame = currentFrame?.kind === "forecast";
  const radarLegend: RadarLegendInfo = {
    status: radar.status,
    frameCaption: currentFrame
      ? currentFrame.kind === "forecast"
        ? `${dayClock(currentFrame.time)} · model forecast`
        : `${clock(currentFrame.time)}${currentFrame.kind === "nowcast" ? " · nowcast" : ""}`
      : "",
    forecastNote: onForecastFrame ? (viewZoom < GRID_MIN_ZOOM ? "Zoom in to see the forecast" : "Model forecast, not radar") : null,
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
                properties: {
                  id: st.id,
                  name: st.name,
                  elevationM: st.elevationM,
                  depthCm: Math.round(o.value),
                  label: snow(o.value),
                },
              },
            ]
          : [];
      }),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asws.table, settings.units]);
  const forecastLegend: ForecastLegendInfo = {
    caption: isSnowfall
      ? SNOWFALL_LABELS[snowfallIndex]
      : FORECAST_STEPS[forecastIndex] === 0
        ? "now"
        : dayClock(nowHour + FORECAST_STEPS[forecastIndex] * HOUR),
    status:
      viewZoom < GRID_MIN_ZOOM
        ? "Zoom in to see the forecast"
        : grid.limited && grid.limited.kind !== "minute"
          ? `Free Open-Meteo ${grid.limited.kind === "day" ? "daily" : "hourly"} limit reached. Trying again at ${grid.limited.kind === "day" ? dayClock(grid.limited.until) : clockTime(grid.limited.until)}`
          : grid.loading > grid.waiting
            ? "Loading model grid…"
            : grid.waiting > 0
              ? "More of the grid loads within a minute (free-API limit)"
          : grid.failed > 0 && grid.loaded === 0
            ? "Forecast grid unavailable. Retrying when you move the map."
            : `${ago(grid.fetchedAt) ?? ""}${grid.stale ? " · offline" : ""}`,
    note:
      activeLayer === "snowDepth" && stationDots
        ? `Dots: observed depth at ${stationDots.features.length} BC snow stations`
        : null,
  };

  useEffect(() => installExternalLinkHandler(), []);
  // Save favourites (with the full details of any resort that came from the search).
  const firstSave = useRef(true);
  useEffect(() => {
    if (firstSave.current) {
      firstSave.current = false;
      return;
    }
    saveFavourites({ version: 1, ids: favouriteIds, custom: customResorts.filter((r) => favouriteIds.includes(r.id)) });
  }, [favouriteIds, customResorts]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3200);
    return () => clearTimeout(t);
  }, [notice]);

  // Live blended forecasts (Phase 3) for favourites plus whichever resort is selected.
  const forecastTargets = useMemo(
    () => RESORTS.filter((r) => favouriteIds.includes(r.id) || r.id === selectedId),
    [RESORTS, favouriteIds, selectedId],
  );
  const forecastEntries = useForecasts(forecastTargets, reloadToken);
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

  const favourites = useMemo(() => RESORTS.filter((r) => favouriteIds.includes(r.id)), [RESORTS, favouriteIds]);
  const selected = RESORTS.find((r) => r.id === selectedId) ?? RESORTS[0];
  const avalanche = useAvalanche(selected);
  const alerts = usePowderAlerts(favourites, forecasts, settings.defaultThresholdCm);
  const verificationLog = useVerificationLog(favourites, forecasts, asws.table);

  const toggleFavourite = useCallback((id: string) => {
    setFavouriteIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  }, []);

  const selectAndFly = useCallback((id: string) => {
    setSelectedId(id);
    setFlyToken((t) => t + 1);
  }, []);

  // A ski area from the OpenSkiMap search: look up its time zone, then treat it like any resort.
  const pickSkiArea = useCallback(
    async (area: SkiAreaEntry) => {
      setNotice(`Loading ${area.name}…`);
      const resort = resortFromEntry(area, await timezoneAt(area.center));
      setCustomResorts((list) => mergeResorts(list, [resort]));
      selectAndFly(resort.id);
      setNotice(null);
    },
    [selectAndFly],
  );

  // Manual refresh (§7): radar frame list now, forecasts older than 10 min.
  const [refreshing, setRefreshing] = useState(false);
  const refresh = useCallback(() => {
    setRefreshing(true);
    setReloadToken((t) => t + 1);
    void Promise.resolve(radar.reload()).finally(() => setTimeout(() => setRefreshing(false), 600));
  }, [radar]);

  // Open-Meteo unreachable: every forecast we have is an offline copy, or none loaded at all.
  const targetStates = forecastTargets.map((r) => forecastEntries[r.id]);
  const offlineSince = (() => {
    if (targetStates.length === 0 || targetStates.some((e) => !e || e.status === "loading")) return null;
    const ready = targetStates.filter((e) => e.forecast);
    if (ready.length > 0 && ready.every((e) => e.forecast!.stale)) {
      return `Can't reach Open-Meteo. Showing forecasts from ${ago(Math.min(...ready.map((e) => Date.parse(e.forecast!.updatedAt))))?.replace("Updated ", "")}.`;
    }
    if (ready.length === 0 && targetStates.every((e) => e.status === "error")) {
      return "Can't reach Open-Meteo, and there's no saved forecast yet. Retrying automatically.";
    }
    return null;
  })();

  return (
    <div className="app">
      <Header
        ref={searchRef}
        resorts={RESORTS}
        activeLayer={activeLayer}
        onLayerChange={setActiveLayer}
        onPickResort={selectAndFly}
        onPickSkiArea={(a) => void pickSkiArea(a)}
        refreshing={refreshing}
        onRefresh={refresh}
        onOpenSettings={() => setSettingsOpen(true)}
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
          {offlineSince && (
            <div className="status-banner" role="status">
              {offlineSince}
            </div>
          )}
          <MapView
            resorts={RESORTS}
            favouriteIds={favouriteIds}
            selectedId={selectedId}
            activeLayer={activeLayer}
            flyToken={flyToken}
            onSelectResort={setSelectedId}
            radar={{ frames: radar.frames, index: radarIndex, source: radar.source, legend: radarLegend, playing: radarPlaying }}
            radarReadyRef={radarReadyRef}
            onViewChange={(center, zoom) => {
              setViewCenter(center);
              setViewZoom(zoom);
            }}
            forecast={forecastParams}
            stations={activeLayer === "snowDepth" ? stationDots : null}
            forecastLegend={forecastLegend}
            initialView={initialView}
          />
          {radarActive ? (
            <TimeSlider
              prefix={onForecastFrame ? "Forecast" : "Radar"}
              labels={radarLabels}
              index={radarIndex}
              onIndexChange={setRadarIndex}
              playing={radarPlaying}
              onPlayingChange={(play) => {
                // Play runs forward from where the slider is (from "Now": into the forecast); from the
                // end it starts again 2 h ago.
                if (play && radarIndex === radar.frames.length - 1) setRadarIndex(0);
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
          alertThreshold={thresholdFor(alerts.state, selected.id, settings.defaultThresholdCm)}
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
      {settingsOpen && (
        <SettingsView resorts={RESORTS} favouriteIds={favouriteIds} onClose={() => setSettingsOpen(false)} />
      )}
      {notice && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}
    </div>
  );
}
