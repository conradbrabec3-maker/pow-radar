/** Colour palettes from PROMPT.md §8.3–8.4. Pure data, shared by map layers and legends. */
import { snowUnit, snowValue, temp, unitSystem } from "../lib/units";
import type { MapLayerId } from "../types/forecast";

/** Hypsometric tint for the dark winter terrain (§8.3): [elevation m, colour]. */
export const TERRAIN_TINT: Array<[number, string]> = [
  [-500, "#0A1426"],
  [0, "#0A1426"],
  [1, "#182634"],
  [800, "#223242"],
  [1500, "#3E4E60"],
  [2200, "#96A6B8"],
  [2800, "#D6E0EA"],
  [4000, "#F0F4F8"],
];

export const WATER = "#0A1426";

export const RADAR = {
  snow: ["#BFE0FF", "#86BEFF", "#4F95F5", "#2D63D8", "#4B3BC4", "#9A3FD0", "#E04FB4"],
  mix: ["#FAD0E6", "#F4A5D0", "#EC7AB9", "#DC4FA0", "#C2388A", "#A0277A", "#7E1D68"],
  rain: ["#A7E8A0", "#5CCB5A", "#23A040", "#F0D23A", "#F29A2E", "#E2503A", "#B5245A"],
};

export const SNOWFALL_BANDS: Array<[number, string]> = [
  [2, "#D6ECFF"],
  [5, "#A9D3FF"],
  [10, "#76B3FA"],
  [15, "#4A8BEB"],
  [20, "#3B5FD6"],
  [30, "#6A3FCB"],
  [40, "#A63FCF"],
  [50, "#E04FB4"],
];

export const TEMPERATURE_STOPS: Array<[number, string]> = [
  [-26, "#581C87"],
  [-18, "#3B4CC0"],
  [-10, "#3896DC"],
  [-4, "#78D2E6"],
  [0, "#EBF5FA"],
  [3, "#B4E178"],
  [7, "#F5C846"],
  [11, "#EB783C"],
];

export const SNOW_DEPTH_BANDS: Array<[number, string]> = [
  [10, "#3A4E66"],
  [30, "#5D7896"],
  [60, "#8AA7C4"],
  [100, "#B9D0E6"],
  [150, "#DCEBF7"],
  [200, "#F3F8FC"],
  [300, "#FFFFFF"],
];

export interface LegendItem {
  label: string;
  color: string;
}

export interface LegendSpec {
  title: string;
  /** Right-aligned caption, e.g. "now" or "next 72 h". */
  caption: string;
  /** "swatches" = labelled colour bars (radar); "ramp" = continuous band ramp with tick labels. */
  kind: "swatches" | "ramp";
  items: LegendItem[];
}

/** Legends in the chosen units (bands stay metric; only labels convert). */
export function legendFor(layer: MapLayerId): LegendSpec {
  return legends()[layer];
}

function legends(): Record<MapLayerId, LegendSpec> {
  const imperial = unitSystem() === "imperial";
  const sv = (cm: number) => snowValue(cm);
  return {
  radar: {
    title: "Radar · snow, mix and rain",
    caption: "now",
    kind: "swatches",
    items: [
      { label: "Light", color: "#86BEFF" },
      { label: "Moderate", color: "#2D63D8" },
      { label: "Heavy", color: "#9A3FD0" },
      { label: "Mix", color: "#EC7AB9" },
      { label: "Rain", color: "#5CCB5A" },
    ],
  },
  snowfall: {
    title: `Expected snowfall · ${snowUnit()}`,
    caption: "next 72 h",
    kind: "ramp",
    items: SNOWFALL_BANDS.map(([v, c], i) => ({
      label: i === SNOWFALL_BANDS.length - 1 ? `${sv(v)}+` : sv(v),
      color: c,
    })),
  },
  temperature: {
    title: `Temperature · °${imperial ? "F" : "C"}`,
    caption: "surface",
    kind: "ramp",
    items: TEMPERATURE_STOPS.map(([v, c]) => ({ label: imperial ? temp(v).replace("°", "") : v > 0 ? `+${v}` : String(v), color: c })),
  },
  snowDepth: {
    title: `Snow depth · ${snowUnit()}`,
    caption: "modelled",
    kind: "ramp",
    items: SNOW_DEPTH_BANDS.map(([v, c]) => ({ label: sv(v), color: c })),
  },
  };
}

export const LAYER_LABELS: Record<MapLayerId, string> = {
  radar: "Radar",
  snowfall: "Snowfall",
  temperature: "Temperature",
  snowDepth: "Snow depth",
};

/** Bar colour for the daily snowfall chart (§5.1). */
export function snowBarColor(cm: number): string {
  if (cm >= 15) return "#C084FC";
  if (cm >= 5) return "#818CF8";
  return "#334155";
}

/** Text colour for a big snowfall number. */
export function snowTextColor(cm: number): string {
  if (cm >= 15) return "var(--snow-purple)";
  if (cm >= 5) return "var(--snow-blue)";
  return "var(--text-strong)";
}
