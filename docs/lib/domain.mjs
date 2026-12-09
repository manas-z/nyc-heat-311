export const START = "2025-12-01";
export const END = "2026-02-28";
export const BOROUGHS = ["Bronx", "Brooklyn", "Manhattan", "Queens", "Staten Island", "Unspecified"];
export const CHECKPOINTS = [1, 3, 7, 14, 30];
export const METRICS = ["overview", "median", "max", "open7", "volume", "compare"];
export const DAY_MS = 86400000;
export const dateIndex = value => (Date.parse(value + "T00:00:00Z") - Date.parse(START + "T00:00:00Z")) / DAY_MS;
export const isoDate = offset => new Date(Date.parse(START + "T00:00:00Z") + offset * DAY_MS).toISOString().slice(0, 10);
export function validDate(s) {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s)
    && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
}
export function validateIntent(value) {
  if (!value || !["all", ...BOROUGHS.slice(0, 5)].includes(value.borough)
    || !METRICS.includes(value.metric) || !validDate(value.start) || !validDate(value.end)
    || value.start < START || value.end > END || value.start > value.end) return null;
  if (value.metric === "compare" && value.borough !== "all") return null;
  const { borough, start, end, metric } = value;
  return { borough, start, end, metric };
}
export const defaultIntent = { borough: "all", start: START, end: END, metric: "overview" };
