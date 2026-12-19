import { forwardRef, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { LAYER_LABELS } from "../map/palettes";
import type { MapLayerId, Resort } from "../types/forecast";

const LAYERS: MapLayerId[] = ["radar", "snowfall", "temperature", "snowDepth"];

interface Props {
  resorts: Resort[];
  activeLayer: MapLayerId;
  onLayerChange: (layer: MapLayerId) => void;
  onPickResort: (id: string) => void;
}

/**
 * Phase 1: search filters the seeded resorts only. Phase 4 adds the cached OpenSkiMap ski-area
 * list and Open-Meteo geocoding (§5.1, §5.4).
 */
export const Header = forwardRef<HTMLInputElement, Props>(function Header(
  { resorts, activeLayer, onLayerChange, onPickResort },
  searchRef,
) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return resorts;
    return resorts.filter((r) => `${r.name} ${r.region}`.toLowerCase().includes(q));
  }, [query, resorts]);

  const pick = (id: string) => {
    onPickResort(id);
    setQuery("");
    setOpen(false);
  };

  return (
    <header className="header">
      <h1 className="header__title">Pow Radar</h1>

      <div className="search">
        <Search size={16} className="search__icon" aria-hidden />
        <input
          ref={searchRef}
          className="search__input"
          placeholder="Search resorts or places"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && matches[0]) pick(matches[0].id);
            if (e.key === "Escape") (e.target as HTMLInputElement).blur();
          }}
          aria-label="Search resorts or places"
        />
        {open && (
          <ul className="search__results" role="listbox">
            {matches.length === 0 && <li className="search__empty">No matching resort yet</li>}
            {matches.map((r) => (
              <li key={r.id}>
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(r.id)}>
                  <span className="search__name">{r.name}</span>
                  <span className="search__region">
                    {r.region} · {r.country === "CA" ? "Canada" : r.country}
                  </span>
                </button>
              </li>
            ))}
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
            onClick={() => onLayerChange(id)}
          >
            {LAYER_LABELS[id]}
          </button>
        ))}
      </nav>
    </header>
  );
});
