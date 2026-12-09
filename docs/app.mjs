import { BOROUGHS, CHECKPOINTS, defaultIntent, validateIntent } from "./lib/domain.mjs";
import { parseQuestion, unsupportedMessage } from "./lib/questions.mjs";
import { browserStats } from "./lib/browser-stats.mjs";

const $ = id => document.getElementById(id);
function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
const thousands = new Intl.NumberFormat("en-US");
const count = value => thousands.format(value);
const pct = (n, denominator) => denominator ? (100 * n / denominator).toFixed(1) + "%" : "—";
const hours = minutes => minutes === null ? "—" : (minutes / 60).toFixed(1) + " hrs";
const dates = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
const displayDate = value => dates.format(new Date(value));
const modes = { browser: "BROWSER SNAPSHOT", "browser-rules": "QUESTION PARSER · BROWSER", sqlite: "SQLITE", "rules-sqlite": "QUESTION PARSER · SQLITE", "ollama-sqlite": "LOCAL AI · SQLITE" };
const zero = { requests: 0, closed: [0, 0, 0, 0, 0], medianMinutes: null };

function card(label, number, detail, active) {
  const el = node("article", undefined, "card" + (active ? " accent" : ""));
  el.append(node("span", label), node("strong", number), node("small", detail));
  return el;
}

function drawCurve(stats) {
  $("curve").replaceChildren();
  for (const [i, day] of CHECKPOINTS.entries()) {
    const row = node("div", undefined, "bar-row");
    const value = pct(stats.closed[i], stats.requests);
    const track = node("div", undefined, "bar-track");
    track.setAttribute("aria-hidden", "true");
    const bar = node("div", undefined, "bar");
    bar.style.width = stats.requests ? value : "0";
    track.append(bar);
    row.append(node("span", "Day " + day), track, node("span", value, "bar-label"));
    $("curve").append(row);
  }
}

function drawTable(stats, active) {
  const wrap = node("div", undefined, "table-wrap");
  const table = node("table");
  const head = table.createTHead().insertRow();
  for (const label of ["Borough", "Requests", "Median", "Open day 7"]) {
    const th = node("th", label);
    th.scope = "col";
    head.append(th);
  }
  const body = table.createTBody();
  for (const [index, name] of BOROUGHS.slice(0, 5).entries()) {
    const info = stats.find(item => item.boroughIndex === index) ?? zero;
    const row = body.insertRow();
    if (active === name) row.className = "active";
    const th = node("th", name);
    th.scope = "row";
    row.append(th);
    for (const value of [count(info.requests), hours(info.medianMinutes), pct(info.requests - info.closed[2], info.requests)]) row.insertCell().textContent = value;
  }
  wrap.append(table);
  $("comparison").replaceChildren(wrap);
}

function render({ intent, stats, mode, message }) {
  $("results").hidden = false;
  $("period").textContent = displayDate(intent.start) + " – " + displayDate(intent.end);
  const title = intent.borough === "all" ? "All NYC" : intent.borough;
  $("results-title").textContent = title;
  $("mode").textContent = modes[mode];
  $("borough").value = intent.borough;
  $("start-date").value = intent.start;
  $("end-date").value = intent.end;
  $("feedback").textContent = message ?? "";
  const selected = stats.find(item => item.boroughIndex === (intent.borough === "all" ? -1 : BOROUGHS.indexOf(intent.borough))) ?? zero;
  const open = selected.requests - selected.closed[2];
  const summary = selected.requests ? {
    overview: count(selected.closed.at(-1)) + " of " + count(selected.requests) + " requests had a recorded closure within 30 days.",
    volume: count(selected.requests) + " requests were opened in this borough and date selection.",
    median: selected.medianMinutes === null ? "No closures were recorded within 30 days." : "Median recorded closure time was " + hours(selected.medianMinutes) + " among " + count(selected.closed.at(-1)) + " requests closed within 30 days.",
    open7: count(open) + " of " + count(selected.requests) + " requests (" + pct(open, selected.requests) + ") had no recorded closure by day seven.",
    compare: "Use the borough table to compare complaint volume, median recorded closure time, and the share open at day seven.",
  }[intent.metric] : "There are no matching requests for these filters.";
  $("answer").textContent = summary;
  $("cards").replaceChildren(
    card("Requests", count(selected.requests), "Opened in selected dates", intent.metric === "volume"),
    card("Median time to recorded closure", hours(selected.medianMinutes), "Among closures within 30 days", intent.metric === "median"),
    card("Still open at day 7", pct(open, selected.requests), count(open) + " requests", intent.metric === "open7" || intent.metric === "overview"),
  );
  drawCurve(selected);
  drawTable(stats, intent.borough);
  const url = new URL(location.href);
  for (const [key, value] of Object.entries(intent)) {
    if (value === defaultIntent[key]) url.searchParams.delete(key);
    else url.searchParams.set(key, value);
  }
  history.replaceState(null, "", url);
}

