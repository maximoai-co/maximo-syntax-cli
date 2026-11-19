// Budget guard for live benchmark runs against the Maximo API.
//
// Sits between the CLI and api.maximoai.co:
//  - one upstream request at a time (a second one waits for the first to finish);
//  - every stream is read to the end, never cut (a cut run keeps billing);
//  - cost is added up from the usage the API reports, at the model's list price;
//  - before each request it checks spent + this request's worst case against the
//    cap, and refuses with an error (no upstream call) if it would go over.
//
// Usage: node guard-proxy.mjs --cap 4.00 --log spend.jsonl [--port 8899]
// The API key comes from MAXIMO_API_KEY or ~/.maximo.json (maximoApiKey).
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { countTokens } from "../lib/tokens.mjs";

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith("--")) args[a.slice(2)] = process.argv[++i];
}
const CAP = Number(args.cap ?? 4);
const PORT = Number(args.port ?? 8899);
const LOG = args.log ?? "spend.jsonl";
const UPSTREAM = args.upstream ?? "https://api.maximoai.co";
// Atlas 1.5 list price per million tokens (no promotional discount assumed).
const PRICE = { input: 0.2, cached: 0.03, output: 1.0 };
// Worst case assumed for one reply when checking the cap (max_tokens is not
// enforced upstream, so this is a margin, not a limit).
const WORST_OUTPUT_TOKENS = 60_000;

const key = process.env.MAXIMO_API_KEY ?? JSON.parse(fs.readFileSync(path.join(os.homedir(), ".maximo.json"), "utf8")).maximoApiKey;
if (!key) throw new Error("No Maximo API key");

let spent = 0;
let requests = 0;
if (fs.existsSync(LOG)) {
  for (const line of fs.readFileSync(LOG, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const r = JSON.parse(line);
    spent += r.cost ?? 0;
    requests++;
  }
}

const cost = (u) => {
  const cached = u.prompt_tokens_details?.cached_tokens ?? u.cached_tokens ?? 0;
  const fresh = Math.max(0, (u.prompt_tokens ?? 0) - cached);
  return (fresh * PRICE.input + cached * PRICE.cached + (u.completion_tokens ?? 0) * PRICE.output) / 1e6;
};

let chain = Promise.resolve();
const serial = (fn) => {
  const run = chain.then(fn, fn);
  chain = run.catch(() => {});
  return run;
};

async function forward(req, res, body) {
  const label = req.headers["x-bench-label"] ?? "";
  let parsed = null;
  try {
    parsed = JSON.parse(body);
  } catch {}
  const isChat = req.method === "POST" && /\/chat\/completions/.test(req.url) && parsed;
  if (isChat) {
    const promptEst = countTokens(JSON.stringify(parsed.messages ?? []) + JSON.stringify(parsed.tools ?? []));
    const worst = (promptEst * PRICE.input + WORST_OUTPUT_TOKENS * PRICE.output) / 1e6;
    if (spent + worst > CAP) {
      res.writeHead(402, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: `bench budget guard: $${spent.toFixed(4)} spent, this request could add $${worst.toFixed(4)}, cap $${CAP}` } }));
      console.log(`REFUSED ${label} spent=$${spent.toFixed(4)} worst=$${worst.toFixed(4)}`);
      return;
    }
    parsed.stream_options = { ...(parsed.stream_options ?? {}), include_usage: true };
    body = JSON.stringify(parsed);
  }
  const t0 = Date.now();
  let received = "";
  try {
    return await relay(req, res, body, parsed, isChat, label, t0, (chunk) => (received += chunk));
  } catch (e) {
    // The upstream dropped the connection or cut the stream. Maximo still logs
    // (and may bill) such a request, so charge the whole prompt as uncached
    // input plus what arrived (at least 2,000 output tokens), and keep it in
    // the log so the cap stays safe.
    if (isChat) {
      const promptEst = countTokens(JSON.stringify(parsed.messages ?? []) + JSON.stringify(parsed.tools ?? []));
      const c = (promptEst * PRICE.input + Math.max(2000, countTokens(received)) * PRICE.output) / 1e6;
      spent += c;
      requests++;
      const row = { t: new Date().toISOString(), label, status: "error", error: String(e.message).slice(0, 120), ms: Date.now() - t0, model: parsed.model, usage: null, cost: c, spent };
      fs.appendFileSync(LOG, JSON.stringify(row) + "\n");
      console.log(`${label} #${requests} error (${row.error}) ${row.ms}ms charged $${c.toFixed(5)} total=$${spent.toFixed(4)}`);
    }
    throw e;
  }
}

async function relay(req, res, body, parsed, isChat, label, t0, onText) {
  const up = await fetch(UPSTREAM + req.url, {
    method: req.method,
    headers: { "content-type": "application/json", authorization: `Bearer ${key}`, accept: req.headers.accept ?? "*/*" },
    body: req.method === "GET" || req.method === "HEAD" ? undefined : body,
  });
  const headers = {};
  up.headers.forEach((v, k) => {
    if (!["content-encoding", "content-length", "transfer-encoding", "connection"].includes(k)) headers[k] = v;
  });
  res.writeHead(up.status, headers);
  let usage = null;
  let text = "";
  let clientGone = false;
  res.on("close", () => (clientGone = true));
  const reader = up.body?.getReader();
  const dec = new TextDecoder();
  // Read to the end even if the client goes away: the run bills either way.
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = dec.decode(value, { stream: true });
    text += chunk;
    onText(chunk);
    if (!clientGone) res.write(value);
  }
  if (!clientGone) res.end();
  if (isChat) {
    for (const m of text.matchAll(/"usage"\s*:\s*(\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\})/g)) {
      try {
        usage = JSON.parse(m[1]);
      } catch {}
    }
    let c = usage ? cost(usage) : null;
    if (c === null) {
      // No usage reported: charge a pessimistic estimate.
      const promptEst = countTokens(JSON.stringify(parsed.messages ?? []) + JSON.stringify(parsed.tools ?? []));
      c = (promptEst * PRICE.input + countTokens(text) * PRICE.output) / 1e6;
    }
    spent += c;
    requests++;
    const row = { t: new Date().toISOString(), label, status: up.status, ms: Date.now() - t0, model: parsed.model, usage, cost: c, spent };
    fs.appendFileSync(LOG, JSON.stringify(row) + "\n");
    console.log(`${label} #${requests} ${up.status} ${row.ms}ms in=${usage?.prompt_tokens ?? "?"} cached=${usage?.prompt_tokens_details?.cached_tokens ?? 0} out=${usage?.completion_tokens ?? "?"} $${c.toFixed(5)} total=$${spent.toFixed(4)}`);
  }
}

http
  .createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      serial(() => forward(req, res, body)).catch((e) => {
        console.log("proxy error", e.message);
        if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: `proxy: ${e.message}` } }));
      });
    });
  })
  .listen(PORT, "127.0.0.1", () => console.log(`guard on http://127.0.0.1:${PORT} cap=$${CAP} spent=$${spent.toFixed(4)}`));
