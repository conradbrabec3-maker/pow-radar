import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import resortSeed from "./data/resorts.json";
import { Header } from "./components/Header";
import { FavouritesSidebar } from "./components/FavouritesSidebar";
import { MapView } from "./components/MapView";
import { TimeSlider } from "./components/TimeSlider";
import { ResortPanel } from "./components/ResortPanel";
import { ModelBreakdown } from "./components/ModelBreakdown";
import { useForecasts } from "./blend/useForecasts";
import { installExternalLinkHandler } from "./lib/externalLinks";
import { formatOffset } from "./radar/geomet";
import { useRadar } from "./radar/useRadar";
import type { RadarLegendInfo } from "./components/MapLegend";
import type { MapLayerId, Resort, ResortForecast } from "./types/forecast";

const RESORTS = resortSeed.resorts as Resort[];
const DEFAULT_ID = resortSeed.defaultResortId;

// Phase 1 keeps favourites in localStorage; Phase 3 moves them to the app data folder (§2, §5.4).
const FAV_KEY = "powradar.favourites.v1";
const INITIAL_FAVS = ["revelstoke", "lake-louise", "kicking-horse", "whistler-blackcomb", "fernie"];

/** Forecast-layer slider steps (hours). Phase 4 wires real forecast hours to these. */
const FORECAST_STEPS = [0, 6, 12, 18, 24, 30, 36, 42, 48, 54, 60, 66, 72];
const FORECAST_LABELS = FORECAST_STEPS.map((h) => (h === 0 ? "Now" : `+${h}h`));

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

  // ---- Forecast layers: the slider works, layers arrive in Phase 4 ----
  const [forecastIndex, setForecastIndex] = useState(0);
  const [forecastPlaying, setForecastPlaying] = useState(false);
  useEffect(() => {
    if (!forecastPlaying || radarActive) return;
    const t = setInterval(() => setForecastIndex((i) => (i + 1) % FORECAST_STEPS.length), 700);
    return () => clearInterval(t);
  }, [forecastPlaying, radarActive]);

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

  const favourites = useMemo(() => RESORTS.filter((r) => favouriteIds.includes(r.id)), [favouriteIds]);
  const selected = RESORTS.find((r) => r.id === selectedId) ?? RESORTS[0];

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
        />
        <div className="map-column">
          <MapView
            resorts={RESORTS}
            favouriteIds={favouriteIds}
            selectedId={selectedId}
            activeLayer={activeLayer}
            flyToken={flyToken}
            onSelectResort={setSelectedId}
            radar={{ frames: radar.frames, index: radarIndex, source: radar.source, legend: radarLegend }}
            radarReadyRef={radarReadyRef}
            onViewChange={(center) => setViewCenter(center)}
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
              prefix="Forecast"
              labels={FORECAST_LABELS}
              index={forecastIndex}
              onIndexChange={setForecastIndex}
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
          isFavourite={favouriteIds.includes(selected.id)}
          onToggleFavourite={() => toggleFavourite(selected.id)}
          onOpenTopo={() => setNotice("The topo map view arrives in Phase 4.")}
        />
      </main>
      {openDay && forecasts[selected.id]?.daily.find((d) => d.date === openDay) && (
        <ModelBreakdown
          resort={selected}
          day={forecasts[selected.id].daily.find((d) => d.date === openDay)!}
          onClose={() => setOpenDay(null)}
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
