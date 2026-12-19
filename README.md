# Pow Radar

Personal, free snow-forecast desktop app (Tauri 2 + React + TypeScript + MapLibre). Full brief: [PROMPT.md](PROMPT.md).

## Status

- **Phase 1 done:** native window, dark layout, real terrain map (AWS Terrain Tiles + OpenFreeMap labels), resort pins, favourites, search across the seeded resorts.
- **Phase 2 done:** live radar from Environment Canada (MSC GeoMet), recoloured into the snow / mix / rain palette, 2 h of history plus a 72-min nowcast, with play and slider. RainViewer takes over outside North America or if GeoMet is down.
- **Phase 3 done:** live forecasts from a weighted blend of 7 weather models at each resort's summit and base (§6), in the resort panel, daily chart, next-3-days card and favourites sidebar. Click a day to see every model's total. Works offline from the cache.

- **Phase 4 done:**
  - Snowfall / Temperature / Snow depth map layers from the blend, downscaled to the terrain.
  - Topo view with 50 m contours, real OpenSkiMap runs and lifts, and slope angle and aspect on click.
  - Avalanche Canada danger ratings and observed snow depth from BC snow stations.
  - Powder alerts with desktop notifications, and a forecast verification log.

Settings, About screen, app icon and the installer come in Phase 5.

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

- `src/data/resorts.json`: seed resorts; base points checked against the DEM (see its `_note`).
- `src/data/asws-stations.json`: BC snow-station locations (DataBC, 162 active stations).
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

## How the forecast map layers work (§5.2)

- The blend runs on a lat/lon lattice of about 2.5 points per map tile:
  - 1.1° at the default zoom (z7), down to 0.07° (~6 km) at z11+.
  - Points are grouped in 4×4 blocks: one Open-Meteo request per block, cached 3 h.
  - Requests go one at a time. After an HTTP 429 the app waits a minute and retries.
- To stay inside the free limits (600 calls/min, 10 000/day), the grid uses 4 variables and 5 models, about 2 calls per point. It leaves out GEM Global (weight 0.05) and HRDPS West. Resort forecasts still use all 7 models.
- `src/grid/protocol.ts` draws each tile from the DEM tile under it. For every pixel, `src/grid/downscale.ts` moves the four surrounding lattice points to that pixel's elevation:
  - **Temperature:** adjusted by −6.5 °C/km.
  - **Snowfall:** snow fraction and snow-to-liquid ratio are recomputed with the adjusted temperature, so peaks get snow while valleys get rain.
  - The four values are then blended bilinearly and coloured with the §8.4 bands.
- **Limits:**
  - The precipitation pattern is smoothed at low zoom.
  - The lapse rate ignores valley inversions, so cold valleys can show too warm.
  - Snow depth is the models' value without elevation adjustment. The station dots show observed depth.

## Topo view (§5.3)

- **Base map:** light hypsometric tint and hillshade from the Terrarium DEM, with contours from `maplibre-contour`: every 50 m, labelled every 250 m, coarser when zoomed out.
- **Runs and lifts:** OpenSkiMap's vector tiles (`tiles.openskimap.org`), coloured by difficulty. This differs from the brief, which said to download and filter the world GeoJSON. Those files are hundreds of MB, while the tiles carry the same data and the webview caches them.
- **Click a run:** its full line is read from z14 tiles and sampled every 10 m on the z14 DEM (`src/topo/runStats.ts`).
  - Length and vertical.
  - Average slope (descent over length).
  - Steepest 30 m pitch.
  - Aspect: the mean downhill direction of the terrain.
- **Fresh snow:** the next-24 h blend at the terrain's elevation, in purple.

## Avalanche, observations, alerts (§3.8, §3.9, §5.5, §6.7)

- **Avalanche danger:** from `avcan-services-api.prod.avalanche.ca/forecasts/en/products/point`, cached 1 h. Shows today's alpine / treeline / below-treeline rating, with a link to the full forecast. The card is hidden where there is no forecast, such as the US.
- **Observed snow depth:** from BC's hourly `SD.csv`, cached 1 h. Shows the nearest reporting station within 60 km and its 24 h change. The same data draws the station dots on the Snow depth layer.
- **Powder alerts:** for favourites. The threshold is set per resort in the panel (default 15 cm). Each storm gets one desktop notification; a resort re-arms once its next-24 h total falls below half the threshold.
- **Verification log:** once a day per favourite, the blend's and each model's next-24 h summit snowfall are saved to `~/Library/Application Support/ca.conrad.powradar/store/verification-log.json`. After the 24 h, the snow-depth rise at the nearest station is added. "Forecast accuracy" in the sidebar shows mean error and bias over 30 days.
  - Weights are not nudged automatically yet: that needs weeks of data.

## Cache

JSON/XML data goes through the Rust command `fetch_text` (`src-tauri/src/fetch.rs`). It is cached on disk in `~/Library/Caches/ca.conrad.powradar/http/` with a TTL per source. If the network is down, the last copy is used and marked offline. Only the free data hosts from the brief can be fetched. Map tiles are cached by the webview itself.

## Notes

- MapLibre GL JS 6 needs its worker URL set explicitly under Vite (`src/map/maplibreSetup.ts`).
- Favourites are still kept in `localStorage`. The app-data store (`src-tauri/src/store.rs`, used by alerts and the verification log) is ready, and Phase 5 settings will move them there.
- In the browser-only preview (`npm run dev`), BC snow data goes through a Vite dev proxy because that server sends no CORS headers. The desktop app always fetches through Rust.
