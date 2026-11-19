#!/usr/bin/env node
// Builds the benchmark image (night mode, Maximo AI logo) from bench/results.
//   node report/make-image.mjs   → results/maximo-syntax-0.2.0-benchmarks.{html,png}
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const here = path.dirname(new URL(import.meta.url).pathname);
const res = path.join(here, "..", "results");
const read = (f) => JSON.parse(fs.readFileSync(path.join(res, f), "utf8"));
const A = read("harness-0.1.52.json").scenarios;
const B = read("harness-0.2.0.json").scenarios;
const others = fs.existsSync(path.join(res, "others.json")) ? read("others.json").harnesses : {};
const live = fs.existsSync(path.join(res, "live.json")) ? read("live.json") : { runs: [] };
const logo = fs.readFileSync(path.join(here, "assets", "maximo-ai-logo-white.svg"), "utf8").replace(/<\?xml[^>]*>/, "");

const K = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}K` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : `${Math.round(n)}`);
const pct = (a, b) => Math.round(((b - a) / a) * 100);
const sign = (p) => (p > 0 ? `+${p}%` : `${p}%`);
const usd = (x) => (x >= 0.1 ? `$${x.toFixed(2)}` : `$${x.toFixed(3)}`);
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : 0;
};

// ---------- data ----------
const order = ["fixed-overhead", "refactor", "log-triage", "kydanet-agent", "browser-flow", "browser-local", "learning", "long-session"];
const names = {
  "fixed-overhead": ["Fixed prompt", '"say hi"'],
  refactor: ["Multi-file refactor", "rename across 7 files + tests"],
  "log-triage": ["Log triage", "root cause in a 4,000-line log"],
  "kydanet-agent": ["Kydanet Agent turn", "78 MCP tools attached"],
  "browser-flow": ["Kydanet browser tools", "9 actions, 4 snapshots"],
  "browser-local": ["Real Chrome task", "form, search, product page"],
  learning: ["Second session", "same task again, lessons on"],
  "long-session": ["Long session", "20 requests, 12 docs, tests"],
};
const sum = (S, f) => order.reduce((a, k) => a + f(S[k]), 0);
const totIn = [sum(A, (s) => s.input), sum(B, (s) => s.input)];
const totCost = [sum(A, (s) => s.costUSD), sum(B, (s) => s.costUSD)];
const totReq = [sum(A, (s) => s.requests), sum(B, (s) => s.requests)];
const okRuns = [...Object.values(A), ...Object.values(B)].reduce((a, s) => a + s.trials.filter((t) => t.ok).length, 0);
const allRuns = [...Object.values(A), ...Object.values(B)].reduce((a, s) => a + s.trials.length, 0);
const page = [A["browser-local"].toolResultTokensSeen, B["browser-local"].toolResultTokensSeen];
const fixed = [A["fixed-overhead"].firstPrompt, B["fixed-overhead"].firstPrompt];

// Live: median per build × scenario (learning: the second session).
const liveRows = {};
for (const r of live.runs) {
  const s = r.sessions.at(-1);
  ((liveRows[r.scenario] ??= {})[r.build] ??= []).push({ ...s, firstSession: r.sessions.length > 1 ? r.sessions[0] : null });
}
const liveSpend = live.runs.reduce((a, r) => a + r.sessions.reduce((b, s) => b + s.costUSD, 0), 0);
const liveCount = live.runs.length;
const liveOk = live.runs.filter((r) => r.sessions.every((s) => s.ok)).length;
const liveBy = (b, f) => live.runs.filter((r) => r.build === b).reduce((a, r) => a + r.sessions.reduce((x, s) => x + f(s), 0), 0);
const liveCost = [liveBy("0.1.52", (s) => s.costUSD), liveBy("0.2.0", (s) => s.costUSD)];
const liveRuns = live.runs.filter((r) => r.build === "0.2.0").length;
const liveWall = [liveBy("0.1.52", (s) => s.wallMs) / 1000, liveBy("0.2.0", (s) => s.wallMs) / 1000];

// ---------- pieces ----------
const C = { old: "#d95926", neu: "#3987e5", other: "#4b5571" };

function pairedRow(label, sub, a, b, fmt = K, max = null, note = "") {
  const m = max ?? Math.max(a, b);
  const wa = Math.max(0.6, (a / m) * 100);
  const wb = Math.max(0.6, (b / m) * 100);
  const p = pct(a, b);
  return `<div class="prow">
    <div class="plabel"><div class="pname">${label}</div><div class="psub">${sub}</div></div>
    <div class="pbars">
      <div class="bar"><span style="width:${wa}%;background:${C.old}"></span><em>${fmt(a)}</em></div>
      <div class="bar"><span style="width:${wb}%;background:${C.neu}"></span><em>${fmt(b)}</em></div>
    </div>
    <div class="pdelta ${p < 0 ? "good" : p > 0 ? "bad" : ""}">${p === 0 ? "same" : sign(p)}${note ? `<small>${note}</small>` : ""}</div>
  </div>`;
}

function singleRow(label, sub, v, max, color, text) {
  return `<div class="srow"><div class="plabel"><div class="pname">${label}</div><div class="psub">${sub}</div></div>
    <div class="bar single"><span style="width:${Math.max(0.6, (v / max) * 100)}%;background:${color}"></span><em>${text}</em></div></div>`;
}

const tile = (big, title, line) => `<div class="tile"><div class="big">${big}</div><div class="ttitle">${title}</div><div class="tline">${line}</div></div>`;

// ---------- panels ----------
const tokensPanel = order
  .map((k) => {
    const [n, s] = names[k];
    // Indexed to 0.1.52 per task: each row's scale is its own baseline.
    return pairedRow(n, s, A[k].input, B[k].input, K, A[k].input);
  })
  .join("");

const tripRows = ["refactor", "log-triage", "learning"].map((k) => pairedRow(names[k][0], names[k][1], A[k].requests, B[k].requests, (x) => `${x}`, 5)).join("");

const browserRows = [
  pairedRow("Page tokens read", "real Chrome, 7 steps", page[0], page[1], K, 30000),
  pairedRow("Peak context", "real Chrome, 7 steps", A["browser-local"].maxPrompt, B["browser-local"].maxPrompt, K, 30000),
  pairedRow("Peak context", "Kydanet browser tools", A["browser-flow"].maxPrompt, B["browser-flow"].maxPrompt, K, 30000),
].join("");

const harnessList = [
  ["Claude Code", others["Claude Code"], C.other],
  ["Syntax 0.1.52", { version: "", firstPrompt: fixed[0] }, C.old],
  ["Grok Build", others["Grok Build"], C.other],
  ["Syntax 0.2.0", { version: "", firstPrompt: fixed[1] }, C.neu],
].filter(([, h]) => h?.firstPrompt);
const hmax = Math.max(...harnessList.map(([, h]) => h.firstPrompt));
const harnessRows = harnessList
  .map(([n, h, c]) => singleRow(n, h.version ? h.version.replace(/\s*\(.*\)$/, "").replace(/^grok /, "v") : "this benchmark", h.firstPrompt, hmax, c, `${K(h.firstPrompt)} tokens`))
  .join("");

let livePanel = "";
// Live labels where the live task differs from its mock twin.
const liveNames = {
  learning: ["Type check, second session", "no failure, so no lesson saved"],
};
const liveOrder = ["refactor", "log-triage", "browser-local", "learning"].filter((k) => liveRows[k]?.["0.1.52"] && liveRows[k]?.["0.2.0"]);
if (liveOrder.length) {
  const cell = (k, b, f) => median(liveRows[k][b].map(f));
  const rows = liveOrder
    .map((k) => {
      const okA = liveRows[k]["0.1.52"].filter((s) => s.ok).length;
      const okB = liveRows[k]["0.2.0"].filter((s) => s.ok).length;
      const nA = liveRows[k]["0.1.52"].length;
      const nB = liveRows[k]["0.2.0"].length;
      const tA = cell(k, "0.1.52", (s) => s.input);
      const tB = cell(k, "0.2.0", (s) => s.input);
      const cA = cell(k, "0.1.52", (s) => s.costUSD);
      const cB = cell(k, "0.2.0", (s) => s.costUSD);
      const wA = cell(k, "0.1.52", (s) => s.wallMs) / 1000;
      const wB = cell(k, "0.2.0", (s) => s.wallMs) / 1000;
      const rA = cell(k, "0.1.52", (s) => s.requests);
      const rB = cell(k, "0.2.0", (s) => s.requests);
      const d = (x, y, f) => `<span class="o">${f(x)}</span><span class="arrow">→</span><span class="n">${f(y)}</span><b class="${pct(x, y) < 0 ? "good" : pct(x, y) > 0 ? "bad" : ""}">${pct(x, y) === 0 ? "same" : sign(pct(x, y))}</b>`;
      const [ln, ls] = liveNames[k] ?? names[k];
      return `<tr><td class="lname">${ln}<small>${ls}</small></td>
        <td>${okA}/${nA} · ${okB}/${nB}</td>
        <td>${d(rA, rB, (x) => `${x}`)}</td>
        <td>${d(tA, tB, K)}</td>
        <td>${d(cA, cB, (x) => `$${x.toFixed(3)}`)}</td>
        <td>${d(wA, wB, (x) => `${x.toFixed(0)}s`)}</td></tr>`;
    })
    .join("");
  livePanel = `<section class="panel wide">
    <h2>Live on Maximo Atlas 1.5 <span class="h2sub">real model, real decisions · median of runs · ${liveOk}/${liveCount} task runs passed · ${usd(liveSpend)} at list price</span></h2>
    <table class="live"><thead><tr><th></th><th>passed (0.1.52 · 0.2.0)</th><th>requests</th><th>input tokens</th><th>cost</th><th>wall time</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="note">${liveNote()}</p>
  </section>`;
}

function liveNote() {
  const m = (k, b, f) => median(liveRows[k][b].map(f));
  const short = { refactor: "the refactor", "log-triage": "log triage", "browser-local": "the Chrome task", learning: "the type check" };
  const worse = (f) => liveOrder.filter((k) => m(k, "0.2.0", f) > m(k, "0.1.52", f)).map((k) => short[k] ?? k);
  const list = (a) => (a.length > 1 ? `${a.slice(0, -1).join(", ")} and ${a.at(-1)}` : a[0]);
  const parts = [];
  const wc = worse((s) => s.costUSD);
  parts.push(wc.length ? `0.2.0 cost more on ${list(wc)}.` : "0.2.0 cost less on every task.");
  const wr = worse((s) => s.requests);
  const ww = worse((s) => s.wallMs);
  if (wr.length && ww.join() === wr.join()) parts.push(`It made more requests on ${list(wr)}, and took longer there.`);
  else {
    if (wr.length) parts.push(`It made more requests on ${list(wr)}.`);
    if (ww.length) parts.push(`It took longer on ${list(ww)}.`);
  }
  parts.push("Live runs vary from run to run; each figure is the median.");
  return parts.join(" ");
}

const html = `<!doctype html><html><head><meta charset="utf-8"><title>Maximo Syntax CLI 0.2.0 benchmarks</title>
<style>
:root{--bg:#0b1020;--panel:#10172b;--line:#1e2846;--t1:#eef1f8;--t2:#aab2c6;--t3:#717b95;--old:${C.old};--neu:${C.neu};--good:#4cc38a;--bad:#e5735a}
*{box-sizing:border-box;margin:0;padding:0}
body{width:1600px;background:var(--bg);color:var(--t1);font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased}
.wrap{position:relative;padding:56px 64px 48px;background:radial-gradient(1200px 520px at 18% -8%,rgba(57,135,229,.20),transparent 62%),radial-gradient(900px 420px at 100% 0%,rgba(217,89,38,.10),transparent 60%)}
header{display:flex;align-items:center;justify-content:space-between}
header .logo svg{height:30px;width:auto;display:block}
header .meta{color:var(--t3);font-size:15px;letter-spacing:.02em}
h1{font-size:58px;font-weight:700;letter-spacing:-.025em;margin-top:44px;line-height:1.05}
h1 span{color:var(--neu)}
.lede{font-size:21px;color:var(--t2);margin-top:14px;max-width:1340px;line-height:1.45}
.legend{display:flex;gap:22px;margin-top:22px;font-size:15px;color:var(--t2)}
.legend i{display:inline-block;width:12px;height:12px;border-radius:3px;margin-right:8px;vertical-align:-1px}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(0,1fr));grid-auto-flow:column;gap:16px;margin-top:34px}
.tile{background:var(--panel);border:1px solid var(--line);border-radius:18px;padding:22px 22px 20px}
.big{font-size:48px;font-weight:700;letter-spacing:-.03em;color:var(--t1)}
.ttitle{font-size:17px;font-weight:600;margin-top:4px}
.tline{font-size:14px;color:var(--t3);margin-top:6px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-top:18px}
.panel{background:var(--panel);border:1px solid var(--line);border-radius:18px;padding:26px 28px 22px}
.panel.wide{grid-column:1/-1;margin-top:18px}
h2{font-size:20px;font-weight:650;letter-spacing:-.01em;margin-bottom:18px}
.h2sub{font-size:14px;font-weight:400;color:var(--t3);margin-left:10px}
.prow{display:grid;grid-template-columns:250px 1fr 92px;align-items:center;gap:18px;padding:9px 0;border-top:1px solid rgba(30,40,70,.6)}
.prow:first-of-type{border-top:0}
.srow{display:grid;grid-template-columns:250px 1fr;align-items:center;gap:18px;padding:9px 0}
.pname{font-size:16px;font-weight:600}
.psub{font-size:13px;color:var(--t3);margin-top:2px}
.pbars{display:flex;flex-direction:column;gap:4px}
.bar{position:relative;height:14px;display:flex;align-items:center}
.bar.single{height:18px}
.bar span{display:block;height:100%;border-radius:0 4px 4px 0}
.bar em{font-style:normal;font-size:13px;color:var(--t2);margin-left:10px;white-space:nowrap;font-variant-numeric:tabular-nums}
.pdelta{font-size:19px;font-weight:700;text-align:right;font-variant-numeric:tabular-nums;color:var(--t2)}
.pdelta small{display:block;font-size:12px;font-weight:400;color:var(--t3)}
.good{color:var(--good)!important}.bad{color:var(--bad)!important}
.note{font-size:13px;color:var(--t3);margin-top:12px;line-height:1.5}
table.live{width:100%;border-collapse:collapse;font-size:15px;font-variant-numeric:tabular-nums}
table.live th{font-size:13px;font-weight:500;color:var(--t3);text-align:left;padding:0 10px 10px}
table.live td{padding:12px 10px;border-top:1px solid rgba(30,40,70,.7);color:var(--t2)}
td.lname{color:var(--t1);font-weight:600;font-size:16px}
td.lname small{display:block;font-weight:400;font-size:13px;color:var(--t3);margin-top:2px}
td .o{color:var(--old)}td .n{color:var(--neu);font-weight:600}td .arrow{color:var(--t3);margin:0 6px}td b{margin-left:10px;font-size:14px}
footer{margin-top:26px;font-size:12.5px;line-height:1.6;color:var(--t3)}
footer b{color:var(--t2);font-weight:600}
</style></head><body><div class="wrap">
<header><div class="logo">${logo}</div><div class="meta">Harness benchmark · 18–19 November 2026</div></header>
<h1>Maximo Syntax CLI <span>0.2.0</span></h1>
<p class="lede">Same tasks, two harnesses: a scripted model for exact token counts, then Maximo Atlas 1.5 making its own decisions. 0.2.0 adds Code Mode, a built-in browser, lessons that carry over between sessions and cache-aware context pruning, in a prompt about half the size, with tool calls that no longer fail on unused options and Atlas thinking at low effort unless you ask for more.</p>
<div class="legend"><span><i style="background:var(--old)"></i>0.1.52</span><span><i style="background:var(--neu)"></i>0.2.0</span><span>${okRuns}/${allRuns} scripted runs and ${liveOk}/${liveCount} live runs passed</span></div>
<div class="tiles">
  ${tile(sign(pct(totIn[0], totIn[1])), "Input tokens", `8 tasks · ${K(totIn[0])} → ${K(totIn[1])}`)}
  ${tile(sign(pct(totCost[0], totCost[1])), "Cost at Atlas 1.5 prices", `8 tasks · ${usd(totCost[0])} → ${usd(totCost[1])}`)}
  ${tile(sign(pct(page[0], page[1])), "Browser page tokens", `Chrome task · ${K(page[0])} → ${K(page[1])}`)}
  ${tile(sign(pct(fixed[0], fixed[1])), "Fixed prompt", `per request · ${K(fixed[0])} → ${K(fixed[1])}`)}
  ${liveRuns ? tile(sign(pct(liveCost[0], liveCost[1])), "Live cost on Atlas 1.5", `${liveRuns} runs · ${usd(liveCost[0])} → ${usd(liveCost[1])}`) : ""}
  ${liveRuns ? tile(sign(pct(liveWall[0], liveWall[1])), "Live wall time", `${liveRuns} runs · ${Math.round(liveWall[0])}s → ${Math.round(liveWall[1])}s`) : ""}
