/**
 * MapLibre GL JS 6 loads its web worker from a separate file resolved relative to its own module URL.
 * Vite's dependency pre-bundling moves the main module, which breaks that lookup ("Worker failed to load"),
 * so we hand MapLibre the worker's real URL. `?url` makes Vite serve it in dev and emit it in the build.
 */
import { setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";

setWorkerUrl(workerUrl);
