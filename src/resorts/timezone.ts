import { fetchText } from "../lib/fetchCached";

/**
 * IANA time zone for a point, from Open-Meteo's `timezone=auto` (it resolves the zone from the
 * coordinates). Cached 30 days. Falls back to the computer's own zone if the lookup fails.
 */
export async function timezoneAt([lon, lat]: [number, number]): Promise<string> {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
    "&current=temperature_2m&forecast_days=1&timezone=auto";
  try {
    const res = await fetchText(url, 30 * 86_400);
    const tz = (JSON.parse(res.body) as { timezone?: unknown }).timezone;
    if (typeof tz === "string" && tz.includes("/")) return tz;
  } catch (e) {
    console.error("Time zone lookup failed", e);
  }
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}
