// A local stand-in for a model API. It records every request byte for byte and
// answers with a scripted "oracle" policy, so harness versions can be compared
// on identical decisions, with no model spend.
//
// Speaks three wire formats:
//   POST /v1/chat/completions  (OpenAI-compatible: Maximo Syntax, Grok Build)
//   POST /v1/messages          (Anthropic: Claude Code)
//   POST /v1/responses         (OpenAI Responses: Codex CLI)
import http from "node:http";
import fs from "node:fs";
import {
  countTokens,
  serializeOpenAIRequest,
  serializeAnthropicRequest,
  serializeResponsesRequest,
  PrefixCache,
} from "./tokens.mjs";

/** Rebuild the tool-call history of an OpenAI chat request. */
export function openAIHistory(body) {
  const msgs = body.messages ?? [];
  const steps = [];
  const byId = new Map();
  for (const m of msgs) {
    if (m.role === "assistant") {
      const step = { content: m.content ?? "", calls: [] };
      for (const tc of m.tool_calls ?? []) {
        let args = {};
        try {
          args = JSON.parse(tc.function?.arguments || "{}");
        } catch {}
        const call = { id: tc.id, name: tc.function?.name, args, result: null };
        step.calls.push(call);
        byId.set(tc.id, call);
      }
      steps.push(step);
    } else if (m.role === "tool") {
      const call = byId.get(m.tool_call_id);
      if (call)
        call.result =
          typeof m.content === "string"
            ? m.content
            : Array.isArray(m.content)
              ? m.content.map((p) => (typeof p?.text === "string" ? p.text : "")).join("\n")
              : JSON.stringify(m.content);
    }
  }
  const toolNames = (body.tools ?? []).map((t) => t.function?.name ?? t.name);
  const userText = msgs
    .filter((m) => m.role === "user")
    .map((m) => (typeof m.content === "string" ? m.content : (m.content ?? []).map((p) => p.text ?? "").join("\n")))
    .join("\n");
  const systemText = msgs
    .filter((m) => m.role === "system")
    .map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)))
    .join("\n");
  return { steps, toolNames, userText, systemText, lastCalls: steps.at(-1)?.calls ?? [] };
}

let callSeq = 0;
const nextCallId = () => `call_${(++callSeq).toString(36)}_${Date.now().toString(36)}`;

function sseChat(res, model, reply, usage) {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  const base = { id: `chatcmpl-${Date.now()}`, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model };
  const send = (obj) => res.write(`data: ${JSON.stringify({ ...base, ...obj })}\n\n`);
  send({ choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null }] });
  if (reply.content) {
    // Stream in a few chunks like a real model.
    const text = reply.content;
    const size = Math.max(40, Math.ceil(text.length / 4));
    for (let i = 0; i < text.length; i += size) {
      send({ choices: [{ index: 0, delta: { content: text.slice(i, i + size) }, finish_reason: null }] });
    }
  }
  (reply.tool_calls ?? []).forEach((tc, index) => {
    send({
      choices: [
        {
          index: 0,
          delta: {
            tool_calls: [
              { index, id: tc.id, type: "function", function: { name: tc.name, arguments: JSON.stringify(tc.arguments ?? {}) } },
            ],
          },
          finish_reason: null,
        },
      ],
    });
  });
  send({ choices: [{ index: 0, delta: {}, finish_reason: reply.tool_calls?.length ? "tool_calls" : "stop" }] });
  send({ choices: [], usage });
  res.write("data: [DONE]\n\n");
  res.end();
}

function sseAnthropic(res, model, text, usage) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  ev("message_start", {
    message: { id: `msg_${Date.now()}`, type: "message", role: "assistant", model, content: [], stop_reason: null, usage: { input_tokens: usage.prompt_tokens, output_tokens: 1 } },
  });
  ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
  ev("content_block_delta", { index: 0, delta: { type: "text_delta", text } });
  ev("content_block_stop", { index: 0 });
  ev("message_delta", { delta: { stop_reason: "end_turn" }, usage: { output_tokens: usage.completion_tokens } });
  ev("message_stop", {});
  res.end();
}

function sseResponses(res, model, text, usage) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  const id = `resp_${Date.now()}`;
  const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  const item = { id: `msg_${Date.now()}`, type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] };
  ev("response.created", { response: { id, object: "response", status: "in_progress", model, output: [] } });
  ev("response.output_item.added", { output_index: 0, item: { ...item, status: "in_progress", content: [] } });
  ev("response.output_text.delta", { output_index: 0, item_id: item.id, content_index: 0, delta: text });
  ev("response.output_item.done", { output_index: 0, item });
  ev("response.completed", {
    response: {
      id,
      object: "response",
      status: "completed",
      model,
      output: [item],
      usage: { input_tokens: usage.prompt_tokens, output_tokens: usage.completion_tokens, total_tokens: usage.prompt_tokens + usage.completion_tokens, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } },
    },
  });
  res.end();
}

