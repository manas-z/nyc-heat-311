import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { once } from "node:events";
import assert from "node:assert/strict";
import test from "node:test";
import { dateIndex, defaultIntent, validateIntent } from "../docs/lib/domain.mjs";
import { parseQuestion } from "../docs/lib/questions.mjs";
import { browserStats } from "../docs/lib/browser-stats.mjs";
import { answerText } from "../docs/lib/answers.mjs";
import { openDatabase } from "../lib/sql.mjs";
import { localEpoch, normalizeRow } from "../scripts/refresh.mjs";
import { createApp } from "../server.mjs";

const fixture = [
  [0, 0, -1, 1], [0, 0, 0, 1], [0, 0, 1440, 2],
  [0, 0, 10080, 1], [0, 0, 10081, 1], [0, 1, 43200, 2],
  [0, 5, -1, 1], [1, 1, 1, 1], [1, 1, 43201, 1],
];
const snapshot = JSON.parse(await readFile(new URL("../docs/snapshot.json", import.meta.url), "utf8"));
const pick = (values, index) => values.find(item => item.boroughIndex === index);

test("validation keeps the analysis within the winter slice", () => {
  assert.deepEqual(validateIntent(defaultIntent), defaultIntent);
  for (const values of [
    { borough: "New Jersey" }, { metric: "mean" }, { start: "2026-02-30" },
    { end: "2026-03-01" }, { start: "2026-02-11", end: "2026-02-10" },
    { metric: "compare", borough: "Bronx" },
  ]) assert.equal(validateIntent({ ...defaultIntent, ...values }), null);
});

test("rules interpret the demonstrated question and reject unsupported work", () => {
  assert.deepEqual(parseQuestion("How many heat complaints in the Bronx were still open after 7 days in January?"),
    { borough: "Bronx", start: "2026-01-01", end: "2026-01-31", metric: "open7" });
  assert.deepEqual(parseQuestion("longest time it took to close a complaint"), { ...defaultIntent, metric: "max" });
  assert.deepEqual(parseQuestion("What was the maximum closure time in Queens in February?"),
    { borough: "Queens", start: "2026-02-01", end: "2026-02-28", metric: "max" });
  for (const question of [
    "What is the weather tomorrow?", "How many noise complaints in Queens?", "Show my address.",
    "How many Bronx heat complaints are open today?", "What was the average time to closure?",
    "Count heat complaints on 2026-02-30.", "Drop table counts.",
  ]) assert.equal(parseQuestion(question), null);
});

test("ETL uses elapsed NYC time across the spring DST change", () => {
  assert.equal(localEpoch("2026-01-01T00:00:00"), Date.parse("2026-01-01T05:00:00Z"));
  assert.equal(localEpoch("2026-03-08T03:10:00"), Date.parse("2026-03-08T07:10:00Z"));
  assert.equal(localEpoch("2026-03-08T02:10:00"), NaN);
  const record = { created_date: "2026-02-27T03:10:00", closed_date: "2026-03-08T03:10:00", borough: "QUEENS" };
  assert.deepEqual(normalizeRow(record), [dateIndex("2026-02-27"), 3, 9 * 1440 - 60]);
  assert.equal(normalizeRow({ ...record, closed_date: "2026-02-26T01:00:00" }), null);
  assert.deepEqual(normalizeRow({ ...record, closed_date: undefined, borough: "" }), [dateIndex("2026-02-27"), 5, -1]);
  const afterThirtyDays = normalizeRow({ ...record, closed_date: "2026-04-01T02:00:00" });
  assert.deepEqual(afterThirtyDays.slice(0, 2), [dateIndex("2026-02-27"), 3]);
  assert.ok(afterThirtyDays[2] > 43200);
});

