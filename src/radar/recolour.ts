/**
 * Recolour GeoMet radar into the Pow Radar palette (§5.2, §8.4): intensity comes from the 14-class
 * snow-rate image, precipitation type from the surface precip-type image. Pure functions, tested.
 *
 * GeoMet colours below were read from real GetMap responses (2026-12-19). Its legend PNGs render a few
 * values one step off (0xFE instead of 0xFF), so matching is nearest-colour with a tolerance.
 */
import { RADAR } from "../map/palettes";

export type RadarPrecip = "snow" | "mix" | "rain";

/** `Radar-Snow_Dis-14colors`, lightest → heaviest: 0.1, 0.2, 0.3, 0.5, 0.75, 1, 1.5, 2, 3, 4, 5, 7.5, 10, 20+ cm/h. */
export const RATE_CLASS_COLOURS = [
  0x99ccff, 0x0099ff, 0x00ff66, 0x00cc00, 0x009900, 0x006600, 0xffff00, 0xffcc00, 0xff9900, 0xff6600, 0xff0000,
  0xff0099, 0x9933cc, 0x660099,
];

/** Rate class (0–13) → step in our 7-colour palettes (0–6). */
export const RATE_CLASS_TO_STEP = [0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6, 6, 6, 6];

export interface TypeClass {
  colour: number;
  type: RadarPrecip;
  /** 0 light, 1 moderate, 2 heavy. */
  level: 0 | 1 | 2;
}

/** `SfcPrecipType_Dis`. Freezing rain is drawn as mix (pinks); hail/rain as heavy rain. */
export const TYPE_CLASSES: TypeClass[] = [
  { colour: 0x7fe0ec, type: "snow", level: 0 },
  { colour: 0x47a4f0, type: "snow", level: 1 },
  { colour: 0x0000e0, type: "snow", level: 2 },
  { colour: 0xe1bee7, type: "mix", level: 0 },
  { colour: 0xc36dd2, type: "mix", level: 1 },
  { colour: 0x9b27af, type: "mix", level: 2 },
  { colour: 0x9bfe9b, type: "rain", level: 0 },
  { colour: 0x00cc00, type: "rain", level: 1 },
  { colour: 0x008000, type: "rain", level: 2 },
  { colour: 0xfec007, type: "rain", level: 2 },
  { colour: 0xfecbc8, type: "mix", level: 1 },
  { colour: 0xf01c0c, type: "mix", level: 2 },
];

/** Steps used when only the type image has an echo (its own light/moderate/heavy). */
const LEVEL_TO_STEP = [1, 3, 5];

/** Max summed |ΔR|+|ΔG|+|ΔB| for a colour to count as a class. */
const TOLERANCE = 30;

const rgb = (c: number) => [(c >> 16) & 255, (c >> 8) & 255, c & 255] as const;

function nearest<T>(colour: number, items: T[], colourOf: (t: T) => number): T | undefined {
  const [r, g, b] = rgb(colour);
  let best: T | undefined;
  let bestD = Infinity;
  for (const it of items) {
    const [r2, g2, b2] = rgb(colourOf(it));
    const d = Math.abs(r - r2) + Math.abs(g - g2) + Math.abs(b - b2);
    if (d < bestD) {
      bestD = d;
      best = it;
    }
  }
  return bestD <= TOLERANCE ? best : undefined;
}

const rateCache = new Map<number, number>();
/** Rate class index 0–13 for a GeoMet snow-rate colour, or -1 if it isn't one. */
export function classifyRate(colour: number): number {
  let v = rateCache.get(colour);
  if (v === undefined) {
    const idx = nearest(colour, RATE_CLASS_COLOURS.map((c, i) => [c, i] as const), ([c]) => c);
    v = idx ? idx[1] : -1;
    rateCache.set(colour, v);
  }
  return v;
}

const typeCache = new Map<number, TypeClass | null>();
export function classifyType(colour: number): TypeClass | null {
  let v = typeCache.get(colour);
  if (v === undefined) {
    v = nearest(colour, TYPE_CLASSES, (t) => t.colour) ?? null;
    typeCache.set(colour, v);
  }
  return v;
}

const PALETTE_RGB: Record<RadarPrecip, number[][]> = {
  snow: RADAR.snow.map(hexToRgb),
  mix: RADAR.mix.map(hexToRgb),
  rain: RADAR.rain.map(hexToRgb),
};

function hexToRgb(hex: string): number[] {
  const n = parseInt(hex.slice(1), 16);
  return [...rgb(n)];
}

/**
 * Output colour for one pixel, or null for "no echo".
 * @param rateClass 0–13 or -1
 * @param typeClass classified precip type, or null
 */
export function combinePixel(rateClass: number, typeClass: TypeClass | null): number[] | null {
  if (rateClass < 0 && !typeClass) return null;
  // Echo with no type (rare edge pixels): treat as snow, the common case in the mountains in winter.
  const type: RadarPrecip = typeClass?.type ?? "snow";
  const step = rateClass >= 0 ? RATE_CLASS_TO_STEP[rateClass] : LEVEL_TO_STEP[typeClass!.level];
  return PALETTE_RGB[type][step];
}

/**
 * Recolour in place: `rate` and `type` are RGBA buffers of the same size (type may be null).
 * Writes the result into `out`. Returns true if any pixel has an echo.
 */
export function recolourTile(
  rate: Uint8ClampedArray,
  type: Uint8ClampedArray | null,
  out: Uint8ClampedArray,
): boolean {
  let any = false;
  for (let i = 0; i < out.length; i += 4) {
    const rc = rate[i + 3] > 0 ? classifyRate((rate[i] << 16) | (rate[i + 1] << 8) | rate[i + 2]) : -1;
    const tc = type && type[i + 3] > 0 ? classifyType((type[i] << 16) | (type[i + 1] << 8) | type[i + 2]) : null;
    const c = combinePixel(rc, tc);
    if (c) {
      out[i] = c[0];
      out[i + 1] = c[1];
      out[i + 2] = c[2];
      out[i + 3] = 255;
      any = true;
    } else {
      out[i + 3] = 0;
    }
  }
  return any;
}
