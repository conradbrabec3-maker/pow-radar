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

- **Phase 5 done:**
  - Search across about 4,500 OpenSkiMap ski areas worldwide, with favourites saved in the app data folder.
  - Settings, including metric or imperial units, and an About screen listing every data source.
  - App icon, manual refresh, offline banner, loading skeletons and crash screen.
  - Installable macOS app.

- **7-day outlook:**
  - The resort panel's outlook chart has Snow, Temp, Wind and Depth tabs.
    - The bar shows the blend.
    - The thin line and the small numbers show the low–high range across the individual models: the "low guess" and "high guess".
  - The day list can show all 7 days. Click a day for every model's snow, high, low, wind and depth.
  - The map sliders reach 7 days: temperature and snow depth up to +7 d, and snowfall up to "next 7 days".

- **Forecast radar:**
  - After the last 2 h of radar and the ~70-min nowcast, the Radar timeline continues with the model forecast: hourly for 2 days, then every 3 h out to 7 days. Press Play from Now to watch storms move through.
  - These frames are not radar. They are the Open-Meteo blend's precipitation for each hour.
    - They use the same snow / mix / rain colours as the radar, with each pixel's type set from the temperature at its own elevation.
    - They also draw over the sea, so storms can be seen coming in.
    - The legend and slider say "Forecast … · model forecast" while one is shown.
  - They reuse the forecast-map grid, so they cost no extra API calls. The grid is coarse at low zoom (about 1° between points at the default view), so zoom in for more detail.

## Install the app

```bash
npm install
npm run tauri build
ditto "src-tauri/target/release/bundle/macos/Pow Radar.app" "/Applications/Pow Radar.app"
```

After that, Pow Radar shows up in Spotlight (⌘ Space, "Pow Radar"), Launchpad and Applications. For a shareable disk image, run `npm run tauri build -- --bundles dmg`. It needs Automation permission for Finder, because the DMG script lays out the window with AppleScript; without it, that step times out.

The app is not signed with an Apple developer certificate. A copy built on this Mac opens normally. A copy downloaded from elsewhere needs right-click → Open the first time.

## Run it in development

Needs Node 20+ and Rust (`rustup`).

```bash
npm install
npm run tauri dev     # opens the native window with hot reload
npm test              # TypeScript tests (Vitest)
cd src-tauri && cargo test   # Rust tests
```

`npm run dev` serves the UI alone at http://localhost:1420 in a browser.

## Where things live

- `src/data/resorts.json`: seed resorts; base points checked against the DEM (see its `_note`). Any other resort can be added from the search.
- `src/resorts/`: the OpenSkiMap ski-area index, search, time-zone lookup and saved favourites.
- `src/settings/settings.ts`: settings and their defaults. `src/lib/units.ts`: metric / imperial display.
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
  - **Low–high ranges** (7-day outlook):
    - Each model's own daily snow total, high, low, daytime wind and end-of-day snow depth, taken from its raw hourly values.
    - The range is the lowest to the highest model. It is only shown when at least 2 models cover at least 90 % of the day.
    - Past day 2, HRDPS drops out; past day 3.5, GEM Regional does. Days 4–7 therefore rest on GEM Global, ECMWF, GFS and ICON.
    - These are deterministic models, not an ensemble. The range shows how far they disagree, not a calibrated probability.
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
- To stay inside the free limits (600 calls/min, 5 000/hour, 10 000/day), the grid uses 4 variables and 5 models, about 2 calls per point. It leaves out GEM Global (weight 0.05) and HRDPS West. Resort forecasts still use all 7 models.
- **Call budget** (`src/lib/openMeteoBudget.ts`): every Open-Meteo request is counted in one ledger.
  - Cost per location is variables × models ÷ 10, so a grid block costs ~32 calls.
    - Open-Meteo's FAQ doesn't say locations and models count. Testing on 2026-12-20 showed they do: about 8 cold loads used up an hour's 5 000.
  - The grid may use 480 calls a minute, 4 000 an hour and 8 000 a day. The rest stays free for resort forecasts.
  - Up to 4 blocks load at once, so a whole view (10–16 blocks) loads in under a second.
  - After a 429, the app reads the server's reason:
    - Minute limit: it waits and retries.
    - Hourly or daily limit: these windows roll and the server doesn't say when they free up. The app tries again after 15 min (hourly) or 2 h (daily), and the legend says when.
- **Prefetch:** once the map is idle, or when you hover a forecast layer button, the blocks for the current view load in the background. This happens only if it fits the budget without waiting. Switching layers then takes ~0.1 s.
- **Radar:**
  - The last 48 radar tiles stay in memory, so going back to Radar is instant.
  - GeoMet tiles are requested at 512 px. Its WMS takes 7–18 s per image whatever the size, and it only speaks HTTP/1.1.
  - The frame list is shown from the disk cache at once. If GeoMet is slow (more than 8 s with nothing on screen), RainViewer fills in until it answers.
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

## Resort search (§5.4)

- **Where the list comes from:** the first search downloads OpenSkiMap's ski-area list (`tiles.openskimap.org/geojson/ski_areas.geojson`, about 21 MB, or 4.7 MB compressed). It refreshes every 30 days, or from Settings → Ski-area list.
- **What's kept:** the list is cut down to named, operating downhill areas that have lift or run elevations, about 4,500 entries. These are saved as `ski-areas.json` in the app data folder.
- **How a search result becomes a resort:**
  - The forecast uses the area's centre, at its lowest lift elevation for the base and its highest for the summit.
  - The time zone comes from Open-Meteo's `timezone=auto`.
  - The seed resorts keep their hand-checked points. A search result within 8 km of a seed resort opens the seed resort instead.
- **Favourites:** saved in `favourites.json` with each search-added resort's full details, so they work offline.

## Settings (§5.6)

- **Units:** metric (default) or imperial. Everything is calculated in metric and only the labels change. In the topo view, imperial draws contours in feet (every 200 ft) instead of relabelling the metric lines.
- **Default resort, and where the map starts:** the region, the default resort, or where you left it.
- **Default powder-alert threshold:** each resort can still override it in its own panel.
- **Refresh intervals:** radar every 5, 10 or 15 min; forecasts every 1, 2 or 3 h.
- **Data:** update the ski-area list, or clear the download cache.
- **About:** every data source, with its licence.

Settings are saved in `settings.json` in the app data folder. The refresh button in the header reloads the radar right away, and re-fetches any forecast older than 10 minutes.

## Where your data is stored

- `~/Library/Application Support/ca.conrad.powradar/store/`: `settings.json`, `favourites.json`, `alerts.json`, `verification-log.json`, `ski-areas.json`.
- `~/Library/Caches/ca.conrad.powradar/http/`: downloaded data. Settings → Clear cache empties it.

## Cache

JSON/XML data goes through the Rust command `fetch_text` (`src-tauri/src/fetch.rs`). It is cached on disk in `~/Library/Caches/ca.conrad.powradar/http/` with a TTL per source. If the network is down, the last copy is used and marked offline. Only the free data hosts from the brief can be fetched. Map tiles are cached by the webview itself.

## Notes

- MapLibre GL JS 6 needs its worker URL set explicitly under Vite (`src/map/maplibreSetup.ts`).
- Favourites from earlier versions, which were kept in `localStorage`, move to `favourites.json` on first launch.
- In the browser-only preview (`npm run dev`), BC snow data goes through a Vite dev proxy because that server sends no CORS headers. The desktop app always fetches through Rust.
