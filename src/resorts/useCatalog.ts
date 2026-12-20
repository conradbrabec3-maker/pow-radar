import { useCallback, useEffect, useState } from "react";
import { fetchText } from "../lib/fetchCached";
import { readDoc, writeDoc } from "../lib/store";
import { buildIndex, INDEX_MAX_AGE_MS, SKI_AREAS_URL, type SkiAreaIndex } from "./catalog";

const DOC = "ski-areas.json";

export interface CatalogState {
  status: "idle" | "loading" | "ready" | "error";
  index: SkiAreaIndex | null;
  error?: string;
}

let shared: CatalogState = { status: "idle", index: null };
let loading: Promise<void> | null = null;
const listeners = new Set<(s: CatalogState) => void>();
const set = (s: CatalogState) => {
  shared = s;
  listeners.forEach((l) => l(s));
};

async function download(): Promise<SkiAreaIndex> {
  // ~21 MB once a month. The Rust cache keeps a copy for offline rebuilds (30 days).
  const res = await fetchText(SKI_AREAS_URL, INDEX_MAX_AGE_MS / 1000);
  const index = buildIndex(JSON.parse(res.body), res.fetchedAt);
  if (index.areas.length < 100) throw new Error(`Only ${index.areas.length} ski areas found`);
  await writeDoc(DOC, index);
  return index;
}

/** Load the stored index; download it if missing, older than 30 days, or `force`d. */
function load(force = false): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    let index = shared.index ?? (await readDoc<SkiAreaIndex>(DOC));
    if (index?.version !== 1) index = null;
    const old = !index || Date.now() - index.fetchedAt > INDEX_MAX_AGE_MS;
    if (index) set({ status: "ready", index });
    if (old || force) {
      if (!index) set({ status: "loading", index: null });
      try {
        set({ status: "ready", index: await download() });
      } catch (e) {
        console.error("Ski-area list download failed", e);
        set(index ? { status: "ready", index } : { status: "error", index: null, error: String(e) });
      }
    }
  })().finally(() => {
    loading = null;
  });
  return loading;
}

/** The OpenSkiMap ski-area index, loaded on first use (search focus). */
export function useCatalog(active: boolean) {
  const [state, setState] = useState(shared);
  useEffect(() => {
    listeners.add(setState);
    return () => void listeners.delete(setState);
  }, []);
  useEffect(() => {
    if (active && shared.status === "idle") void load();
  }, [active]);
  const refresh = useCallback(() => load(true), []);
  return { ...state, refresh };
}
