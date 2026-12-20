/**
 * Remembers the main map's view so the forecast grid for it can be loaded before the user switches
 * layers: once shortly after start, and again when the pointer rests on a layer button.
 */
import { prefetchView } from "./gridStore";

type View = { bounds: { west: number; south: number; east: number; north: number }; zoom: number };
let view: View | null = null;
let minZoom = 5;

export function setPrefetchView(v: View, gridMinZoom: number): void {
  view = v;
  minZoom = gridMinZoom;
}

export function prefetchCurrentView(): void {
  if (view) prefetchView(view.bounds, view.zoom, minZoom);
}
