import { forwardRef, useMemo, useState } from "react";
import { Loader2, RefreshCw, Search, Settings as SettingsIcon } from "lucide-react";
import { LAYER_LABELS } from "../map/palettes";
import { useCatalog } from "../resorts/useCatalog";
import { placeLabel, searchIndex, fold, type SkiAreaEntry } from "../resorts/catalog";
import { distanceKm } from "../obs/asws";
import { prefetchCurrentView } from "../grid/viewPrefetch";
import type { MapLayerId, Resort } from "../types/forecast";

const LAYERS: MapLayerId[] = ["radar", "snowfall", "temperature", "snowDepth"];

interface Props {
  /** Resorts the app already knows (seed list, saved favourites, earlier searches). */
  resorts: Resort[];
  activeLayer: MapLayerId;
  onLayerChange: (layer: MapLayerId) => void;
  onPickResort: (id: string) => void;
  /** A ski area from the OpenSkiMap list that isn't a known resort yet. */
  onPickSkiArea: (area: SkiAreaEntry) => void;
  refreshing: boolean;
  onRefresh: () => void;
  onOpenSettings: () => void;
}

type Row = { kind: "resort"; resort: Resort } | { kind: "area"; area: SkiAreaEntry };

/** Known resorts and OpenSkiMap ski areas (§5.4). A ski area within 8 km of a known resort is that resort. */
export const Header = forwardRef<HTMLInputElement, Props>(function Header(
  { resorts, activeLayer, onLayerChange, onPickResort, onPickSkiArea, refreshing, onRefresh, onOpenSettings },
  searchRef,
) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const catalog = useCatalog(open);

  const rows = useMemo<Row[]>(() => {
    const q = fold(query.trim());
    const known = q
      ? resorts.filter((r) => q.split(/\s+/).every((w) => fold(`${r.name} ${r.region}`).includes(w)))
      : resorts;
    const out: Row[] = known.slice(0, 6).map((resort) => ({ kind: "resort", resort }));
    if (q.length >= 2 && catalog.index) {
      for (const area of searchIndex(catalog.index.areas, q, 10)) {
        const dupe = resorts.some(
          (r) => r.openSkiMapId === area.id || distanceKm(r.base.coord, area.center) < 8,
        );
        if (!dupe) out.push({ kind: "area", area });
        if (out.length >= 10) break;
      }
    }
    return out;
  }, [query, resorts, catalog.index]);

  const pick = (row: Row | undefined) => {
    if (!row) return;
    if (row.kind === "resort") onPickResort(row.resort.id);
    else onPickSkiArea(row.area);
    setQuery("");
    setOpen(false);
    (document.activeElement as HTMLElement | null)?.blur();
  };

  const q = query.trim();
  const catalogNote =
    q.length < 2
      ? null
      : catalog.status === "loading"
        ? "Downloading the OpenSkiMap ski-area list (once a month)…"
        : catalog.status === "error"
          ? "Couldn't load the ski-area list. Only saved resorts are searched."
          : null;

  return (
    <header className="header">
      <h1 className="header__title">Pow Radar</h1>

      <div className="search">
        <Search size={16} className="search__icon" aria-hidden />
        <input
          ref={searchRef}
          className="search__input"
          placeholder="Search ski areas worldwide"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((i) => Math.min(rows.length - 1, i + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((i) => Math.max(0, i - 1));
            } else if (e.key === "Enter") pick(rows[active]);
            else if (e.key === "Escape") (e.target as HTMLInputElement).blur();
          }}
          aria-label="Search ski areas"
        />
        {open && (
          <ul className="search__results" role="listbox">
            {rows.length === 0 && !catalogNote && (
              <li className="search__empty">{q ? "No ski area by that name" : "Type a ski area name"}</li>
            )}
            {rows.map((row, i) => {
              const key = row.kind === "resort" ? row.resort.id : row.area.id;
              const name = row.kind === "resort" ? row.resort.name : row.area.name;
              const where =
                row.kind === "resort"
                  ? `${row.resort.region} · ${row.resort.country === "CA" ? "Canada" : row.resort.country === "US" ? "United States" : row.resort.country}`
                  : placeLabel(row.area);
              return (
                <li key={key}>
                  <button
                    type="button"
                    className={i === active ? "is-active" : ""}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => pick(row)}
                  >
                    <span className="search__name">{name}</span>
                    <span className="search__region">{where}</span>
                  </button>
                </li>
              );
            })}
            {catalogNote && (
              <li className="search__empty">
                {catalog.status === "loading" && <Loader2 size={12} className="spin" />} {catalogNote}
              </li>
            )}
          </ul>
        )}
      </div>

      <nav className="layer-pills" aria-label="Map layer">
        {LAYERS.map((id) => (
          <button
            key={id}
            type="button"
            className={`pill ${activeLayer === id ? "pill--active" : ""}`}
            aria-pressed={activeLayer === id}
            // Start loading the forecast grid for this view while the pointer is on the button.
            onMouseEnter={id === "radar" ? undefined : prefetchCurrentView}
            onClick={() => onLayerChange(id)}
          >
            {LAYER_LABELS[id]}
          </button>
        ))}
      </nav>
      <div className="header__tools">
        <button
          type="button"
          className="icon-button"
          onClick={onRefresh}
          disabled={refreshing}
          title="Refresh radar and forecasts"
          aria-label="Refresh radar and forecasts"
        >
          <RefreshCw size={16} className={refreshing ? "spin" : ""} />
        </button>
        <button type="button" className="icon-button" onClick={onOpenSettings} title="Settings" aria-label="Settings">
          <SettingsIcon size={16} />
        </button>
      </div>
    </header>
  );
});
