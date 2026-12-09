import { mkdir, rename, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { BOROUGHS, DAY_MS, END, START, dateIndex, isoDate } from "../docs/lib/domain.mjs";

const ENDPOINT = "https://data.cityofnewyork.us/resource/erm2-nwe9.json";
const COHORT = "agency='HPD' AND upper(complaint_type)='HEAT/HOT WATER'";
const LIMIT = 15000;
const MINUTES_30D = 30 * 1440;
const timezone = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

export function localEpoch(text) {
  if (typeof text !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?$/.test(text)) return NaN;
  const wall = Date.parse(text + "Z");
  if (!Number.isFinite(wall)) return NaN;
  let utc = wall + 5 * 3600000;
  // Convert Socrata floating NYC timestamps to instants, including spring DST.
  for (let attempt = 0; attempt < 2; attempt++) {
    const values = Object.fromEntries(timezone.formatToParts(utc).map(part => [part.type, part.value]));
    const formatted = values.year + "-" + values.month + "-" + values.day + "T" + values.hour + ":" + values.minute + ":" + values.second;
    const candidate = wall - (Date.parse(formatted + "Z") - Math.floor(utc / 1000) * 1000);
    if (candidate === utc) return utc;
    utc = candidate;
  }
  const values = Object.fromEntries(timezone.formatToParts(utc).map(part => [part.type, part.value]));
  return values.hour === text.slice(11, 13) ? utc : NaN;
}

async function socrata(params) {
  const url = new URL(ENDPOINT);
  url.search = new URLSearchParams(params);
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(60000), headers: { accept: "application/json" } });
      if (response.ok) return response.json();
      if (response.status < 500 && response.status !== 429) throw Object.assign(new Error("NYC Open Data returned HTTP " + response.status), { permanent: true });
      throw new Error("Transient NYC Open Data error " + response.status);
    } catch (error) {
      if (error.permanent || attempt === 2) throw error;
      await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)));
    }
  }
}

const where = (start, stop) => COHORT + " AND created_date >= '" + start + "T00:00:00' AND created_date < '" + stop + "T00:00:00'";
async function fetchRange(start, stop) {
  const rows = [];
  let after;
  for (;;) {
    const batch = await socrata({
      $select: "unique_key,created_date,closed_date,borough",
      $where: where(start, stop) + (after ? " AND unique_key > '" + after + "'" : ""),
      $order: "unique_key ASC", $limit: String(LIMIT),
    });
    if (!Array.isArray(batch) || batch.some(row => !/^\d+$/.test(row.unique_key))) throw Error("Invalid row or ID received.");
    rows.push(...batch);
    if (batch.length < LIMIT) break;
    const next = batch.at(-1).unique_key;
    if (next === after) throw Error("The API returned a duplicate page cursor.");
    after = next;
  }
  console.log(start + " → " + stop + ": " + rows.length + " rows");
  return rows;
}

export function normalizeRow(row) {
  const day = dateIndex(row.created_date?.slice(0, 10));
  if (!Number.isInteger(day) || day < 0 || day > dateIndex(END)) throw Error("Created date outside the requested cohort.");
  const created = localEpoch(row.created_date);
  const closed = row.closed_date ? localEpoch(row.closed_date) : null;
  if (!Number.isFinite(created) || (closed !== null && (!Number.isFinite(closed) || closed < created))) return null;
  const minutes = closed === null ? -1 : Math.ceil((closed - created) / 60000);
  let borough = BOROUGHS.findIndex(label => label.toUpperCase() === row.borough?.toUpperCase());
  if (borough === -1) borough = BOROUGHS.length - 1;
  return [day, borough, minutes > MINUTES_30D ? -1 : minutes];
}

async function main() {
  const stop = isoDate(dateIndex(END) + 1);
  const count = Number((await socrata({ $select: "count(*) as n", $where: where(START, stop) }))[0].n);
  if (!Number.isSafeInteger(count) || count < 1) throw Error("Invalid source count.");
  const ranges = [];
  for (let offset = 0; offset < dateIndex(stop); offset += 10) ranges.push([isoDate(offset), isoDate(Math.min(dateIndex(stop), offset + 10))]);
  const seen = new Set();
  const counts = new Map();
  let invalid = 0;
  for (let i = 0; i < ranges.length; i += 3) {
    for (const batch of await Promise.all(ranges.slice(i, i + 3).map(range => fetchRange(...range)))) {
      for (const row of batch) {
        if (seen.has(row.unique_key)) throw Error("Duplicate request ID; discard partial download.");
        seen.add(row.unique_key);
        const key = normalizeRow(row)?.join(",");
        if (key === undefined) invalid++;
        else counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
  }
  if (seen.size !== count) throw Error("Source count changed or data is incomplete: expected " + count + ", retrieved " + seen.size);
  const rows = [...counts.entries()].map(([key, n]) => [...key.split(",").map(Number), n])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  const compact = JSON.stringify(rows);
  const snapshot = {
    metadata: { start: START, end: END, sourceCount: count, excludedInvalid: invalid, total: count - invalid,
      extractedAt: new Date().toISOString(), sha256Rows: createHash("sha256").update(compact).digest("hex"),
      format: ["dayOffsetFromStart", "boroughIndex", "closureMinutesOrMinusOne", "requestCount"] },
    rows,
  };
  const directory = new URL("../.local/", import.meta.url);
  await mkdir(directory, { recursive: true });
  const staged = new URL("snapshot.json.tmp", directory);
  await writeFile(staged, JSON.stringify(snapshot) + "\n");
  await rename(staged, new URL("../docs/snapshot.json", import.meta.url));
  console.log(JSON.stringify(snapshot.metadata, null, 2));
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("/scripts/refresh.mjs")) await main();
