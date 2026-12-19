# Pow Radar

Personal, free snow-forecast desktop app (Tauri 2 + React + TypeScript + MapLibre). Full brief: [PROMPT.md](PROMPT.md).

## Status

- **Phase 1 done:** native window, dark layout, real terrain map (AWS Terrain Tiles + OpenFreeMap labels), resort pins, favourites, search across the seeded resorts.
- **Phase 2 done:** live radar from Environment Canada (MSC GeoMet), recoloured into the snow / mix / rain palette, 2 h of history plus a 72-min nowcast, with play and slider. RainViewer takes over outside North America or if GeoMet is down.

All forecast numbers are still **sample data** and are labelled "sample" in the app. The live forecast blend comes in Phase 3, and the Snowfall / Temperature / Snow depth map layers in Phase 4.

## Run it

Needs Node 20+ and Rust (`rustup`).

```bash
npm install
npm run tauri dev     # opens the native window with hot reload
npm test              # TypeScript tests (Vitest)
cd src-tauri && cargo test   # Rust tests
```

`npm run dev` serves the UI alone at http://localhost:1420 in a browser.

## Where things live

- `src/data/resorts.json`: seed resorts. Coordinates and elevations are approximate and get verified in Phase 3/4.
- `src/map/mapStyle.ts`: dark winter base style. Endpoints were checked on 2026-12-19; notes are in the file.
- `src/map/palettes.ts`: all colour palettes and legends (§8).
- `src/types/forecast.ts`: the shared data model.
- `src/data/sampleForecast.ts`: Phase 1 placeholder data (always `isSample: true`).

## How the radar works

- `src/radar/geomet.ts` reads the frame times from GeoMet's GetCapabilities and picks one frame every 12 min.
- GeoMet's snow-rate layer gives intensity, and its surface-precip-type layer gives snow / mix / rain. `src/radar/protocol.ts` fetches both for each map tile, and `src/radar/recolour.ts` combines them into the §8.4 palette.
- `src/map/radarLayers.ts` loads frames lazily: only the current frame and the next one are fetched.
- The radar refreshes every 5 min while the window is visible.

## Cache

JSON/XML data goes through the Rust command `fetch_text` (`src-tauri/src/fetch.rs`). It is cached on disk in `~/Library/Caches/ca.conrad.powradar/http/` with a TTL per source. If the network is down, the last copy is used and marked offline. Only the free data hosts from the brief can be fetched. Map tiles are cached by the webview itself.

## Notes

- MapLibre GL JS 6 needs its worker URL set explicitly under Vite (`src/map/maplibreSetup.ts`).
- Favourites are kept in `localStorage` for now; Phase 3 moves them to the app data folder.
