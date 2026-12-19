# Pow Radar

Personal, free snow-forecast desktop app (Tauri 2 + React + TypeScript + MapLibre). Full brief: [PROMPT.md](PROMPT.md).

## Status

**Phase 1 done:** native window, dark layout, real terrain map (AWS Terrain Tiles + OpenFreeMap labels), resort pins, favourites, search across the seeded resorts.
All forecast numbers are **sample data** and are labelled "sample" in the app. Live radar comes in Phase 2, the live forecast blend in Phase 3, and the Snowfall / Temperature / Snow depth map layers in Phase 4.

## Run it

Needs Node 20+ and Rust (`rustup`).

```bash
npm install
npm run tauri dev     # opens the native window with hot reload
```

`npm run dev` serves the UI alone at http://localhost:1420 in a browser.

## Where things live

- `src/data/resorts.json`: seed resorts. Coordinates and elevations are approximate and get verified in Phase 3/4.
- `src/map/mapStyle.ts`: dark winter base style. Endpoints were checked on 2026-12-19; notes are in the file.
- `src/map/palettes.ts`: all colour palettes and legends (§8).
- `src/types/forecast.ts`: the shared data model.
- `src/data/sampleForecast.ts`: Phase 1 placeholder data (always `isSample: true`).

## Notes

- MapLibre GL JS 6 needs its worker URL set explicitly under Vite (`src/map/maplibreSetup.ts`).
- Favourites are kept in `localStorage` for now; Phase 3 moves them to the app data folder.
