import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultIntent, validateIntent } from "./docs/lib/domain.mjs";
import { parseQuestion, unsupportedMessage } from "./docs/lib/questions.mjs";
import { modelIntent, ModelUnavailable } from "./lib/ollama.mjs";
import { openDatabase } from "./lib/sql.mjs";

const staticFiles = new Map([
  ["/", "index.html"], ["/index.html", "index.html"], ["/app.mjs", "app.mjs"], ["/style.css", "style.css"],
  ["/favicon.svg", "favicon.svg"], ["/snapshot.json", "snapshot.json"],
  ...["domain.mjs", "questions.mjs", "browser-stats.mjs", "answers.mjs"].map(file => ["/lib/" + file, "lib/" + file]),
]);
const mime = { html: "text/html", mjs: "text/javascript", css: "text/css", svg: "image/svg+xml", json: "application/json" };

function respond(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}

async function readBody(req) {
  if (!req.headers["content-type"]?.startsWith("application/json")) return { error: "Use application/json.", status: 415 };
  req.setEncoding("utf8");
  let text = "";
  for await (const part of req) {
    text += part;
    if (Buffer.byteLength(text) > 4096) return { error: "Request is too large.", status: 413 };
  }
  try { return { body: JSON.parse(text) }; } catch { return { error: "Invalid JSON.", status: 400 }; }
}

export async function createApp({ snapshot, allowModel = process.env.HEAT_ENABLE_LLM === "1" } = {}) {
  const dataset = snapshot ?? JSON.parse(await readFile(new URL("./docs/snapshot.json", import.meta.url), "utf8"));
  const database = openDatabase(dataset.rows);
  let running = false;
  const server = createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    const url = new URL(req.url, "http://localhost");
    if (req.method === "GET" && url.pathname === "/api/status") {
      return respond(res, 200, { modelEnabled: allowModel, metadata: dataset.metadata });
    }
    if (req.method === "GET" && url.pathname === "/api/stats") {
      const provided = Object.fromEntries(url.searchParams);
      const intent = validateIntent({ ...defaultIntent, ...provided });
      if (!intent) return respond(res, 400, { error: "Invalid borough, metric, or date range." });
      return respond(res, 200, { intent, stats: database.analyze(intent), mode: "sqlite" });
    }
    if (req.method === "POST" && url.pathname === "/api/ask") {
      const input = await readBody(req);
      if (input.error) return respond(res, input.status, { error: input.error });
      const question = typeof input.body?.question === "string" ? input.body.question.trim() : "";
      if (question.length < 3 || question.length > 420) return respond(res, 400, { error: "Use a question between 3 and 420 characters." });
      const useModel = allowModel && input.body.model === true;
      if (useModel && running) return respond(res, 429, { error: "Another local AI query is running." });
      let mode = useModel ? "ollama-sqlite" : "rules-sqlite";
      let message;
      if (useModel) running = true;
      try {
        let intent;
        try {
          intent = useModel ? await modelIntent(question) : parseQuestion(question);
        } catch (error) {
          if (!(error instanceof ModelUnavailable)) throw error;
          intent = parseQuestion(question);
          mode = "rules-sqlite";
          message = "The local model was unavailable, so the app used the built-in question parser.";
        }
        if (!intent) return respond(res, 422, { error: unsupportedMessage });
        return respond(res, 200, { intent, stats: database.analyze(intent), mode, message });
      } catch {
        return respond(res, 500, { error: "Could not complete the analysis." });
      } finally {
        if (useModel) running = false;
      }
    }
    const file = staticFiles.get(url.pathname);
    if (req.method === "GET" && file) {
      try {
        const content = await readFile(new URL("./docs/" + file, import.meta.url));
        res.writeHead(200, { "Content-Type": mime[file.split(".").at(-1)] + "; charset=utf-8" });
        return res.end(content);
      } catch {
        return respond(res, 404, { error: "File not found." });
      }
    }
    return respond(res, 404, { error: "Route not found." });
  });
  server.on("close", () => database.close());
  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const server = await createApp();
  const port = Number(process.env.PORT || 4180);
  server.listen(port, "127.0.0.1", () => console.log("NYC Heat 311 running at http://127.0.0.1:" + port));
}
