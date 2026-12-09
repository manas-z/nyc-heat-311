import { readFile, mkdir, writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { parseQuestion } from "../docs/lib/questions.mjs";
import { openDatabase } from "../lib/sql.mjs";
import { modelIntent, model } from "../lib/ollama.mjs";

const online = process.argv.includes("--llm");
const cases = JSON.parse(await readFile(new URL("../eval/questions.json", import.meta.url)));
const { rows } = JSON.parse(await readFile(new URL("../docs/snapshot.json", import.meta.url)));
const db = openDatabase(rows);
const same = (left, right) => !left || !right ? left === right : Object.keys(right).every(key => left[key] === right[key]);
const runs = [];
try {
  for (const [name, engine] of [["rules", parseQuestion], ...(online ? [[model, modelIntent]] : [])]) {
    const output = [];
    for (const entry of cases) {
      const start = performance.now();
      let actual = null;
      let error = null;
      try {
        actual = await engine(entry.question);
        if (actual) db.analyze(actual);
      } catch (err) { error = err.message; }
      output.push({ id: entry.id, supported: Boolean(entry.expected), actual, expected: entry.expected, pass: !error && same(actual, entry.expected), error, ms: Math.round(performance.now() - start) });
    }
    const supported = output.filter(row => row.supported);
    const unsupported = output.filter(row => !row.supported);
    const latencies = output.map(row => row.ms).sort((a, b) => a - b);
    const summary = {
      engine: name, exactSupported: supported.filter(row => row.pass).length, totalSupported: supported.length,
      rejectedUnsupported: unsupported.filter(row => row.pass).length, totalUnsupported: unsupported.length,
      errors: output.filter(row => row.error).length, p95Ms: latencies[Math.ceil(latencies.length * 0.95) - 1],
    };
    runs.push({ summary, output });
    console.log(JSON.stringify(summary));
  }
} finally {
  db.close();
}
const location = new URL(process.argv.includes("--publish") ? "../eval/" : "../.local/", import.meta.url);
await mkdir(location, { recursive: true });
await writeFile(new URL("results.json", location), JSON.stringify(runs, null, 2) + "\n");
if (runs.some(run => run.summary.errors)) process.exitCode = 1;
