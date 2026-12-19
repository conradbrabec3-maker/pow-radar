/**
 * Weather models requested from Open-Meteo (PROMPT.md §3.1).
 *
 * Verified 2026-12-19 against https://api.open-meteo.com/v1/forecast (Lake Louise, elevation=2637):
 *  - gem_hrdps_continental  HRDPS 2.5 km, ~55 h from 00:00 local today
 *  - gem_hrdps_west         HRDPS West 1 km (the brief's "optional/experimental"), same range
 *  - gem_regional           RDPS 10 km, ~91 h
 *  - gem_global             GDPS, 10 days
 *  - ecmwf_ifs              ECMWF IFS HRES 9 km, 10 days. CHANGED from the brief's `ecmwf_ifs025`:
 *                           both IDs work, `ecmwf_ifs` is the higher-resolution one.
 *  - gfs_seamless           GFS/HRRR, 10 days
 *  - icon_seamless          DWD ICON, ~7.5 days
 *  - `freezing_level_height` is only returned by GFS and ICON (null for GEM and ECMWF); the blend
 *    renormalizes over whichever models have it.
 *  - `snow_depth` is in metres; `precipitation` is mm for the PRECEDING hour.
 */
export const MODELS = [
  "gem_hrdps_continental",
  "gem_hrdps_west",
  "gem_regional",
  "gem_global",
  "ecmwf_ifs",
  "gfs_seamless",
  "icon_seamless",
] as const;

export type ModelId = (typeof MODELS)[number];

export const MODEL_NAMES: Record<ModelId, string> = {
  gem_hrdps_continental: "HRDPS 2.5 km",
  gem_hrdps_west: "HRDPS West 1 km",
  gem_regional: "GEM Regional",
  gem_global: "GEM Global",
  ecmwf_ifs: "ECMWF IFS",
  gfs_seamless: "GFS",
  icon_seamless: "ICON",
};

export const HOURLY_VARIABLES = [
  "temperature_2m",
  "precipitation",
  "freezing_level_height",
  "wind_speed_10m",
  "wind_gusts_10m",
  "wind_direction_10m",
  "cloud_cover",
  "snow_depth",
  "weather_code",
] as const;

export type HourlyVariable = (typeof HOURLY_VARIABLES)[number];