test("SQL includes censored records in the day-seven denominator and weights the median", () => {
  const db = openDatabase(fixture);
  try {
    const result = db.analyze({ ...defaultIntent, end: "2025-12-01" });
    assert.deepEqual(pick(result, 0), { boroughIndex: 0, requests: 6, closed: [3, 3, 4, 5, 5], medianMinutes: 1440, maxMinutes: 10081 });
    assert.deepEqual(pick(result, -1), { boroughIndex: -1, requests: 9, closed: [3, 3, 4, 5, 7], medianMinutes: 10080, maxMinutes: 43200 });
    assert.equal(pick(result, 5).medianMinutes, null);
    assert.deepEqual(db.analyze({ ...defaultIntent, start: "2026-02-28" }), []);
  } finally { db.close(); }
});

test("longest answers count late closures, omit open records, and state a duration and borough", () => {
  const intent = { ...defaultIntent, metric: "max" };
  const result = browserStats(fixture, intent);
  const citywide = pick(result, -1);
  assert.equal(citywide.maxMinutes, 43201);
  assert.equal(pick(result, 1).closed.at(-1), 3);
  assert.equal(answerText(intent, result, citywide), "The longest recorded time to close a complaint was 30 days, 1 minute (Brooklyn).");
  assert.match(answerText({ ...intent, metric: "compare" }, result, citywide), /Most requests: Bronx \(6\)/);
  assert.equal(answerText({ ...intent, borough: "Bronx" }, result, { requests: 1, maxMinutes: null }), "No complaints in this selection had a recorded closure.");
});

test("checksummed snapshot and browser metrics agree with SQLite across date scopes", () => {
  assert.equal(snapshot.metadata.schemaVersion, 2);
  assert.equal(createHash("sha256").update(JSON.stringify(snapshot.rows)).digest("hex"), snapshot.metadata.sha256Rows);
  assert.equal(snapshot.rows.reduce((sum, row) => sum + row[3], 0), snapshot.metadata.total);
  assert.equal(snapshot.metadata.sourceCount, snapshot.metadata.total + snapshot.metadata.excludedInvalid);
  const db = openDatabase(snapshot.rows);
  try {
    for (const filters of [defaultIntent, { start: "2026-01-01", end: "2026-01-31", borough: "Bronx" },
      { start: "2026-02-28", end: "2026-02-28", borough: "Queens" },
      { start: "2025-12-27", end: "2026-02-13", borough: "Manhattan" }]) {
      const intent = { ...defaultIntent, ...filters };
      assert.deepEqual(browserStats(snapshot.rows, intent), db.analyze(intent));
    }
    assert.equal(pick(db.analyze(defaultIntent), -1).requests, snapshot.metadata.total);
  } finally { db.close(); }
});

test("HTTP routes return typed cohorts and never treat questions as SQL", async t => {
  const server = await createApp({ snapshot: { rows: fixture, metadata: {} }, allowModel: false });
  server.listen(0, "127.0.0.1");
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  const ask = body => fetch(origin + "/api/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body });
  const stats = await (await fetch(origin + "/api/stats")).json();
  assert.equal(pick(stats.stats, -1).requests, 11);
  assert.equal((await fetch(origin + "/api/stats?borough=abc")).status, 400);
  assert.equal((await fetch(origin + "/.git/config")).status, 404);
  assert.equal((await ask("{")).status, 400);
  assert.equal((await ask(JSON.stringify({ question: "x".repeat(4500) }))).status, 413);
  assert.equal((await ask(JSON.stringify({ question: "Drop table counts." }))).status, 422);
  const answer = await (await ask(JSON.stringify({ question: "How many Bronx heat complaints were still open after 7 days?", model: true }))).json();
  assert.equal(answer.mode, "rules-sqlite");
  assert.equal(answer.intent.metric, "open7");
  assert.equal(answer.intent.borough, "Bronx");
  assert.equal(pick(answer.stats, 0).requests - pick(answer.stats, 0).closed[2], 2);
  const maximum = await (await ask(JSON.stringify({ question: "longest time it took to close a complaint" }))).json();
  assert.equal(maximum.intent.metric, "max");
  assert.equal(pick(maximum.stats, -1).maxMinutes, 43201);
});
