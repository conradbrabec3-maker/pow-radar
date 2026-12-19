/** Small formatting helpers (metric everywhere, §1). */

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

export function formatTemp(c: number | null | undefined): string {
  if (c === null || c === undefined || Number.isNaN(c)) return "—";
  // Use a real minus sign for negatives.
  return `${Math.round(c)}°`.replace("-", "−");
}

export function formatCm(cm: number | null | undefined): string {
  return cm === null || cm === undefined ? "—" : `${Math.round(cm)} cm`;
}