/**
 * Start the mock. `policy(history, body)` returns `{content}` or
 * `{tool_calls:[{name, arguments}]}`; omit it for a plain "Done." reply.
 */
export function startMockLLM({ port = 0, logFile, policy, model = "maximo-atlas-1.5" } = {}) {
  const cache = new PrefixCache();
  const records = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", async () => {
      const url = req.url ?? "";
      const t0 = Date.now();
      let body = {};
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {}
      const record = { t: t0, method: req.method, url, bytes: raw.length };
      try {
        if (req.method === "GET" && /\/models/.test(url)) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ object: "list", data: [{ id: model, object: "model", owned_by: "maximo" }] }));
        } else if (req.method === "POST" && url.includes("/chat/completions")) {
          const hist = openAIHistory(body);
          const reply = (await policy?.(hist, body)) ?? { content: "Done." };
          reply.tool_calls = (reply.tool_calls ?? []).map((tc) => ({ id: nextCallId(), ...tc }));
          const text = serializeOpenAIRequest(body);
          const { total, cached } = cache.hit(text);
          const outText = (reply.content ?? "") + JSON.stringify(reply.tool_calls.map((t) => [t.name, t.arguments]));
          const completion = countTokens(outText);
          const toolsTokens = countTokens(JSON.stringify(body.tools ?? []));
          const systemTokens = countTokens(hist.systemText);
          const toolResultTokens = countTokens(
            hist.steps
              .flatMap((st) => st.calls)
              .map((c) => c.result ?? "")
              .join("\n"),
          );
          Object.assign(record, {
            kind: "openai",
            tool_result_tokens: toolResultTokens,
            // Tool output that is new in this request (results of the last step).
            new_tool_result_tokens: countTokens(hist.lastCalls.map((c) => c.result ?? "").join("\n")),
            step: hist.steps.length,
            prompt_tokens: total,
            cached_tokens: cached,
            completion_tokens: completion,
            tools_tokens: toolsTokens,
            system_tokens: systemTokens,
            tool_count: (body.tools ?? []).length,
            tool_names: hist.toolNames,
            messages: (body.messages ?? []).length,
            reply: { content: reply.content, tool_calls: reply.tool_calls.map((t) => ({ name: t.name, arguments: t.arguments })) },
          });
          if (process.env.BENCH_KEEP_BODIES) record.body = body;
          sseChat(res, body.model ?? model, reply, {
            prompt_tokens: total,
            completion_tokens: completion,
            total_tokens: total + completion,
            prompt_tokens_details: { cached_tokens: cached },
          });
        } else if (req.method === "POST" && /\/v1\/messages(\?|$)/.test(url)) {
          const text = serializeAnthropicRequest(body);
          const total = countTokens(text);
          const sys = Array.isArray(body.system) ? body.system.map((b) => b.text ?? "").join("\n") : body.system ?? "";
          Object.assign(record, {
            kind: "anthropic",
            prompt_tokens: total,
            tools_tokens: countTokens(JSON.stringify(body.tools ?? [])),
            system_tokens: countTokens(sys),
            tool_count: (body.tools ?? []).length,
            tool_names: (body.tools ?? []).map((t) => t.name),
            max_tokens: body.max_tokens,
          });
          if (process.env.BENCH_KEEP_BODIES) record.body = body;
          sseAnthropic(res, body.model ?? model, "Hi.", { prompt_tokens: total, completion_tokens: 2 });
        } else if (req.method === "POST" && url.includes("/responses")) {
          const text = serializeResponsesRequest(body);
          const total = countTokens(text);
          Object.assign(record, {
            kind: "responses",
            prompt_tokens: total,
            tools_tokens: countTokens(JSON.stringify(body.tools ?? [])),
            system_tokens: countTokens(body.instructions ?? ""),
            tool_count: (body.tools ?? []).length,
            tool_names: (body.tools ?? []).map((t) => t.name ?? t.type),
          });
          if (process.env.BENCH_KEEP_BODIES) record.body = body;
          sseResponses(res, body.model ?? model, "Hi.", { prompt_tokens: total, completion_tokens: 2 });
        } else {
          record.kind = "other";
          res.writeHead(404, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { message: "not found in mock" } }));
        }
      } catch (err) {
        record.error = String(err?.stack ?? err);
        if (!res.headersSent) res.writeHead(500);
        res.end(JSON.stringify({ error: { message: String(err) } }));
      }
      record.ms = Date.now() - t0;
      records.push(record);
      if (logFile) fs.appendFileSync(logFile, JSON.stringify(record) + "\n");
    });
  });
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      const { port: actual } = server.address();
      resolve({
        port: actual,
        url: `http://127.0.0.1:${actual}`,
        records,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}
