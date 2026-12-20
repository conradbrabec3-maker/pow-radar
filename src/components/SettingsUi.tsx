import { useEffect, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowLeft, X } from "lucide-react";
import pkg from "../../package.json";
import { isTauri } from "../lib/externalLinks";
import { snow } from "../lib/units";
import { THRESHOLD_OPTIONS } from "../alerts/powder";
import { useCatalog } from "../resorts/useCatalog";
import {
  FORECAST_REFRESH_OPTIONS,
  RADAR_REFRESH_OPTIONS,
  updateSettings,
  useSettings,
  type MapStart,
} from "../settings/settings";
import type { Resort } from "../types/forecast";

function Modal({ title, eyebrow, onClose, onBack, children }: { title: string; eyebrow: string; onClose: () => void; onBack?: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal card settings" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="modal__head">
          <div>
            <div className="resort-card__region">{eyebrow}</div>
            <h2 className="modal__title">{title}</h2>
          </div>
          <div className="settings__head-tools">
            {onBack && (
              <button type="button" className="icon-button" onClick={onBack} aria-label="Back to settings">
                <ArrowLeft size={18} />
              </button>
            )}
            <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
              <X size={18} />
            </button>
          </div>
        </div>
        <div className="settings__body">{children}</div>
      </div>
    </div>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="settings__row">
      <div>
        <div className="settings__label">{label}</div>
        {hint && <div className="settings__hint">{hint}</div>}
      </div>
      <div className="settings__control">{children}</div>
    </div>
  );
}

