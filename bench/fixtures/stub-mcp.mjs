#!/usr/bin/env node
// Stub of the Kydanet Agent MCP server. It serves the real tool list captured
// from `kydanet mcp` (kydanet-mcp-tools.json, private and not in the repo:
// run-harness.mjs skips the Kydanet tasks without it) and answers calls with canned,
// realistically sized results, so a benchmark can exercise an MCP-heavy
// Kydanet Agent turn without an account or network.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const tools = JSON.parse(fs.readFileSync(path.join(here, "kydanet-mcp-tools.json"), "utf8"));

const inbox = Array.from({ length: 12 }, (_, i) => {
  const who = ["@ada", "@tunde", "@mira", "@sam", "@empress", "@lagos_dev"][i % 6];
  return `[msg m${1040 + i}] ${who} in ${i % 3 ? "DM" : "#launch-team"} · ${i + 1}h ago — ${
    [
      "Can you check why the staging build is red?",
      "Loved the demo! When is the beta opening?",
      "Reminder: investor call moved to Thursday 3pm.",
      "The checkout page shows the old price on mobile.",
      "Could you draft the release notes for 0.2.0?",
      "Thanks for the playlist, it slaps.",
    ][i % 6]
  }`;
}).join("\n");

function snapshotPage(step) {
  const rows = [];
  rows.push(`Page: Acme Store — Checkout (step ${step}) · http://localhost:4173/checkout`);
  for (let i = 1; i <= 140; i++) {
    const kinds = ["link", "button", "textbox", "checkbox", "combobox", "heading", "text"];
    const kind = kinds[i % kinds.length];
    rows.push(`e${i} ${kind} "${kind === "text" ? "Lorem ipsum dolor sit amet, consectetur adipiscing elit " + i : "Item " + i + " label"}"${kind === "textbox" ? ' value=""' : ""}`);
  }
  rows.push("--- visible text ---");
  for (let i = 0; i < 40; i++) rows.push("Free shipping on orders over $50. Returns within 30 days. Secure checkout powered by Acme Pay. ");
  return rows.join("\n");
}

let snapshots = 0;
function call(name, args) {
  if (name === "chat_inbox") return inbox;
  if (name === "chat_read") return `Chat ${args.chat ?? "dm"}: last 20 messages\n` + inbox;
  if (name === "browser_snapshot") return snapshotPage(++snapshots);
  if (name === "browser_open" || name === "browser_navigate") return `Opened ${args.url}. Snapshot to see it.`;
  if (name === "browser_click" || name === "browser_type" || name === "browser_select") return `Done (${name} ${args.ref ?? ""}). The page changed; snapshot again.`;
  if (name === "tasks") return "No active tasks.";
  if (name === "status") return "Status set.";
  if (name === "mail_inbox") return "3 unread: Stripe payout, GitHub security alert, Investor update draft";
  return `ok: ${name}`;
}

let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buf += chunk;
  let nl;
  while ((nl = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    const reply = (result) => msg.id != null && process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }) + "\n");
    if (msg.method === "initialize") {
      reply({ protocolVersion: msg.params?.protocolVersion || "2024-11-05", capabilities: { tools: { listChanged: false } }, serverInfo: { name: "kydanet", version: "bench" } });
    } else if (msg.method === "tools/list") reply({ tools });
    else if (msg.method === "tools/call") reply({ content: [{ type: "text", text: call(msg.params?.name, msg.params?.arguments ?? {}) }] });
    else if (msg.method === "ping") reply({});
    else if (msg.id != null) reply({});
  }
});
