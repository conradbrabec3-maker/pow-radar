/**
 * Favourites (§5.4), kept in the app data folder as favourites.json. Resorts added from the
 * OpenSkiMap search are stored whole (name, region, points, elevations, time zone), so they work
 * offline and don't depend on the ski-area index.
 */
import { readDoc, writeDoc } from "../lib/store";
import type { Resort } from "../types/forecast";

export interface FavouritesDoc {
  version: 1;
  ids: string[];
  /** Resorts that aren't in the bundled seed list. */
  custom: Resort[];
}

const DOC = "favourites.json";
const LEGACY_KEY = "powradar.favourites.v1";
export const INITIAL_FAVS = ["revelstoke", "lake-louise", "kicking-horse", "whistler-blackcomb", "fernie"];

function isResort(r: unknown): r is Resort {
  const x = r as Resort;
  return (
    !!x &&
    typeof x.id === "string" &&
    typeof x.name === "string" &&
    typeof x.timezone === "string" &&
    Array.isArray(x.base?.coord) &&
    Array.isArray(x.summit?.coord) &&
    Number.isFinite(x.base?.elevationM) &&
    Number.isFinite(x.summit?.elevationM)
  );
}

export function normalizeFavourites(raw: unknown, legacyIds: string[] | null): FavouritesDoc {
  const r = (raw && typeof raw === "object" ? raw : null) as Partial<FavouritesDoc> | null;
  if (r && Array.isArray(r.ids)) {
    return {
      version: 1,
      ids: [...new Set(r.ids.filter((x): x is string => typeof x === "string"))],
      custom: Array.isArray(r.custom) ? r.custom.filter(isResort) : [],
    };
  }
  return { version: 1, ids: legacyIds ?? INITIAL_FAVS, custom: [] };
}

let initial: FavouritesDoc = { version: 1, ids: INITIAL_FAVS, custom: [] };

/** Load once before the first render (moves the old localStorage list over on first run). */
export async function initFavourites(): Promise<FavouritesDoc> {
  let legacy: string[] | null = null;
  try {
    const raw = localStorage.getItem(LEGACY_KEY);
    const ids = raw ? JSON.parse(raw) : null;
    if (Array.isArray(ids)) legacy = ids.filter((x): x is string => typeof x === "string");
  } catch {
    /* ignore */
  }
  initial = normalizeFavourites(await readDoc(DOC), legacy);
  return initial;
}

export function initialFavourites(): FavouritesDoc {
  return initial;
}

export function saveFavourites(doc: FavouritesDoc): void {
  void writeDoc(DOC, doc);
}
