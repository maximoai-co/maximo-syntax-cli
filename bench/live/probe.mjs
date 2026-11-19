#!/usr/bin/env node
// Small paid probes through the budget guard, one request at a time, to measure
// how the provider caches and how reasoning effort changes output.
//
//   node live/probe.mjs --guard http://127.0.0.1:8899 --body <captured request.json> --plan cache|effort
//
// The body is a real request a CLI build sent (captured with a local fake
// model), so the probe sees exactly what the harness sends.
import fs from "node:fs";

const args = {};
for (let i = 2; i < process.argv.length; i++) if (process.argv[i].startsWith("--")) args[process.argv[i].slice(2)] = process.argv[++i];
const guard = args.guard ?? "http://127.0.0.1:8899";
const base = JSON.parse(fs.readFileSync(args.body, "utf8"));
const tag = `probe-${Date.now().toString(36)}`;

async function send(label, patch = {}) {
  const body = { ...base, ...patch, stream: true, stream_options: { include_usage: true } };
  const t0 = Date.now();
  const r = await fetch(`${guard}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-bench-label": label.split(" ")[0] },
    body: JSON.stringify(body),
  });
  // Read the whole stream: a cut stream keeps billing.
  const raw = await r.text();
  let firstTokenMs = null;
  let u = {};
  let content = "";
  const args = {};
  for (const line of raw.split("\n")) {
    if (!line.startsWith("data: ") || line.includes("[DONE]")) continue;
    let c;
    try {
      c = JSON.parse(line.slice(6));
    } catch {
      continue;
    }
    if (c.usage) u = c.usage;
    const d = c.choices?.[0]?.delta ?? {};
    if (d.content) content += d.content;
    for (const tc of d.tool_calls ?? []) {
      const a = (args[tc.index] ??= { name: "", args: "" });
      if (tc.function?.name) a.name += tc.function.name;
      if (tc.function?.arguments) a.args += tc.function.arguments;
    }
  }
  if (!r.ok) console.log(`${label}: HTTP ${r.status} ${raw.slice(0, 300)}`);
  const msg = { content };
  const calls = Object.values(args).map((c) => `${c.name}(${c.args.slice(0, 60)})`);
  const j = { usage: u };
  console.log(
    `${label.padEnd(34)} ${r.status} in=${u.prompt_tokens} cached=${u.prompt_tokens_details?.cached_tokens ?? 0} out=${u.completion_tokens}` +
      `${u.completion_tokens_details?.reasoning_tokens !== undefined ? ` reasoning=${u.completion_tokens_details.reasoning_tokens}` : ""} ${Date.now() - t0}ms` +
      ` → ${calls.join(", ") || JSON.stringify(String(msg.content ?? "").slice(0, 80))}`,
  );
  return j;
}

if (args.plan === "cache") {
  // A fresh nonce at the very start defeats any earlier cache entry, like the old fingerprint did.
  const nonce = (s) => ({ messages: [{ ...base.messages[0], content: `${s}\n${typeof base.messages[0].content === "string" ? base.messages[0].content : ""}` }, ...base.messages.slice(1)] });
  const n1 = `run ${tag}-a`;
  await send("A1 no key (cold)", nonce(n1));
  await send("A2 no key, same body", nonce(n1));
  await send("A3 no key, same body", nonce(n1));
  const n2 = `run ${tag}-b`;
  const key = { prompt_cache_key: `${tag}-key` };
  await send("B1 cache key (cold)", { ...nonce(n2), ...key });
  await send("B2 cache key, same body", { ...nonce(n2), ...key });
  await send("B3 cache key, same body", { ...nonce(n2), ...key });
} else if (args.plan === "seq") {
  // Replay a captured multi-request session (req-1.json, req-2.json, ...) in order,
  // without and then with a cache key, each series behind its own nonce.
  const dir = args.dir;
  const bodies = fs.readdirSync(dir).filter((f) => /^req-\d+\.json$/.test(f)).sort((a, b) => parseInt(a.slice(4)) - parseInt(b.slice(4))).map((f) => JSON.parse(fs.readFileSync(`${dir}/${f}`, "utf8")));
  for (const [series, extra] of [["S", {}], ["K", { prompt_cache_key: `${tag}-seq` }]]) {
    const n = `run ${tag}-${series}`;
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      const sys = b.messages[0];
      const patched = { messages: [{ ...sys, content: `${n}\n${typeof sys.content === "string" ? sys.content : ""}` }, ...b.messages.slice(1)], tools: b.tools, ...extra };
      Object.assign(base, b);
      await send(`${series}${i + 1} ${extra.prompt_cache_key ? "key" : "no key"}`, patched);
    }
  }
} else if (args.plan === "toolpos") {
  // Does the template put tools after the system message? Change only the
  // system message's last line: if the hit stops near the system length,
  // the tools come after it and per-session text there costs the tools' cache.
  const sys = base.messages[0];
  const text = typeof sys.content === "string" ? sys.content : "";
  const withTail = (t) => ({ messages: [{ ...sys, content: `run ${tag}\n${text}${t}` }, ...base.messages.slice(1)] });
  await send("T1 base (cold)", withTail(""));
  await send("T2 same", withTail(""));
  await send("T3 system tail changed", withTail("\n - Extra line at the end of the system message."));
} else if (args.plan === "effort") {
  for (const e of [undefined, "low", "medium", "high"]) await send(`effort ${e ?? "(not sent)"}`, e ? { reasoning_effort: e } : {});
}
