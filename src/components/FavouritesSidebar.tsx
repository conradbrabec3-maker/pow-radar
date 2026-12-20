import { useMemo, useState } from "react";
import { ArrowDownWideNarrow, ArrowDownAZ, Heart } from "lucide-react";
import { snow } from "../lib/units";
import type { Resort, ResortForecast } from "../types/forecast";

interface Props {
  favourites: Resort[];
  forecasts: Record<string, ResortForecast>;
  selectedId: string;
  onSelect: (id: string) => void;
  onToggleFavourite: (id: string) => void;
  onAddResort: () => void;
  onOpenAccuracy: () => void;
}

type SortMode = "snow" | "name";

export function FavouritesSidebar({ favourites, forecasts, selectedId, onSelect, onToggleFavourite, onAddResort, onOpenAccuracy }: Props) {
  const [sort, setSort] = useState<SortMode>("snow");

  const rows = useMemo(() => {
    const list = [...favourites];
    if (sort === "snow") list.sort((a, b) => (forecasts[b.id]?.next24hCm ?? -1) - (forecasts[a.id]?.next24hCm ?? -1));
    else list.sort((a, b) => a.name.localeCompare(b.name));
    return list;
  }, [favourites, forecasts, sort]);


  return (
    <aside className="sidebar">
      <div className="sidebar__head">
        <h2 className="eyebrow">Favourites</h2>
        <button
          type="button"
          className="icon-button"
          onClick={() => setSort(sort === "snow" ? "name" : "snow")}
          title={sort === "snow" ? "Sorted by next-24 h snow. Click to sort by name." : "Sorted by name. Click to sort by snow."}
          aria-label="Change sort order"
        >
          {sort === "snow" ? <ArrowDownWideNarrow size={16} /> : <ArrowDownAZ size={16} />}
        </button>
      </div>

      <ul className="fav-list">
        {rows.map((r) => {
          const fc = forecasts[r.id];
          return (
            <li key={r.id}>
              <div className={`fav-row ${r.id === selectedId ? "fav-row--selected" : ""}`}>
                <button
                  type="button"
                  className="fav-row__heart"
                  onClick={() => onToggleFavourite(r.id)}
                  title={`Remove ${r.name} from favourites`}
                  aria-label={`Remove ${r.name} from favourites`}
                >
                  <Heart size={14} fill="currentColor" />
                </button>
                <button type="button" className="fav-row__main" onClick={() => onSelect(r.id)}>
                  <span className="fav-row__name">{r.name}</span>
                  <span className="fav-row__snow">{fc ? snow(fc.next24hCm) : <span className="fav-row__pending">…</span>}</span>
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      <button type="button" className="add-resort" onClick={onAddResort}>
        + Add a resort
      </button>

      <p className="sidebar__note">Next-24 h snow at each summit, from the 7-model blend.</p>
      <button type="button" className="sidebar__link" onClick={onOpenAccuracy}>
        Forecast accuracy →
      </button>
    </aside>
  );
}
