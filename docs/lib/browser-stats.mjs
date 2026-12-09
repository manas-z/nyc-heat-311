import { CHECKPOINTS, dateIndex, validateIntent } from "./domain.mjs";

export function browserStats(rows, value) {
  const intent = validateIntent(value);
  if (!intent) throw Error("Invalid analysis filters.");
  const start = dateIndex(intent.start);
  const end = dateIndex(intent.end);
  const totals = new Map();
  function record(index, minutes, count) {
    if (!totals.has(index)) totals.set(index, { requests: 0, closed: CHECKPOINTS.map(() => 0), histogram: new Map(), maxMinutes: null });
    const bucket = totals.get(index);
    bucket.requests += count;
    if (minutes === -1) return;
    bucket.maxMinutes = Math.max(minutes, bucket.maxMinutes ?? 0);
    if (minutes <= CHECKPOINTS.at(-1) * 1440) bucket.histogram.set(minutes, (bucket.histogram.get(minutes) ?? 0) + count);
    for (const [i, day] of CHECKPOINTS.entries()) {
      if (minutes <= day * 1440) bucket.closed[i] += count;
    }
  }
  for (const [day, borough, minutes, count] of rows) {
    if (day < start) continue;
    if (day > end) break;
    record(borough, minutes, count);
    record(-1, minutes, count);
  }
  return [...totals.entries()].sort(([a], [b]) => a - b).map(([boroughIndex, { requests, closed, histogram, maxMinutes }]) => {
    const halfLeft = Math.floor((closed.at(-1) + 1) / 2);
    const halfRight = Math.floor((closed.at(-1) + 2) / 2);
    let cumulative = 0, left = null, medianMinutes = null;
    for (const [minutes, count] of [...histogram.entries()].sort(([a], [b]) => a - b)) {
      cumulative += count;
      if (left === null && cumulative >= halfLeft) left = minutes;
      if (cumulative >= halfRight) {
        medianMinutes = (left + minutes) / 2;
        break;
      }
    }
    return { boroughIndex, requests, closed, medianMinutes, maxMinutes };
  });
}
