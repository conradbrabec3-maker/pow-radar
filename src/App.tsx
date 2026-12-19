import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import resortSeed from "./data/resorts.json";
import { sampleForecast } from "./data/sampleForecast";
import { Header } from "./components/Header";
import { FavouritesSidebar } from "./components/FavouritesSidebar";
import { MapView } from "./components/MapView";
import { TimeSlider } from "./components/TimeSlider";
import { ResortPanel } from "./components/ResortPanel";
import { installExternalLinkHandler } from "./lib/externalLinks";
import type { MapLayerId, Resort, ResortForecast } from "./types/forecast";

const RESORTS = resortSeed.resorts as Resort[];
const DEFAULT_ID = resortSeed.defaultResortId;

// Phase 1 keeps favourites in localStorage; Phase 3 moves them to the app data folder (§2, §5.4).
const FAV_KEY = "powradar.favourites.v1";
const INITIAL_FAVS = ["revelstoke", "lake-louise", "kicking-horse", "whistler-blackcomb", "fernie"];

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

  useEffect(() => installExternalLinkHandler(), []);
  useEffect(() => localStorage.setItem(FAV_KEY, JSON.stringify(favouriteIds)), [favouriteIds]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3200);
    return () => clearTimeout(t);
  }, [notice]);

  // Phase 1: sample forecasts for every resort (flagged isSample). Phase 3 swaps in the live blend.
  const forecasts = useMemo<Record<string, ResortForecast>>(
    () => Object.fromEntries(RESORTS.map((r) => [r.id, sampleForecast(r.id)])),
    [],
  );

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
          />
          <TimeSlider />
        </div>
        <ResortPanel
          resort={selected}
          forecast={forecasts[selected.id]}
          isFavourite={favouriteIds.includes(selected.id)}
          onToggleFavourite={() => toggleFavourite(selected.id)}
          onOpenTopo={() => setNotice("The topo map view arrives in Phase 4.")}
        />
      </main>
      {notice && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}
    </div>
  );
}