function Segmented<T extends string>({ value, options, onChange }: { value: T; options: Array<[T, string]>; onChange: (v: T) => void }) {
  return (
    <div className="segmented" role="radiogroup">
      {options.map(([v, label]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} className={value === v ? "is-on" : ""} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  );
}

const mb = (b: number) => (b < 1e6 ? `${Math.max(1, Math.round(b / 1e3))} KB` : `${(b / 1e6).toFixed(1)} MB`);

function CacheRow() {
  const [info, setInfo] = useState<{ files: number; bytes: number } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const tauri = isTauri();
  useEffect(() => {
    if (tauri) void invoke<{ files: number; bytes: number }>("cache_info").then(setInfo).catch(() => setInfo(null));
  }, [tauri]);
  return (
    <Row
      label="Clear cache"
      hint={
        msg ??
        (tauri
          ? info
            ? `${mb(info.bytes)} of downloaded data in ${info.files} files. Map tiles are cached separately by the window.`
            : "Downloaded forecasts, radar times and station data."
          : "Only in the desktop app.")
      }
    >
      <button
        type="button"
        className="secondary-button"
        disabled={!tauri || !info || info.files === 0}
        onClick={async () => {
          const removed = await invoke<{ files: number; bytes: number }>("cache_clear");
          setInfo({ files: 0, bytes: 0 });
          setMsg(`Cleared ${mb(removed.bytes)}. Everything downloads again as you use the app.`);
        }}
      >
        Clear
      </button>
    </Row>
  );
}

function SkiAreaRow() {
  const catalog = useCatalog(true);
  const when = catalog.index ? new Date(catalog.index.fetchedAt).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" }) : null;
  return (
    <Row
      label="Ski-area list"
      hint={
        catalog.status === "loading"
          ? "Downloading from OpenSkiMap…"
          : catalog.index
            ? `${catalog.index.areas.length.toLocaleString("en-CA")} ski areas from OpenSkiMap, updated ${when}. Refreshes every 30 days.`
            : catalog.status === "error"
              ? "Couldn't download the list. Check the connection."
              : "Not downloaded yet."
      }
    >
      <button type="button" className="secondary-button" disabled={catalog.status === "loading"} onClick={() => void catalog.refresh()}>
        Update
      </button>
    </Row>
  );
}

export function SettingsView({ resorts, favouriteIds, onClose }: { resorts: Resort[]; favouriteIds: string[]; onClose: () => void }) {
  const s = useSettings();
  const [about, setAbout] = useState(false);
  if (about) return <AboutView onClose={onClose} onBack={() => setAbout(false)} />;
  const sorted = [...resorts].sort(
    (a, b) => Number(favouriteIds.includes(b.id)) - Number(favouriteIds.includes(a.id)) || a.name.localeCompare(b.name),
  );
  return (
    <Modal title="Settings" eyebrow="Pow Radar" onClose={onClose}>
      <h3 className="settings__section">Display</h3>
      <Row label="Units" hint={s.units === "metric" ? "cm, °C, m, km/h" : "in, °F, ft, mph"}>
        <Segmented value={s.units} options={[["metric", "Metric"], ["imperial", "Imperial"]]} onChange={(units) => updateSettings({ units })} />
      </Row>
      <Row label="Default resort" hint="Selected when the app opens.">
        <select value={s.defaultResortId} onChange={(e) => updateSettings({ defaultResortId: e.target.value })}>
          {sorted.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Map at start">
        <select value={s.mapStart} onChange={(e) => updateSettings({ mapStart: e.target.value as MapStart })}>
          <option value="region">Western Canada</option>
          <option value="defaultResort">Default resort</option>
          <option value="lastView">Where I left it</option>
        </select>
      </Row>

      <h3 className="settings__section">Alerts</h3>
      <Row label="Powder alert" hint="Next-24 h summit snow for favourites. Each resort can override this in its panel.">
        <select value={s.defaultThresholdCm} onChange={(e) => updateSettings({ defaultThresholdCm: Number(e.target.value) })}>
          {THRESHOLD_OPTIONS.map((v) => (
            <option key={v} value={v}>
              {v === 0 ? "off" : snow(v)}
            </option>
          ))}
        </select>
      </Row>

      <h3 className="settings__section">Data</h3>
      <Row label="Radar refresh" hint="While the window is visible.">
        <select value={s.radarRefreshMin} onChange={(e) => updateSettings({ radarRefreshMin: Number(e.target.value) })}>
          {RADAR_REFRESH_OPTIONS.map((m) => (
            <option key={m} value={m}>
              every {m} min
            </option>
          ))}
        </select>
      </Row>
      <Row label="Forecast refresh" hint="Models update every 1–6 h.">
        <select value={s.forecastRefreshMin} onChange={(e) => updateSettings({ forecastRefreshMin: Number(e.target.value) })}>
          {FORECAST_REFRESH_OPTIONS.map((m) => (
            <option key={m} value={m}>
              every {m / 60} h
            </option>
          ))}
        </select>
      </Row>
      <SkiAreaRow />
      <CacheRow />

      <button type="button" className="settings__about" onClick={() => setAbout(true)}>
        About Pow Radar and data sources →
      </button>
    </Modal>
  );
}

/** §3.11: every source, what it's used for, and its licence. */
const SOURCES: Array<{ name: string; url: string; use: string; licence: string }> = [
  { name: "Open-Meteo", url: "https://open-meteo.com/", use: "Weather model forecasts (HRDPS, GEM, ECMWF IFS, GFS, ICON and more) for the blend and map layers", licence: "CC BY 4.0" },
  { name: "Environment and Climate Change Canada · MSC GeoMet", url: "https://eccc-msc.github.io/open-data/msc-geomet/readme_en/", use: "Canadian radar and nowcast", licence: "ECCC Data Servers End-use Licence" },
  { name: "RainViewer", url: "https://www.rainviewer.com/api.html", use: "Radar outside North America, or if GeoMet is down", licence: "Free API, attribution" },
  { name: "AWS Terrain Tiles (Mapzen / Tilezen joerd)", url: "https://registry.opendata.aws/terrain-tiles/", use: "Elevation for hillshade, contours, downscaling and slope angles", licence: "Includes SRTM, GMTED, NED, ETOPO1, Canadian CDEM and other sources" },
  { name: "OpenStreetMap contributors", url: "https://www.openstreetmap.org/copyright", use: "Roads, towns, water, ski runs and lifts", licence: "ODbL" },
  { name: "OpenFreeMap", url: "https://openfreemap.org/", use: "Base-map vector tiles", licence: "Free, attribution to OpenFreeMap and OpenMapTiles" },
  { name: "OpenSkiMap", url: "https://openskimap.org/", use: "Ski areas, runs and lifts", licence: "ODbL (OpenStreetMap data)" },
  { name: "BC Government · Automated Snow Weather Stations", url: "https://www2.gov.bc.ca/gov/content/environment/air-land-water/water/water-science-data/water-data-tools/snow-survey-data/automated-snow-weather-station-data", use: "Observed snow depth", licence: "Open Government Licence – British Columbia" },
  { name: "Avalanche Canada", url: "https://avalanche.ca/", use: "Avalanche danger ratings (with Parks Canada forecasts where they apply)", licence: "Public forecast API; always read the full bulletin" },
];

export function AboutView({ onClose, onBack }: { onClose: () => void; onBack?: () => void }) {
  return (
    <Modal title="About Pow Radar" eyebrow={`Version ${pkg.version}`} onClose={onClose} onBack={onBack}>
      <p className="about__lead">
        A personal snow-forecast app. It blends seven free weather models, adjusts them to mountain elevations and
        shows them beside live radar, observed snow and avalanche danger. No accounts, keys or paid services.
      </p>
      <p className="about__warn">
        Forecasts are model output and can be wrong, especially in the mountains. For travel in avalanche terrain,
        read the full avalanche forecast and get proper training.
      </p>
      <h3 className="settings__section">Data sources</h3>
      <ul className="about__sources">
        {SOURCES.map((s) => (
          <li key={s.name}>
            <a href={s.url} target="_blank" rel="noreferrer">
              {s.name}
            </a>
            <span>{s.use}</span>
            <span className="muted">{s.licence}</span>
          </li>
        ))}
      </ul>
      <p className="settings__hint">
        Requests identify as “PowRadar/0.1 (personal use)” and are cached on this computer to keep load on these free
        services low. Data is stored in ~/Library/Application Support/ca.conrad.powradar and
        ~/Library/Caches/ca.conrad.powradar.
      </p>
    </Modal>
  );
}
