# Pow Radar

Personal, free snow-forecast desktop app (Tauri 2 + React + TypeScript + MapLibre). Full brief: [PROMPT.md](PROMPT.md).

## Status

- **Phase 1 done:** native window, dark layout, real terrain map (AWS Terrain Tiles + OpenFreeMap labels), resort pins, favourites, search across the seeded resorts.
- **Phase 2 done:** live radar from Environment Canada (MSC GeoMet), recoloured into the snow / mix / rain palette, 2 h of history plus a 72-min nowcast, with play and slider. RainViewer takes over outside North America or if GeoMet is down.
- **Phase 3 done:** live forecasts from a weighted blend of 7 weather models at each resort's summit and base (§6), in the resort panel, daily chart, next-3-days card and favourites sidebar. Click a day to see every model's total. Works offline from the cache.

The Snowfall / Temperature / Snow depth map layers, topo view, avalanche danger and alerts come in Phase 4.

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
- `src/blend/`: the forecast blend (see below).

## How the radar works

- `src/radar/geomet.ts` reads the frame times from GeoMet's GetCapabilities and picks one frame every 12 min.
- GeoMet's snow-rate layer gives intensity, and its surface-precip-type layer gives snow / mix / rain. `src/radar/protocol.ts` fetches both for each map tile, and `src/radar/recolour.ts` combines them into the §8.4 palette.
- `src/map/radarLayers.ts` loads frames lazily: only the current frame and the next one are fetched.
- The radar refreshes every 5 min while the window is visible.

## How the forecast blend works (§6)

- `src/blend/openMeteo.ts` requests every model for both points in one Open-Meteo call per resort, cached for 60 min.
- `src/blend/blend.ts` handles each hour:
  - It averages each variable with lead-time weights, renormalized over the models that have data.
  - It decides snow vs rain from the blended temperature and freezing level.
  - It converts water to snow with the temperature-based snow-to-liquid ratio, including the optional wind tweak.
- `src/blend/daily.ts` builds the days in each resort's own time zone: days 06–18, nights 18–06, condition text, model range and confidence.
- **To change the weights,** edit `src/blend/weights.json`. **To change resorts,** edit `src/data/resorts.json`.
- **Model IDs** were checked against the live API on 2026-12-19; `src/blend/models.ts` notes the details:
  - It uses `ecmwf_ifs` (9 km) instead of the brief's `ecmwf_ifs025`.
  - It adds `gem_hrdps_west` (1 km), sharing HRDPS's 0.40 weight.
  - Only GFS and ICON provide a freezing level.
- **Base depth** is the models' snow on the ground at the base, and it runs low. Treat it as a rough guide until resort reports are added.
- **Time zones:** this Mac's time zone database has Alberta and BC on permanent daylight time (Edmonton UTC−6, Vancouver UTC−7). Nothing is hard-coded: offsets come from the system and from Open-Meteo.

## Cache

JSON/XML data goes through the Rust command `fetch_text` (`src-tauri/src/fetch.rs`). It is cached on disk in `~/Library/Caches/ca.conrad.powradar/http/` with a TTL per source. If the network is down, the last copy is used and marked offline. Only the free data hosts from the brief can be fetched. Map tiles are cached by the webview itself.

## Notes

- MapLibre GL JS 6 needs its worker URL set explicitly under Vite (`src/map/maplibreSetup.ts`).
- Favourites are kept in `localStorage` for now; Phase 3 moves them to the app data folder.
