/** Small formatting helpers. Units follow Settings (lib/units.ts); metric by default (§1). */
import { snow, temp } from "./units";

/** Parse a YYYY-MM-DD local date at noon so time zones never shift the day. */
export function parseLocalDate(date: string): Date {
  return new Date(`${date}T12:00:00`);
}

export function weekdayShort(date: string): string {
  return parseLocalDate(date).toLocaleDateString("en-CA", { weekday: "short" });
}

export function weekdayLong(date: string): string {
  return parseLocalDate(date).toLocaleDateString("en-CA", { weekday: "long" });
}

export function monthDay(date: string): string {
  return parseLocalDate(date).toLocaleDateString("en-CA", { month: "short", day: "numeric" });
}

/** Temperature in the chosen unit, real minus sign, e.g. "−14°". */
export function formatTemp(c: number | null | undefined): string {
  return temp(c);
}

/** Snow in the chosen unit, e.g. "12 cm" / "4.7 in". */
export function formatCm(cm: number | null | undefined): string {
  return snow(cm);
}
