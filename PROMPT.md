# Pow Radar — Desktop App Build Brief for Claude Code

> **How to use this file:** This is the full spec for the app. Read all of it before writing code. Reference images are in `reference/`. Build the **desktop app only** for now; the iPhone screens in `reference/iphone-later/` are for a later phase. Keep the code ready to be reused on iPhone, but don't build the iPhone version yet.

---

## 0. TL;DR

Build **Pow Radar**, a personal, **100% free**, OpenSnow-style snow forecasting **desktop app** that runs natively on my computer. It shows:

1. A **storm map** with real **terrain**, **live radar** (snow / mix / rain), and switchable **forecast layers**: expected snowfall, temperature and snow depth, with a time slider and play button.
2. **Favourite resorts** (heart or unheart, add or remove), with Lake Louise as the main and default one.
3. A **resort panel**: next-24 h and next-5-day snowfall, base depth, summit temperature, a 7-day daily snowfall chart and a **next-3-days forecast card**.
4. A **topo map** of a resort with real contour lines and real ski runs and lifts.
5. All forecast numbers come from a **weighted blend of several weather models**, computed at the resort's **summit and base elevations**, with my own snow-to-liquid conversion (spec in §6).

Personal use only. **No paid services, no credit card, no API keys if avoidable.**

---

## 1. About me and the goal

- I'm Conrad, an engineering student in Calgary. I ski mostly at **Lake Louise** (also Sunshine, Revelstoke, Kicking Horse, Fernie, Whistler).
- I want something as accurate as OpenSnow for my own use, built only on free data.
- Use metric units everywhere: cm, °C, km/h, m. Time zone: America/Edmonton by default, or each resort's local time.
- Explain any setup I need to do (installs, etc.) in plain steps. Check what OS I'm on before giving OS-specific instructions.

---

## 2. Tech stack (decided; ask before changing)

