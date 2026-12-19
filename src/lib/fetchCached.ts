/**
 * The one fetch layer for JSON/XML data (§7). In the desktop app it goes through Rust (`fetch_text`,
 * disk cache, CORS-free). In a plain browser (vite dev, a future PWA) it falls back to `fetch` with a
 * small in-memory cache. Keep it swappable: the iPhone/PWA plan in §10 depends on this.
 */
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "./externalLinks";

export interface FetchResult {
  body: string;
  /** Unix ms when the body came from the network. */
  fetchedAt: number;
  fromCache: boolean;
  /** Network failed; this is an expired cached copy. */
  stale: boolean;
}

/** TTLs per source, from §7. */
export const TTL = {
  geometCapabilities: 5 * 60,
  rainviewerIndex: 5 * 60,
  openMeteo: 60 * 60,
} as const;

const memory = new Map<string, FetchResult>();

export async function fetchText(url: string, ttlSecs: number): Promise<FetchResult> {
  if (isTauri()) return invoke<FetchResult>("fetch_text", { url, ttlSecs });

  const hit = memory.get(url);
  if (hit && Date.now() - hit.fetchedAt < ttlSecs * 1000) return { ...hit, fromCache: true };
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const entry: FetchResult = { body: await res.text(), fetchedAt: Date.now(), fromCache: false, stale: false };
    memory.set(url, entry);
    return entry;
  } catch (err) {
    if (hit) return { ...hit, fromCache: true, stale: true };
    throw err;
  }
}
