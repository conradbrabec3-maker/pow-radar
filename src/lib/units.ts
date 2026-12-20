/**
 * Display units (§5.6). Everything is computed and stored in metric; only labels convert.
 * Imperial: snow and depth in inches, temperature °F, elevation and run length in feet / miles,
 * wind mph. Snow uses one decimal under 10 in, like OpenSnow.
 */
export type UnitSystem = "metric" | "imperial";

let current: UnitSystem = "metric";
export function setUnitSystem(u: UnitSystem): void {
  current = u;
}
export function unitSystem(): UnitSystem {
  return current;
}

const CM_PER_IN = 2.54;
const M_PER_FT = 0.3048;
const KM_PER_MI = 1.609344;

const n0 = (v: number) => Math.round(v).toLocaleString("en-CA");

/** Snow amount, e.g. "12 cm" / "4.7 in". */
export function snow(cm: number | null | undefined, u: UnitSystem = current): string {
  if (cm === null || cm === undefined || Number.isNaN(cm)) return "—";
  if (u === "metric") return `${Math.round(cm)} cm`;
  const inch = cm / CM_PER_IN;
  return `${inch < 10 ? (Math.round(inch * 10) / 10).toString() : Math.round(inch)} in`;
}

/** Snow number without the unit, for compact places (chart bars). */
export function snowValue(cm: number, u: UnitSystem = current): string {
  return snow(cm, u).replace(/ (cm|in)$/, "");
}

export function snowUnit(u: UnitSystem = current): "cm" | "in" {
  return u === "metric" ? "cm" : "in";
}

/** Temperature, e.g. "−14°" (no letter; the unit is shown in headings). */
export function temp(c: number | null | undefined, u: UnitSystem = current): string {
  if (c === null || c === undefined || Number.isNaN(c)) return "—";
  const v = Math.round(u === "metric" ? c : (c * 9) / 5 + 32);
  return `${v < 0 ? "−" : ""}${Math.abs(v)}°`;
}

export function tempUnit(u: UnitSystem = current): "C" | "F" {
  return u === "metric" ? "C" : "F";
}

/** Elevation or vertical, e.g. "2,637 m" / "8,652 ft". */
export function elev(m: number | null | undefined, u: UnitSystem = current): string {
  if (m === null || m === undefined || Number.isNaN(m)) return "—";
  return u === "metric" ? `${n0(m)} m` : `${n0(m / M_PER_FT)} ft`;
}

export function wind(kmh: number | null | undefined, u: UnitSystem = current): string {
  if (kmh === null || kmh === undefined || Number.isNaN(kmh)) return "—";
  return u === "metric" ? `${Math.round(kmh)} km/h` : `${Math.round(kmh / KM_PER_MI)} mph`;
}

/** Wind number without the unit, for compact places. */
export function windValue(kmh: number, u: UnitSystem = current): string {
  return wind(kmh, u).replace(/ (km\/h|mph)$/, "");
}

export function windUnit(u: UnitSystem = current): "km/h" | "mph" {
  return u === "metric" ? "km/h" : "mph";
}

/** Distance, e.g. "42 km" / "26 mi"; under 10 with one decimal. */
export function dist(km: number | null | undefined, u: UnitSystem = current): string {
  if (km === null || km === undefined || Number.isNaN(km)) return "—";
  const v = u === "metric" ? km : km / KM_PER_MI;
  return `${v < 10 ? v.toFixed(v < 1 ? 2 : 1) : Math.round(v)} ${u === "metric" ? "km" : "mi"}`;
}

/** Contour / legend labels for metric values: elevation number with unit. */
export function legendValue(v: number, kind: "snow" | "temp", u: UnitSystem = current): string {
  if (kind === "temp") return temp(v, u);
  return snowValue(v, u);
}
