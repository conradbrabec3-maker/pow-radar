/**
 * Small persistent JSON documents. In the desktop app they live in the app data folder (Rust
 * `store_read` / `store_write`); in a plain browser, in localStorage.
 */
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "./externalLinks";

export async function readDoc<T>(name: string): Promise<T | null> {
  try {
    const raw = isTauri() ? await invoke<string | null>("store_read", { name }) : localStorage.getItem(`powradar.store.${name}`);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch (e) {
    console.error(`Reading ${name} failed`, e);
    return null;
  }
}

export async function writeDoc(name: string, value: unknown): Promise<void> {
  const contents = JSON.stringify(value);
  try {
    if (isTauri()) await invoke("store_write", { name, contents });
    else localStorage.setItem(`powradar.store.${name}`, contents);
  } catch (e) {
    console.error(`Writing ${name} failed`, e);
  }
}
