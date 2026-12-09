import { BOROUGHS, END, START, validateIntent } from "./domain.mjs";

const months = [
  { pattern: /\b(?:december|dec)\b/i, start: "2025-12-01", end: "2025-12-31", year: 2025 },
  { pattern: /\b(?:january|jan)\b/i, start: "2026-01-01", end: "2026-01-31", year: 2026 },
  { pattern: /\b(?:february|feb)\b/i, start: "2026-02-01", end: "2026-02-28", year: 2026 },
];
const unrelated = /\b(?:rats?|rodents?|trash|noise|potholes?|mold|electrical outages?|power outages?|water leaks?|hotline|phone numbers?|addresses?|landlord names?|resolved|repaired|fixed|neighborhoods?|zip codes?|tomorrow|prediction|predict|forecast|weather|temperature|first response|open now|currently open|still open today|did you|delete|ignore|execute|arbitrary|per building)\b/i;
const areaPattern = /\b(?:bronx|brooklyn|manhattan|queens|staten island)\b/gi;
const otherMonths = /\b(?:mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?)\b/i;
export const unsupportedMessage = "Try a question about heat complaint volume, median or longest recorded closure, or the share still open at day 7, within Dec 2025–Feb 2026.";
export const outsideTopic = text => unrelated.test(text);
export function asksLongestClosure(text) {
  if (/\b(?:median|typical|average|mean|compare|which borough|across boroughs|still open|remains open)\b/i.test(text)) return false;
  return /\b(?:longest|maximum|max|slowest)\b.*\b(?:clos(?:e|ed|ure|ing)|complaint\s+took)\b|\b(?:closure|closing)\s+time\b.*\b(?:longest|maximum|max|slowest)\b/i.test(text);
}

export function namedBoroughs(text) {
  const names = [...new Set([...text.matchAll(areaPattern)].map(match => match[0].toLowerCase()))];
  return names.map(name => BOROUGHS.find(label => label.toLowerCase() === name));
}

export function resolveDateRange(text) {
  if (otherMonths.test(text) || /\b(?:today|yesterday|this month|last month|last year|the past|last winter|current winter|first week|second week|last week|mid[- ])\b/i.test(text)) return null;
  const dates = text.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? [];
  const anyDates = text.match(/\b\d{4}-\d{1,2}(?:-\d{1,2})?\b/g) ?? [];
  const mentionedMonths = months.filter(month => month.pattern.test(text));
  const years = [...new Set((text.match(/\b20\d\d\b/g) ?? []).map(Number))];
  if (dates.length !== anyDates.length || dates.length > 2 || (dates.length === 1 && /\b(?:from|since|between|until|through|before|after)\s+\d{4}-/i.test(text))) return null;
  if (years.some(year => year !== 2025 && year !== 2026)) return null;
  if (!dates.length && years.length === 1 && !mentionedMonths.length) return null;
  if (!dates.length && mentionedMonths.length === 1 && years.length && !years.includes(mentionedMonths[0].year)) return null;
  if (mentionedMonths.length && /\b(?:dec(?:ember)?|jan(?:uary)?|feb(?:ruary)?)\.?\s+(?:0?[1-9]|[12][0-9]|3[01])(?:st|nd|rd|th)?\b/i.test(text)) return null;
  const bounds = { start: dates[0] ?? mentionedMonths[0]?.start ?? START, end: dates.at(-1) ?? mentionedMonths.at(-1)?.end ?? END };
  return validateIntent({ ...bounds, borough: "all", metric: "overview" }) ? bounds : null;
}

export function parseQuestion(question) {
  const text = question?.trim();
  if (!text || outsideTopic(text)) return null;
  const range = resolveDateRange(text);
  const names = namedBoroughs(text);
  if (!range || names.length > 1) return null;
  const borough = names[0] ?? "all";
  const comparison = /\b(?:compare|difference|most|least|largest|smallest|highest|lowest|longest|shortest|fastest|slowest|rank)\b|\bacross\s+(?:all\s+)?boroughs\b/i.test(text);
  const open7 = /\b(?:still open|remained open|not closed|unclosed|not yet closed|open after|open at|without a (?:recorded )?closure|did not close|didn't close|had not been marked closed|lacked a closure record)\b/i.test(text);
  const hasSeven = /\b(?:7|seven)\s*(?:-| )?\s*days?\b|\b(?:a|one|1)\s+week\b|\bday\s*(?:7|seven)\b/i.test(text);
  const time = /\b(?:median|typical|how long|how quickly|time to (?:close|closure)|time until closure|closure time)\b/i.test(text);
  const volume = /\b(?:how many|volume|count|number of)\b/i.test(text);
  const overview = /\b(?:summarize|summary|overview|show me|report on)\b/i.test(text) && /\b(?:heat|hot water|complaints?)\b/i.test(text);
  if (borough === "all" && !/\b(?:heat|hot water|complaints?|requests?|close|closure|closed|boroughs?|citywide)\b/i.test(text)) return null;
  if (/\b(?:average|mean|percentile|day 30|after 30|after two weeks)\b/i.test(text) || (open7 && !hasSeven)) return null;
  const metric = asksLongestClosure(text) ? "max" : comparison && borough === "all" ? "compare" : open7 && hasSeven ? "open7" : time ? "median" : volume ? "volume" : overview ? "overview" : null;
  if (!metric) return null;
  return validateIntent({ ...range, borough, metric });
}
