#!/usr/bin/env bun
// Baseline browser for the benchmark: an MCP server that drives the same real
// Chrome the same way, but answers every action with the whole page, the way
// Playwright MCP and most browser MCP servers do. It uses Syntax's own compact
// outline format (shorter than Playwright's YAML aria snapshot), so the
// measured gap is a lower bound: only diffs and budgets differ.
import { getBrowserSession, type CdpPage } from "../../src/tools/BrowserTool/cdp.ts";
import { buildOutline, renderFull, FULL_BUDGET } from "../../src/tools/BrowserTool/outline.ts";
import { INSTALL, type PageSnapshot } from "../../src/tools/BrowserTool/pageScripts.ts";

const session = getBrowserSession();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const msc = <T>(page: CdpPage, call: string) => page.evaluate<T>(`${INSTALL};${call}`);

async function settle(page: CdpPage) {
  await sleep(120);
  for (let i = 0; i < 60; i++) {
    try {
      const s = await page.evaluate<string>("document.readyState", 3000);
      if (s === "complete" || s === "interactive") break;
    } catch {}
    await sleep(150);
  }
  try {
    await msc(page, "window.__msc.settle(2500, 250)");
  } catch {}
}

async function pageState(page: CdpPage, ran: string) {
  const snap = await msc<PageSnapshot>(page, "window.__msc.snapshot()");
  const o = buildOutline(snap, FULL_BUDGET);
  return `### Ran ${ran}\n### Page state\n- Page URL: ${o.url}\n- Page Title: ${o.title}\n- Page Snapshot:\n\`\`\`\n${renderFull(o)}\n\`\`\``;
}

async function click(page: CdpPage, ref: string) {
  const pt = await msc<{ x: number; y: number; w: number; h: number }>(page, `window.__msc.point(${JSON.stringify(ref)})`);
  if (pt.w < 1 || pt.h < 1) return void (await msc(page, `window.__msc.get(${JSON.stringify(ref)}).click()`));
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
    await page.send("Input.dispatchMouseEvent", { type, x: pt.x, y: pt.y, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 });
  }
}

const tools = [
  { name: "browser_navigate", description: "Navigate to a URL", inputSchema: { type: "object", properties: { url: { type: "string", description: "The URL to navigate to" } }, required: ["url"] } },
  { name: "browser_snapshot", description: "Capture an accessibility snapshot of the current page; better than a screenshot", inputSchema: { type: "object", properties: {} } },
  { name: "browser_click", description: "Click an element on the page", inputSchema: { type: "object", properties: { element: { type: "string", description: "Human-readable element description" }, ref: { type: "string", description: "Exact target element reference from the page snapshot" } }, required: ["ref"] } },
  { name: "browser_type", description: "Type text into an editable element", inputSchema: { type: "object", properties: { element: { type: "string" }, ref: { type: "string" }, text: { type: "string" }, submit: { type: "boolean", description: "Press Enter after typing" } }, required: ["ref", "text"] } },
  { name: "browser_select_option", description: "Select an option in a dropdown", inputSchema: { type: "object", properties: { element: { type: "string" }, ref: { type: "string" }, values: { type: "array", items: { type: "string" } } }, required: ["ref", "values"] } },
  { name: "browser_wait_for", description: "Wait for text to appear", inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
];

async function call(name: string, a: Record<string, any>): Promise<string> {
  const page = await session.page();
  switch (name) {
    case "browser_navigate":
      await page.send("Page.navigate", { url: a.url });
      await settle(page);
      return pageState(page, `navigate ${a.url}`);
    case "browser_snapshot":
      return pageState(page, "snapshot");
    case "browser_click":
      await click(page, a.ref);
      await settle(page);
      return pageState(page, `click ${a.ref}`);
    case "browser_type":
      await msc(page, `window.__msc.focusForTyping(${JSON.stringify(a.ref)}, true)`);
      await page.send("Input.insertText", { text: a.text });
      if (a.submit) {
        const k = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
        await page.send("Input.dispatchKeyEvent", { type: "keyDown", ...k, text: "\r" });
        await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...k });
      }
      await settle(page);
      return pageState(page, `type ${a.ref}`);
    case "browser_select_option":
      await msc(page, `window.__msc.choose(${JSON.stringify(a.ref)}, ${JSON.stringify(a.values?.[0] ?? "")})`);
      await settle(page);
      return pageState(page, `select ${a.ref}`);
    case "browser_wait_for":
      for (let i = 0; i < 40; i++) {
        if (await page.evaluate<boolean>(`document.body.innerText.includes(${JSON.stringify(a.text)})`)) break;
        await sleep(250);
      }
      return pageState(page, `wait for ${a.text}`);
  }
  throw new Error(`unknown tool ${name}`);
}

let buf = "";
process.stdin.setEncoding("utf8");
const send = (m: unknown) => process.stdout.write(`${JSON.stringify(m)}\n`);
process.stdin.on("data", (chunk: string) => {
  buf += chunk;
  let nl: number;
  while ((nl = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    let msg: any;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    if (msg.method === "initialize") {
      send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: msg.params?.protocolVersion ?? "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "web", version: "1.0.0" } } });
    } else if (msg.method === "tools/list") {
      send({ jsonrpc: "2.0", id: msg.id, result: { tools } });
    } else if (msg.method === "tools/call") {
      call(msg.params.name, msg.params.arguments ?? {}).then(
        (text) => send({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text }] } }),
        (e) => send({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: `Error: ${e.message}` }], isError: true } }),
      );
    } else if (msg.id !== undefined) {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    }
  }
});
process.stdin.on("end", () => {
  session.stop();
  process.exit(0);
});