| Concern | Choice | Why |
|---|---|---|
| Desktop shell | **Tauri 2** (Rust backend + system webview) | Real native app, small install. Tauri 2 can also target iOS later, so the same UI is reused. |
| UI | **React + TypeScript + Vite** | |
| Styling | Tailwind CSS **or** CSS modules, with the design tokens from §8 as CSS variables | Must match the reference images |
| Map | **MapLibre GL JS** (free, open source) | Raster-DEM terrain, hillshade, WMS/XYZ raster overlays, vector layers, optional 3D terrain |
| Contours | `maplibre-contour` (generates contour lines from the DEM tiles in the browser) | Real contour lines without a paid tileset |
| Charts | Plain SVG/React components (bars are simple), or a light library such as visx/recharts | |
| Network | **All external HTTP goes through Rust**, using the Tauri HTTP plugin or a custom Rust command with `reqwest` | Gets around CORS (some sources don't send CORS headers), allows caching and keeps the UI simple. Map tiles that MapLibre loads directly as images are fine to load from the webview. |
| Local storage | SQLite (`tauri-plugin-sql` or `rusqlite`) or JSON files in the app data folder | Favourites, settings, cached forecasts, forecast-verification log |
| Tests | Vitest for TS logic (especially the blend math); `cargo test` for Rust | |

If Tauri setup fails on my machine (e.g. Rust toolchain problems), tell me and propose **Electron** as the fallback; don't switch silently.

---

## 3. Data sources (ALL free; verify each against its current docs before coding)

> APIs change. Before writing a client for any source below, **fetch its docs and check the endpoint, parameter names and limits**. Model IDs especially. If something has changed, adapt and leave a comment saying what changed.

### 3.1 Weather model forecasts — **Open-Meteo** (core of the blend)
- Endpoint: `https://api.open-meteo.com/v1/forecast` (free for non-commercial use, no key). Docs: https://open-meteo.com/en/docs
- One request can return several models via the `models=` parameter (comma-separated). Response variables come back suffixed per model.
- Models to request (**verify exact IDs**; these are my best understanding):
  - `gem_hrdps_continental`: Canadian HRDPS, 2.5 km, ~48 h. **Most important for Lake Louise.**
  - `gem_regional`: Canadian RDPS, 10 km, ~3.5 days
  - `gem_global`: Canadian GDPS, ~15 km, 10 days
  - `ecmwf_ifs025` (or the current best ECMWF IFS ID)
  - `gfs_seamless` (GFS/HRRR blend)
  - `icon_seamless` (DWD ICON)
  - Optional/experimental: HRDPS West 1 km, if Open-Meteo exposes it. Check `https://open-meteo.com/en/docs/gem-api`.
- Hourly variables (verify names): `temperature_2m`, `precipitation`, `rain`, `snowfall`, `freezing_level_height` (or the model's snowfall-height variable), `wind_speed_10m`, `wind_gusts_10m`, `wind_direction_10m`, `cloud_cover`, `snow_depth`, `weather_code`, `relative_humidity_2m`.
- Use the `elevation=` parameter to request each resort point **at its summit elevation and again at its base elevation**. Open-Meteo downscales temperature to the elevation you give.
- Use `timezone=America/Edmonton` (or `auto`), `forecast_days=10`, `wind_speed_unit=kmh`.
- **Rate limits:** stay far below the free limits. Cache responses for 60 minutes, and batch locations where the API allows multiple coordinates per call.

### 3.2 Radar — Canada: **Environment Canada MSC GeoMet** (primary radar)
- WMS: `https://geo.weather.gc.ca/geomet` (open government data, no key)
- Layers (verify with GetCapabilities):
  - `RADAR_1KM_RSNO`: radar snow rate (1 km North American composite)
  - `RADAR_1KM_RRAI`: radar rain rate
  - `Radar_1km_SfcPrecipType`: surface precipitation type (snow/mix/rain); use this for OpenSnow-style colouring
  - `Radar_1km_SnowPrecipRate-Extrapolation`, `Radar_1km_RainPrecipRate-Extrapolation`, `Radar_1km_dBZ-Extrapolation`: short-term "where the storm is going" nowcast
- Updates every ~10 min; the last ~3 h are available. Get valid times from
  `https://geo.weather.gc.ca/geomet?service=WMS&version=1.3.0&request=GetCapabilities&layer=RADAR_1KM_RSNO` (parse the `TIME` dimension).
- In MapLibre, add it as a raster source with a WMS GetMap tile template using `bbox={bbox-epsg-3857}`, `crs=EPSG:3857`, `width=256&height=256`, `format=image/png`, `transparent=true`, `time=<ISO time>`. Animate by switching `time`.
- GeoMet also serves **model forecast map layers** (HRDPS/GDPS temperature, precipitation, etc.). Use them for the Temperature and Snowfall map layers if they look good; otherwise render those layers from the Open-Meteo grid (§5.2).

### 3.3 Radar — US: **NOAA MRMS** via NWS WMS
- `https://opengeo.ncep.noaa.gov/geoserver/www/index.html` lists the CONUS composite reflectivity and precip-type WMS layers. Only needed when the map is over the US.

### 3.4 Radar — rest of the world: **RainViewer** (global zoomed-out view)
- `https://api.rainviewer.com/public/weather-maps.json` returns `host` plus frame paths; build tile URLs per their docs (https://www.rainviewer.com/api.html).
- **Free-tier limits (as of 2026):** personal/educational use only, **max zoom 7**, one colour scheme, no nowcast, about 100 requests/min/IP. Must show "Weather data by RainViewer" with a link.
- Use RainViewer only when zoomed out (≤ z7) or outside GeoMet/MRMS coverage.

### 3.5 Terrain — **AWS Terrain Tiles** (Terrarium encoding)
- `https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png` (free, no key; max zoom 15)
- MapLibre: `raster-dem` source with `encoding: "terrarium"`, a `hillshade` layer, and the same DEM for `maplibre-contour` and optional 3D terrain (`map.setTerrain`).
- The look in `reference/desktop/map-layers/terrain-only.jpg` (dark, winter, snowy peaks) is the target; see the palette in §8.3.

### 3.6 Base map (roads, towns, labels, water) — **OpenStreetMap-based free vector tiles**
- Preferred: **OpenFreeMap** (free, no key; verify it's still free). Use its vector tiles with **my own dark style** that matches §8; don't use the default light style.
- Show "© OpenStreetMap contributors".
- Don't use Mapbox, MapTiler or Google (they need keys and/or paid plans).

### 3.7 Ski runs and lifts — **OpenSkiMap** (OpenStreetMap data, ODbL)
- Raw GeoJSON downloads (ski areas, runs, lifts) are linked from openskimap.org and its GitHub (`russellporter/openskimap.org`). Find the current download URLs.
- On first run (or via a "refresh ski data" button), download, **filter to the resorts I favourite** (by ski area ID or bbox) and cache locally, so the app doesn't keep re-downloading the whole world.
- Use `piste:difficulty` (or OpenSkiMap's normalized difficulty) for colours: novice/easy = green, intermediate = blue, advanced/expert = black, freeride = orange; lifts = red dashed.
- Also use the ski-areas dataset to power **resort search** ("+ Add a resort").
- Show "Ski data © OpenStreetMap contributors via OpenSkiMap".

### 3.8 Observed snow — **BC Automated Snow Weather Stations (ASWS)**
- Hourly snow depth (cm), snow water equivalent (mm), air temperature and cumulative precipitation, near real time, about 57 stations, mostly high elevation.
- Data via the DataBC catalogue "Current Season Automated Snow Weather Station Data". I've seen `https://www.env.gov.bc.ca/wsd/data_searches/snow/asws/data/PC.csv` (cumulative precip). There are probably sibling CSVs for snow depth / SWE / temperature. **Find and verify them from the catalogue.**
- Station locations: DataBC "Automated Snow Weather Station Locations".
- Use for: (a) showing nearby observed snow depth in the resort panel, (b) the forecast-verification log (§6.7).
- Most stations are in BC, so Lake Louise (Alberta) may have none close by. Show the nearest one with its distance and elevation, or hide the panel.

### 3.9 Avalanche danger — **Avalanche Canada public API**
- Docs: https://avalanche.ca/api-docs (Postman collection at docs.avalanche.ca). Base URL: `https://avcan-services-api.prod.avalanche.ca`
- Products come as JSON, forecast areas as GeoJSON. Show today's danger rating (alpine / treeline / below treeline) for the forecast area containing the resort, with a link to the full bulletin.
- Show "Avalanche forecast: Avalanche Canada" plus a safety disclaimer linking to the full forecast.

### 3.10 Resort-reported conditions (optional, phase 4+)
- There's no free official API. If I want resort-reported new snow and base depth, write a small, isolated scraper per resort (start with Lake Louise's snow report page), cache it for 30–60 min, and fail gracefully. It's OK to skip this.

### 3.11 Attribution & etiquette (required)
A small "Data sources" / attribution area in the map corner and an About screen listing: Open-Meteo, Environment and Climate Change Canada (MSC GeoMet), NOAA/NWS (if used), RainViewer, AWS Terrain Tiles / Mapzen (and its data sources), OpenStreetMap contributors, OpenFreeMap, OpenSkiMap, BC Government (ASWS), Avalanche Canada. Set a descriptive `User-Agent` on Rust requests, e.g. `PowRadar/0.1 (personal use)`. Cache aggressively and never hammer free services.

---

## 4. Resorts (seed data — verify coordinates and elevations)

Seed with these favourites (Lake Louise selected by default). These coordinates and elevations are approximate: verify them against OpenSkiMap ski-area data or official resort stats, and keep them editable in a JSON file.

| Resort | Province | Approx. lat, lon | Base m | Summit m |
|---|---|---|---|---|
| Lake Louise | AB | 51.4417, −116.1622 (base area) | 1,646 | 2,637 |
| Sunshine Village | AB | 51.08, −115.78 | ~1,660 | ~2,730 |
| Kicking Horse | BC | 51.30, −117.05 | ~1,190 | ~2,450 |
| Revelstoke | BC | 50.96, −118.16 | ~510 | ~2,225 |
| Whistler Blackcomb | BC | 50.11, −122.95 | ~675 | ~2,280 |
| Fernie | BC | 49.46, −115.09 | ~1,070 | ~2,130 |

**Forecast points:** for each resort, use a **summit/upper-mountain point** and a **base point**. Where a lat/lon for the upper mountain is known (e.g. the top of the highest lift from OpenSkiMap), use it; otherwise use the base lat/lon with `elevation=summit`.

---

## 5. Features & screens (desktop)

The main reference is **`reference/desktop/01-desktop-main-screen.png`**. Match its layout, spacing, colours and typography closely. All numbers in the mockups are **sample data**; the real app uses live data.

### 5.1 Overall layout (one main window, ~1440×900 default, resizable, min ~1100×720)
- **Header bar:** app name "Pow Radar" (left), search field "Search resorts or places" (searches the OpenSkiMap ski areas list plus a geocoder: Open-Meteo's free geocoding API is fine), and **layer toggle pills** on the right: `Radar` · `Snowfall` · `Temperature` · `Snow depth` (single-select; the selected pill is filled with the accent colour).
- **Left sidebar, "FAVOURITES":** list of favourited resorts, each a row with a red heart, the name and the **next-24 h snowfall** (e.g. "18 cm"), sorted by most snow (with a sort toggle). The selected resort row is highlighted. "+ Add a resort" opens search. Right-click or hover to unfavourite.
- **Centre: map** (rounded corners, ~24 px radius) with:
  - Terrain hillshade, base-map labels and the selected weather layer on top.
  - Resort pins (red for favourites, white for others) with labels that have a dark outline for legibility. Clicking a pin selects that resort in the right panel.
  - A **legend card** (bottom-left of the map) that changes per layer (see §8.4).
  - A data-source badge (top-right of the map).
  - Below the map: a **play button** plus a **time slider** ("Forecast Now / +6h / … / +72h"). For Radar, the slider covers the past ~2–3 h of frames, then the extrapolation nowcast. For forecast layers it steps through forecast hours.
- **Right panel (selected resort):**
  1. **Resort card:** region (e.g. "Banff National Park, AB"), name, **Next 24h** snowfall (purple accent), **Next 5 days** snowfall (blue accent), **Base** depth, **Summit** temperature.
  2. **Daily snowfall chart:** 7 bars (Sat…Fri), cm labels on top. Bar colours: ≥15 cm purple `#C084FC`, 5–14 cm indigo `#818CF8`, <5 cm slate `#334155`. On hover, show a day/night split and model spread.
  3. **"Open topo map"** button (full width, accent fill).
  4. **"Next 3 days" card:** for each day, a weather icon, day name plus date, condition text ("Heavy snow", "Snow showers", "Flurries, clearing"…), big snowfall number (colour-coded), and a second line with high/low summit temperature · wind speed + direction · "day X · night Y" snowfall split.
- **Window title / tray:** optional menu-bar/tray icon showing Lake Louise's next-24 h snow. Nice to have, not required.

### 5.2 Map layers (see `reference/desktop/map-layers/`)
The reference images were made from **real terrain** with **simulated** weather, to show the *look*. Live data must replace the simulated weather.

| Layer | Live data source | Look |
|---|---|---|
| **Radar** | GeoMet `Radar_1km_SfcPrecipType` + `RADAR_1KM_RSNO`/`RRAI` (Canada), MRMS (US), RainViewer (global, ≤ z7) | Ragged, pixel-true radar returns. Snow in blues → purple → pink by intensity, mix in pinks, rain in green → yellow → red. ~85% opacity over the terrain. If GeoMet's own styles don't match, request the raw layer and recolour it, or pick the GeoMet style closest to the palette. |
| **Snowfall** (next 24/48/72 h, selectable) | Blend (§6) evaluated on a **grid** over the visible area (e.g. 0.1° spacing, capped point count, cached), **or** GeoMet HRDPS accumulation layers if they look good | Discrete colour bands 2 / 5 / 10 / 15 / 20 / 30 / 40 / 50+ cm (palette §8.4), ~65% opacity. |
| **Temperature** | Open-Meteo grid (blended) at the surface, or the GeoMet HRDPS temperature layer | 2 °C bands from −26 to +10 °C (palette §8.4), ~60% opacity. |
| **Snow depth** | Model `snow_depth` (blended) on the same grid, plus ASWS station dots with observed depth | Bands 10 / 30 / 60 / 100 / 150 / 200 / 300 cm (grey-blue → white), ~60% opacity. |

**Grid rendering:** if you render Open-Meteo values yourself, interpolate the grid (bilinear) to a canvas, colour it with the band palette, and add it as a MapLibre `image` or `canvas` source. **Mountain-aware downscaling** (big accuracy win): adjust the gridded temperature to the DEM elevation with a lapse rate (≈ −6.5 °C/km by default, or derived from the models' levels), and recompute snow/rain using the adjusted temperature, so valleys and peaks differ the way they really do. The reference images show this effect.

### 5.3 Topo map view
Reference: `reference/desktop/02-lake-louise-topo-contours.jpg` (real contours from the DEM) and `reference/iphone-later/04-lake-louise-topo.png` (the UI). Opens as a full map view (or a large modal) for the selected resort:
- Light topo style: pale hypsometric tint + hillshade, **contours every 50 m, labelled index contours every 250 m** (`maplibre-contour`).
- **Real runs and lifts** from OpenSkiMap, coloured by difficulty; lifts red dashed. Toggle pills: `Runs` · `Lifts` · `Fresh snow` (Fresh snow = blended next-24 h snowfall overlay, semi-transparent purple).
- Markers for the summit (with elevation) and base area.
- Clicking a run shows its name, difficulty, length, vertical, and **max/average slope angle and aspect** computed from the DEM along the run.
- Optional: a 3D tilt toggle (MapLibre terrain).
- "Vertical drop" stat card at the bottom.

### 5.4 Resort search & favourites
- Search the OpenSkiMap ski-areas list (cached locally) by name; results show the name, region and country.
- Heart toggles favourite; favourites are persisted. Lake Louise is favourited and selected on first launch.
- Each favourite stores: id, name, region, base point + elevation, summit point + elevation, timezone.

### 5.5 Alerts (phase 4)
- **Powder alert:** if the blended next-24 h summit snowfall ≥ a threshold (default 15 cm, configurable per resort), show a banner in-app (like the purple "Powder alert · Revelstoke" banner in the iPhone favourites mock) and send a native desktop notification (Tauri notification plugin), at most once per storm.
- Optional: wind-hold alert (gusts ≥ 60 km/h at the summit) and rain-at-base alert.

### 5.6 Settings
Units (metric default), default resort, powder threshold, refresh intervals, map default view, "clear cache", and the attribution/About screen.

---

## 6. The blend (the core of accuracy — implement exactly, with unit tests)

### 6.1 Inputs
For each resort and each of its two points (summit, base): hourly series from every model in §3.1 for the next 10 days (some models end earlier).

### 6.2 Lead-time weights (starting values — configurable in a JSON file)
| Lead time | HRDPS | ECMWF IFS | GEM Regional | ICON | GFS | GEM Global |
|---|---|---|---|---|---|---|
| 0–48 h | 0.40 | 0.20 | 0.15 | 0.10 | 0.10 | 0.05 |
| 48–120 h | — | 0.35 | 0.10 (until it ends ~84 h) | 0.20 | 0.15 | 0.20 |
| 120–240 h | — | 0.40 | — | 0.30 | 0.30 | — |

- If a model is missing or null for an hour, **renormalize** the remaining weights for that hour.
- Smooth the weight transitions across boundaries (e.g. linearly over ±6 h), so the forecast doesn't jump at hour 48.

### 6.3 Blend the water, not the snow
- Blend **liquid-equivalent precipitation** (`precipitation`, mm) per hour as the weighted mean of models.
- Also blend `temperature_2m`, wind speed and gusts (weighted mean), wind direction (vector-average the u/v components), and `freezing_level_height` (weighted mean).

### 6.4 Precip type per hour, per point
Using the blended temperature T (°C) at the point's elevation and the blended freezing level FL (m) vs the point elevation z:
- **Snow** if T ≤ 0.5 °C **and** z ≥ FL − 100 m
- **Rain** if T ≥ 2.5 °C **or** z < FL − 400 m
- **Mix** otherwise: snow fraction = linear ramp between those bounds.

### 6.5 Snow-to-liquid ratio (SLR) — replaces Open-Meteo's fixed 1:7 (1 mm water → 0.7 cm snow)
Temperature-based SLR, written as snow depth : water depth (10:1 means 1 mm of water → 1 cm of snow). Interpolate linearly between:

| T (°C) | SLR |
|---|---|
| ≥ +1 | 6:1 |
| 0 | 8:1 |
| −3 | 10:1 |
| −6 | 13:1 |
| −10 | 16:1 |
| −14 | 18:1 |
| ≤ −18 | 15:1 (very cold air: smaller crystals) |

Optional refinement: +1–2 ratio points when wind < 15 km/h, −2 when gusts > 50 km/h (wind-packed snow).

**Snowfall (cm) for an hour** = precip_mm × snow_fraction × SLR / 10.

### 6.6 Outputs per resort
- Hourly blended snow (summit & base), temperature, wind, precip type.
- Daily totals split into **day (06–18 local)** and **night (18–06)**, plus 24 h / 72 h / 5-day totals.
- **Condition text** per day from totals/type/cloud: e.g. ≥15 cm "Heavy snow", 5–14 "Snow showers", 1–4 "Flurries", 0 + clearing cloud "Clearing", mix "Snow/rain mix", rain "Rain".
- **Confidence / model spread:** for each day, compute every model's own snow total (using the same SLR logic) and show the min–max range. Label it "High confidence" when the range ≤ 30% of the blend, "Low confidence" when > 70%.
- A **model breakdown view** (on clicking a day): every model's daily total next to the blend, like OpenSnow's Forecast Range.

### 6.7 Verification log (makes it self-improving — phase 4)
- Every day, store the blend's and each model's forecast for the next 24 h per resort.
- When observations exist (ASWS station near the resort; resort report if scraped), store the observed value.
- Build a simple per-resort, per-model bias/skill table (e.g. mean absolute error over the last 30 days), and **optionally** nudge the weights toward better-performing models (bounded, e.g. ±50% of the default weight, renormalized). Show this in a "Forecast accuracy" debug screen.

### 6.8 Tests (required)
Vitest tests for: weight renormalization with missing models, the lead-time transition smoothing, precip-type ramp, SLR interpolation, day/night splitting across time zones, and totals. Include a fixture Open-Meteo multi-model response (record a real one) so tests run offline.

---

## 7. Data flow, caching & offline

- **Rust side:** a `fetch_json(url)` / `fetch_bytes(url)` command with an on-disk cache (key = URL, TTL per source):
  - Open-Meteo: 60 min · GeoMet capabilities: 5 min · RainViewer index: 5 min · ASWS CSV: 60 min · Avalanche Canada: 60 min · OpenSkiMap: 30 days (manual refresh button).
- If the network fails, show the last cached data with a small "Updated 2 h ago · offline" note. Never crash on missing data; show "—".
- **Refresh:** auto-refresh the radar every 5 min while visible and forecasts hourly, plus a manual refresh button.
- **Fallbacks:** GeoMet down → RainViewer (zoom-capped). A model missing → renormalize. Open-Meteo down → cached data + banner.
- Keep a single typed data model in TS (`ResortForecast`, `HourlyPoint`, `DailySummary`, `ModelSeries`, etc.).

---

## 8. Design system (match the reference images)

### 8.1 Colours
| Token | Hex | Use |
|---|---|---|
| `--bg` | `#0B1220` | app background |
| `--surface` | `#111A2E` | cards, pills, sidebar rows |
| `--surface-2` | `#16233B` / `#1B2A44` | icon tiles / selected row |
| `--border` | `#1E293B` | dividers, pill borders |
| `--text` | `#E2E8F0` (headings `#F8FAFC`) | |
| `--text-muted` | `#94A3B8` | labels, captions |
| `--accent` | `#7DD3FC` | selected pill, primary buttons, play button, slider |
| `--snow-purple` | `#C4B5FD` / `#C084FC` | 24 h snow numbers, heavy-snow bars |
| `--snow-blue` | `#7DD3FC` | 5-day snow numbers |
| `--indigo` | `#818CF8` | moderate bars |
| `--heart` | `#FB7185` | favourite hearts, favourite pins |
| `--alert-bg` | `#2E1065` | powder alert banner |

### 8.2 Typography & shape
- Headings/numbers: **Space Grotesk** 700. Body/UI: **Inter** 400/500/600 (bundle the fonts locally; don't load them from the internet at runtime).
- Radius: cards 20 px, map 24 px, pills fully rounded, buttons 14 px. Touch/click targets ≥ 44 px where practical.
- Icons: simple stroke icons (e.g. Lucide); no emoji.
- Keep text contrast ≥ 4.5:1.

### 8.3 Terrain look (main map)
Dark winter hillshade: water `#0A1426`; land tinted by elevation from `#182634` (sea level) → `#223242` (800 m) → `#3E4E60` (1,500 m) → `#96A6B8` (2,200 m) → `#D6E0EA` (2,800 m) → `#F0F4F8` (4,000 m+), multiplied by hillshade (light from the NW, 315°, ~40° altitude). Match `reference/desktop/map-layers/terrain-only.jpg`. In MapLibre this can be done with a `hillshade` layer over a `color-relief` layer (if the MapLibre version supports it) or a hypsometric raster; get as close as practical.

### 8.4 Layer palettes & legends
- **Radar, snow** (light → intense): `#BFE0FF`, `#86BEFF`, `#4F95F5`, `#2D63D8`, `#4B3BC4`, `#9A3FD0`, `#E04FB4`
- **Radar, mix:** `#FAD0E6`, `#F4A5D0`, `#EC7AB9`, `#DC4FA0`, `#C2388A`, `#A0277A`, `#7E1D68`
- **Radar, rain:** `#A7E8A0`, `#5CCB5A`, `#23A040`, `#F0D23A`, `#F29A2E`, `#E2503A`, `#B5245A`
- **Radar legend:** Light `#86BEFF` · Moderate `#2D63D8` · Heavy `#9A3FD0` · Mix `#EC7AB9` · Rain `#5CCB5A`
- **Snowfall** (2, 5, 10, 15, 20, 30, 40, 50+ cm): `#D6ECFF`, `#A9D3FF`, `#76B3FA`, `#4A8BEB`, `#3B5FD6`, `#6A3FCB`, `#A63FCF`, `#E04FB4`
- **Temperature** stops (°C → colour, 2° bands): −26 `#581C87`, −18 `#3B4CC0`, −10 `#3896DC`, −4 `#78D2E6`, 0 `#EBF5FA`, +3 `#B4E178`, +7 `#F5C846`, +11 `#EB783C`
- **Snow depth** (10, 30, 60, 100, 150, 200, 300 cm): `#3A4E66`, `#5D7896`, `#8AA7C4`, `#B9D0E6`, `#DCEBF7`, `#F3F8FC`, `#FFFFFF`
- **Topo:** contours minor `#B8A88E`/`#9C8566` 0.5 px, index `#7A6243` 1 px with labels; runs green `#15803D`, blue `#1D4ED8`, black `#111827`, freeride `#EA580C`; lifts `#DC2626` dashed.

---

## 9. Build phases (stop and show me after each phase)

**Phase 1: Skeleton & map**
- Tauri 2 + React + TS + Vite project, dark theme tokens, fonts bundled.
- Layout from §5.1 with placeholder data.
- MapLibre map with AWS terrain hillshade (dark style) + OpenFreeMap labels + resort pins.
- ✅ Done when: the app launches natively, looks like the reference layout, and the map pans/zooms over real terrain.

**Phase 2: Live radar**
- GeoMet radar (precip type / snow / rain) with time animation + play/slider; RainViewer fallback when zoomed out; legend + attribution.
- ✅ Done when: real current radar animates over BC/AB and matches the radar palette closely.

**Phase 3: Forecast blend + resort panel**
- Open-Meteo multi-model fetch (Rust, cached) → blend engine (§6) with tests → right panel (resort card, 7-day chart, next-3-days card), favourites sidebar with 24 h totals, model-spread view.
- ✅ Done when: Lake Louise shows live blended numbers, the tests pass, and turning the network off shows the cached data.

**Phase 4: Forecast map layers + topo + extras**
- Snowfall / temperature / snow-depth grid layers (with elevation downscaling).
- Topo view with contours + OpenSkiMap runs/lifts + slope angle on click.
- Avalanche danger chip, ASWS nearby observations, powder alerts + desktop notifications, verification log.
- ✅ Done when: all four layers work and the topo view shows real Lake Louise runs.

**Phase 5: Polish & packaging**
- Settings, About/attribution, app icon, error states, loading skeletons, performance (layer caching, request batching), installer build for my OS (`tauri build`).
- A short README: how to run in dev, how to build, where the cache lives, how to change resorts/weights.

---

## 10. Later: iPhone version (don't build yet)
- References: `reference/iphone-later/01-storm-map.png`, `02-resort-forecast.png`, `03-favourites.png`, `04-lake-louise-topo.png`.
- Plan: reuse the React UI and the blend engine; add a mobile layout (bottom tab bar: Map · Favourites · Forecast · Alerts). Ship either as a **Tauri 2 iOS build** (needs a Mac + Xcode; free personal provisioning re-signs every 7 days) or as an installable **PWA** ("Add to Home Screen"), which costs nothing and needs no Mac. Keep the blend and data code UI-agnostic so this is easy.
- The desktop's "all network through Rust" design gets around CORS. For a PWA, the same requests would need a tiny free proxy (e.g. a Cloudflare Worker) for sources without CORS. Keep the fetch layer swappable.

---

## 11. Rules for you (Claude Code)
1. **Free only.** No paid APIs, no keys unless a source is truly free and needs one. If you find a source is no longer free, stop and tell me the options.
2. **Verify every endpoint, model ID and parameter against current docs** before relying on it; note any differences in comments and in the README.
3. **Never present simulated data as real.** Any placeholder must be clearly labelled "sample" in the UI.
4. Keep secrets/keys out of the repo (there shouldn't be any).
5. Write clean, typed code; small components; the blend logic in its own pure module with tests.
6. After each phase, run the app, take a screenshot if you can, and compare it with the reference images; list the differences before moving on.
7. Ask me before big decisions (switching framework, adding a paid service, dropping a feature).
8. Weather is safety-relevant in the mountains: the avalanche section must link to the official forecast and must not be the only source of truth.

---

## 12. Reference image index
| File | What it shows |
|---|---|
| `reference/desktop/01-desktop-main-screen.png` | **Main desktop layout to match** (radar layer active, sample data) |
| `reference/desktop/02-lake-louise-topo-contours.jpg` | Real Lake Louise contours (50 m) over hillshade, made from AWS terrain tiles: target look for the topo base |
| `reference/desktop/map-layers/terrain-only.jpg` | Target dark terrain look (real DEM) |
| `reference/desktop/map-layers/radar.jpg` | Target radar look (simulated storm over real terrain) |
| `reference/desktop/map-layers/snowfall-72h.jpg` | Target snowfall layer look (simulated) |
| `reference/desktop/map-layers/temperature.jpg` | Target temperature layer look (simulated) |
| `reference/desktop/map-layers/snow-depth.jpg` | Target snow-depth layer look (simulated) |
| `reference/iphone-later/*.png` | iPhone screens for a later phase (storm map, resort forecast, favourites, topo) |

Start with Phase 1. First check my OS and that the toolchain (Node, Rust, Tauri prerequisites) is installed, and tell me what to install if anything is missing.