async function main() {
  const [snapshot, api] = await Promise.all([
    fetch("./snapshot.json").then(response => { if (!response.ok) throw Error("The data snapshot could not be loaded."); return response.json(); }),
    (["127.0.0.1", "localhost"].includes(location.hostname) ? fetch("./api/status").then(r => r.ok ? r.json() : null).catch(() => null) : null),
  ]);
  const ask = $("ask");
  if (api?.modelEnabled) $("model-row").hidden = false;
  let revision = 0;

  async function getStats(intent, mode) {
    if (!api) return { stats: browserStats(snapshot.rows, intent), intent, mode };
    const response = await fetch("./api/stats?" + new URLSearchParams(intent));
    if (!response.ok) throw Error("Could not retrieve SQLite results.");
    return response.json();
  }
  async function update(work, pending) {
    const current = ++revision;
    ask.disabled = true;
    $("feedback").textContent = pending;
    try {
      const result = await work();
      if (current === revision) render(result);
    } catch (error) {
      if (current === revision) $("feedback").textContent = error.message;
    } finally {
      if (current === revision) ask.disabled = false;
    }
  }

  $("filter-form").addEventListener("submit", event => {
    event.preventDefault();
    const intent = validateIntent({ borough: $("borough").value, start: $("start-date").value, end: $("end-date").value, metric: "overview" });
    if (!intent) {
      ++revision;
      ask.disabled = false;
      $("feedback").textContent = "Choose an ordered date range within Dec 2025–Feb 2026.";
      return;
    }
    update(() => getStats(intent, "browser"), "Updating results…");
  });
  $("question-form").addEventListener("submit", event => {
    event.preventDefault();
    const question = $("question").value.trim();
    if (question.length < 3) {
      $("feedback").textContent = unsupportedMessage;
      return;
    }
    const useModel = $("model").checked;
    update(async () => {
      if (api) {
        const response = await fetch("./api/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question, model: useModel }) });
        const result = await response.json();
        if (!response.ok) throw Error(result.error);
        return result;
      }
      const intent = parseQuestion(question);
      if (!intent) throw Error(unsupportedMessage);
      return getStats(intent, "browser-rules");
    }, useModel ? "Interpreting the question with local AI…" : "Calculating your answer…");
  });
  for (const [label, text] of [
    ["Bronx after 7 days", "How many heat complaints in the Bronx were still open after 7 days in January?"],
    ["Typical closure time", "What was the median time to closure in Queens in February?"],
    ["Compare boroughs", "Compare heat complaints across all boroughs in December."],
  ]) {
    const button = node("button", label);
    button.type = "button";
    button.addEventListener("click", () => {
      $("question").value = text;
      $("question-form").requestSubmit();
    });
    $("examples").append(button);
  }
  const fromLink = validateIntent({ ...defaultIntent, ...Object.fromEntries(new URLSearchParams(location.search)) });
  await update(() => getStats(fromLink ?? defaultIntent, "browser"), "Loading the winter snapshot…");
}
main().catch(error => { $("feedback").textContent = error.message; });
