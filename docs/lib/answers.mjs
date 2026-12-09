import { BOROUGHS } from "./domain.mjs";

export const count = new Intl.NumberFormat("en-US").format;
export const pct = (n, denominator) => denominator ? (100 * n / denominator).toFixed(1) + "%" : "—";
export const hours = minutes => minutes === null ? "—" : (minutes / 60).toFixed(1) + " hrs";

export function duration(minutes) {
  const parts = [[Math.floor(minutes / 1440), "day"], [Math.floor(minutes % 1440 / 60), "hour"], [minutes % 60, "minute"]];
  return parts.filter(([n]) => n > 0).map(([n, unit]) => count(n) + " " + unit + (n === 1 ? "" : "s")).join(", ") || "0 minutes";
}

function leaders(rows, value, highest) {
  const extreme = highest ? Math.max(...rows.map(value)) : Math.min(...rows.map(value));
  return { extreme, names: rows.filter(row => value(row) === extreme).map(row => BOROUGHS[row.boroughIndex]).join(" and ") };
}

export function answerText(intent, stats, selected) {
  if (!selected.requests) return "There are no matching requests for these filters.";
  if (intent.metric === "max") {
    if (selected.maxMinutes === null) return "No complaints in this selection had a recorded closure.";
    const atMax = stats.filter(row => row.boroughIndex >= 0 && row.maxMinutes === selected.maxMinutes);
    const borough = intent.borough === "all" && atMax.length ? " (" + atMax.map(row => BOROUGHS[row.boroughIndex]).join(", ") + ")" : "";
    return "The longest recorded time to close a complaint was " + duration(selected.maxMinutes) + borough + ".";
  }
  if (intent.metric === "compare") {
    const known = stats.filter(row => row.boroughIndex >= 0 && row.boroughIndex < 5 && row.requests > 0);
    if (!known.length) return "No complaints with a known borough match these dates.";
    const volume = leaders(known, row => row.requests, true);
    const closed = known.filter(row => row.medianMinutes !== null);
    const open = leaders(known, row => (row.requests - row.closed[2]) / row.requests, true);
    const volumes = "Most requests: " + volume.names + " (" + count(volume.extreme) + ").";
    const openText = " Highest share still open at day seven: " + open.names + " (" + pct(open.extreme, 1) + ").";
    if (!closed.length) return volumes + openText;
    const slow = leaders(closed, row => row.medianMinutes, true);
    const fast = leaders(closed, row => row.medianMinutes, false);
    const medians = slow.extreme === fast.extreme ? " Median closure time: " + hours(slow.extreme) + " (" + slow.names + ")."
      : " Longest median closure: " + slow.names + " (" + hours(slow.extreme) + "). Shortest: " + fast.names + " (" + hours(fast.extreme) + ").";
    return volumes + medians + openText;
  }
  const open = selected.requests - selected.closed[2];
  return {
    overview: count(selected.closed.at(-1)) + " of " + count(selected.requests) + " requests had a recorded closure within 30 days.",
    volume: count(selected.requests) + " requests were opened in the selected area and dates.",
    median: selected.medianMinutes === null ? "No closures were recorded within 30 days." : "Median recorded closure time was " + hours(selected.medianMinutes) + " among " + count(selected.closed.at(-1)) + " requests closed within 30 days.",
    open7: count(open) + " of " + count(selected.requests) + " requests (" + pct(open, selected.requests) + ") had no recorded closure by day seven.",
  }[intent.metric];
}