</div>
<div class="grid">
  <section class="panel" style="grid-column:1/-1">
    <h2>Input tokens per task <span class="h2sub">each row scaled to its 0.1.52 total · the model re-reads its whole context every request</span></h2>
    ${tokensPanel}
  </section>
  <section class="panel">
    <h2>Speed: round trips per task <span class="h2sub">each one is a full model call</span></h2>
    ${tripRows}
    <p class="note">Code Mode runs a chain of reads, edits and commands in one call. Lessons skip the failed first try in the next session. Single-tool tasks keep their count.</p>
  </section>
  <section class="panel">
    <h2>Browser use <span class="h2sub">diffs after each action, not whole pages</span></h2>
    ${browserRows}
    <p class="note">Real Chrome task: 0.1.52 drives a Playwright-style MCP browser that returns the whole page after every action. 0.2.0 uses its built-in Browser on the same pages.</p>
  </section>
</div>
${livePanel}
<section class="panel wide">
    <h2>Fixed prompt per request, measured <span class="h2sub">"say hi", same project, same tokenizer</span></h2>
    ${harnessRows}
    <p class="note">What each harness sends before it does any work. It is paid again on every request.</p>
  </section>
<footer>
<b>Method.</b> Mock-model benchmark (bench/ in the repo): both versions run the same eight tasks against a recording model whose scripted decisions use the tools each version offers. Tokens are counted with the o200k tokenizer. Cost uses Atlas 1.5 list prices ($0.20 input, $0.03 cached, $1.00 output per million) with a 64-token prefix cache. 3 runs each; token counts agree within 0.1% across runs. Live: maximo-atlas-1.5, 3 rounds of the same 4 tasks per version, interleaved in one window so both meet the same server load, through a spend-capped proxy that sends one request at a time; token counts match the Maximo usage log within about 1%, cost is at list price; 0.1.52 asks for medium effort, which Maximo serves as high, and 0.2.0 uses its low default; Maximo serves Atlas from upstreams that count tokens differently (about 1.05× to 2.1× o200k), so live token counts run higher than mock ones. Fixed prompt of other harnesses: the largest request of a "say hi" turn, isolated home folder; Claude Code 2.1.224, Grok Build 1.0.30. Codex CLI was not installed, so it was not measured.
</footer>
</div><script>const h=()=>document.body.setAttribute("data-h",Math.ceil(document.querySelector(".wrap").getBoundingClientRect().height));h();addEventListener("load",h)</script></body></html>`;

const htmlFile = path.join(res, "maximo-syntax-0.2.0-benchmarks.html");
fs.writeFileSync(htmlFile, html);
console.log("wrote", htmlFile);

// Screenshot with headless Chrome at 2x.
const chrome = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => fs.existsSync(p));
if (chrome) {
  const png = path.join(res, "maximo-syntax-0.2.0-benchmarks.png");
  const base = ["--headless=new", "--disable-gpu", "--hide-scrollbars", `--user-data-dir=${path.join(res, ".chrome-shot")}`, "--use-mock-keychain"];
  // Measure the page first so the image ends where the content does.
  const dom = execFileSync(chrome, [...base, "--window-size=1600,1200", "--virtual-time-budget=3000", "--dump-dom", `file://${htmlFile}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const measured = Number(dom.match(/data-h="(\d+)"/)?.[1]);
  const height = Number(process.env.IMG_HEIGHT ?? (measured || 2600));
  console.log("height", height);
  execFileSync(chrome, [...base, "--force-device-scale-factor=2", `--window-size=1600,${height}`, `--screenshot=${png}`, `file://${htmlFile}`], { stdio: "ignore" });
  console.log("wrote", png);
}
