// Benchmark scenarios. Each pairs a user prompt with an "oracle" policy: the
// scripted decisions a capable model would make with the tools the harness
// offers. The same policy drives every version, so differences in tokens,
// round trips and time come from the harness, not from model luck.
//
// A policy sees the rebuilt history (`h.steps`, `h.toolNames`, `h.lastCalls`)
// and returns `{content}` (final answer) or `{tool_calls:[{name, arguments}]}`.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const has = (h, name) => h.toolNames.includes(name);
const say = (content) => ({ content });
const calls = (...list) => ({ tool_calls: list.map(([name, args]) => ({ name, arguments: args })) });

/** Tool names a harness uses for the Kydanet MCP server called "kydanet". */
const kyd = (tool) => `mcp__kydanet__${tool}`;
/** Tool names for the Playwright-style browser MCP server called "web". */
const web = (tool) => `mcp__web__${tool}`;

/**
 * When a needed tool is deferred, load it via ToolSearch first (a real model
 * reads the deferred list and does exactly this).
 */
function ensureTools(h, names) {
  const missing = names.filter((n) => !has(h, n));
  if (!missing.length) return null;
  const alreadyAsked = h.steps.some((s) => s.calls.some((c) => c.name === "ToolSearch" && missing.every((m) => String(c.args.query).includes(m))));
  if (alreadyAsked || !has(h, "ToolSearch")) return null;
  return calls(["ToolSearch", { query: `select:${missing.join(",")}`, max_results: missing.length }]);
}

function filesFromGrep(text) {
  return String(text ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /\.(js|ts|json|md)$/.test(l));
}

export const scenarios = {
  // How much a harness sends before the model does anything.
  "fixed-overhead": {
    title: "Fixed overhead (\"say hi\")",
    prompt: "say hi",
    policy: () => say("Hi."),
  },

  // Rename a function across 7 files and run the tests.
  refactor: {
    title: "Multi-file refactor + tests",
    prompt:
      "Rename the function fetchUserData to loadUserProfile everywhere in this repo (definition, imports, call sites, re-exports), then run npm test and tell me the result.",
    policy(h) {
      const n = h.steps.length;
      if (has(h, "Code")) {
        if (n === 0)
          return calls([
            "Code",
            {
              code: [
                "const files = await grep('fetchUserData', { files: true });",
                "for (const f of files) await edit(f, 'fetchUserData', 'loadUserProfile', { all: true });",
                "const t = await $`npm test 2>&1 | tail -6`;",
                "({ changed: files.length, files, left: (await grep('fetchUserData', { files: true })).length, tests: t.text() })",
              ].join("\n"),
            },
          ]);
        return say("Renamed fetchUserData → loadUserProfile in 7 files (definition, imports, call sites, re-export). npm test: 3/3 passing.");
      }
      if (n === 0) return calls(["Grep", { pattern: "fetchUserData", output_mode: "files_with_matches" }]);
      if (n === 1) {
        const files = filesFromGrep(h.lastCalls[0]?.result);
        return calls(...files.map((f) => ["Read", { file_path: f }]));
      }
      if (n === 2) {
        const files = h.lastCalls.map((c) => c.args.file_path);
        return calls(...files.map((f) => ["Edit", { file_path: f, old_string: "fetchUserData", new_string: "loadUserProfile", replace_all: true }]));
      }
      if (n === 3) return calls(["Bash", { command: "npm test 2>&1 | tail -6", description: "Run the test suite" }]);
      return say("Renamed fetchUserData → loadUserProfile in 7 files (definition, imports, call sites, re-export). npm test: 3/3 passing.");
    },
    check(dir) {
      let left = "";
      try {
        left = execFileSync("git", ["grep", "-c", "fetchUserData"], { cwd: dir, encoding: "utf8" }).trim();
      } catch {
        left = ""; // git grep exits 1 when nothing matches
      }
      if (left) return `still referenced: ${left}`;
      try {
        execFileSync("npm", ["test"], { cwd: dir, stdio: "ignore" });
      } catch {
        return "tests fail";
      }
      return true;
    },
  },

  // Find a root cause in a 4,000-line log.
  "log-triage": {
    title: "Log triage (4,000-line log)",
    prompt: "Our API returned 500s last night. Find the root cause in logs/server.log and tell me the first failing request id and the error.",
    policy(h) {
      const n = h.steps.length;
      if (has(h, "Code")) {
        if (n === 0)
          return calls([
            "Code",
            {
              code: [
                "const lines = (await read('logs/server.log')).split('\\n');",
                "const errors = lines.filter(l => l.includes(' ERROR '));",
                "const byCause = {};",
                "for (const l of errors) { const k = l.replace(/^\\S+ ERROR \\[(\\w+)\\] req_\\w+ /, '[$1] ').slice(0, 80); byCause[k] = (byCause[k] || 0) + 1; }",
                "({ total: errors.length, first: errors[0], byCause })",
              ].join("\n"),
            },
          ]);
        return say("Root cause: the DB connection pool ran out (20/20 busy, 5s timeout) on POST /api/checkout. First failing request: req_270x (the pool error), after which every 500 carries PoolTimeoutError.");
      }
      if (n === 0) return calls(["Bash", { command: "grep -n ' ERROR ' logs/server.log", description: "List error lines" }]);
      if (n === 1) return calls(["Read", { file_path: "logs/server.log", offset: 2405, limit: 30 }]);
      return say("Root cause: the DB connection pool ran out (20/20 busy, 5s timeout) on POST /api/checkout. First failing request: req_270x (the pool error), after which every 500 carries PoolTimeoutError.");
    },
  },

  // A Kydanet Agent turn with the real 78-tool Kydanet MCP server attached.
  "kydanet-agent": {
    title: "Kydanet Agent turn (78 MCP tools)",
    prompt: "Check my chat inbox and tell me what needs my attention today.",
    mcp: true,
    policy(h) {
      const load = ensureTools(h, [kyd("chat_inbox")]);
      if (load) return load;
      const asked = h.steps.some((s) => s.calls.some((c) => c.name === kyd("chat_inbox")));
      if (!asked) return calls([kyd("chat_inbox"), {}]);
      return say("Three things need you today: the red staging build (@ada), the checkout page showing the old price on mobile (@sam), and release notes for 0.2.0 (@empress). The investor call moved to Thursday 3pm.");
    },
  },

  // A browser flow through Kydanet's browser tools: open, snapshot, act, re-snapshot.
  "browser-flow": {
    title: "Browser flow (8 actions, 4 snapshots)",
    prompt: "Open http://localhost:4173/checkout, fill the email with test@acme.dev, apply coupon SAVE10, and tell me the total.",
    mcp: true,
    policy(h) {
      const plan = [
        [kyd("browser_open"), { url: "http://localhost:4173/checkout" }],
        [kyd("browser_snapshot"), {}],
        [kyd("browser_type"), { ref: "e3", text: "test@acme.dev" }],
        [kyd("browser_snapshot"), {}],
        [kyd("browser_type"), { ref: "e10", text: "SAVE10" }],
        [kyd("browser_click"), { ref: "e8" }],
        [kyd("browser_snapshot"), {}],
        [kyd("browser_click"), { ref: "e15" }],
        [kyd("browser_snapshot"), {}],
      ];
      const needed = [...new Set(plan.map((p) => p[0]))];
      const load = ensureTools(h, needed);
      if (load) return load;
      const done = h.steps.flatMap((s) => s.calls).filter((c) => c.name.startsWith(kyd("browser_"))).length;
      if (done < plan.length) return calls(plan[done]);
      return say("Filled the email, applied SAVE10, and the total is $90.00 (10% off $100.00).");
    },
  },

  // A real browser task in real Chrome on a local shop page. 0.2.0 uses its
  // built-in Browser (diffs after actions); a harness without one uses a
  // Playwright-style MCP browser that returns the whole page after every action.
  "browser-local": {
    title: "Browser task in real Chrome (8 actions)",
    prompt: (ctx) =>
      `Go to ${ctx.shopUrl}, send the contact form as Ann Lee (ann@example.com), topic Support, newsletter ticked. Then search for "widget 2", open Widget 2 and tell me its price and the contact ticket number.`,
    site: true,
    mcp: "web",
    policy(h) {
      const builtin = has(h, "Browser") || /(^|\n)Browser\b/.test(h.userText);
      const T = builtin
        ? { open: "Browser", type: "Browser", select: "Browser", click: "Browser" }
        : { open: web("browser_navigate"), type: web("browser_type"), select: web("browser_select_option"), click: web("browser_click") };
      const load = ensureTools(h, [...new Set(Object.values(T))]);
      if (load) return load;
      const all = h.steps.flatMap((s) => s.calls);
      const results = all.map((c) => String(c.result ?? "")).reverse();
      const ref = (label, role = "[a-z]+") => {
        const re = new RegExp(`(e\\d+) ${role} "${label}`);
        for (const r of results) {
          const m = re.exec(r);
          if (m) return m[1];
        }
        return "e0";
      };
      const B = (action, args) => (builtin ? ["Browser", { action, ...args }] : null);
      const done = all.filter((c) => c.name === "Browser" || c.name.startsWith(web(""))).length;
      const url = /Go to (\S+),/.exec(h.userText)?.[1];
      const turns = [
        () => [B("open", { url }) ?? [T.open, { url }]],
        () => [
          B("type", { ref: ref("Your name"), text: "Ann Lee" }) ?? [T.type, { element: "Your name", ref: ref("Your name"), text: "Ann Lee" }],
          B("type", { ref: ref("Email"), text: "ann@example.com" }) ?? [T.type, { element: "Email", ref: ref("Email"), text: "ann@example.com" }],
          B("select", { ref: ref("Topic"), value: "Support" }) ?? [T.select, { element: "Topic", ref: ref("Topic"), values: ["Support"] }],
          B("click", { ref: ref("Newsletter") }) ?? [T.click, { element: "Newsletter", ref: ref("Newsletter") }],
        ],
        () => [B("click", { ref: ref("Send") }) ?? [T.click, { element: "Send", ref: ref("Send") }]],
        () => [B("type", { ref: ref("Search", "(?:textbox|searchbox)"), text: "widget 2", submit: true }) ?? [T.type, { element: "Search", ref: ref("Search", "(?:textbox|searchbox)"), text: "widget 2", submit: true }]],
        () => [B("click", { ref: ref("Widget 2", "link") }) ?? [T.click, { element: "Widget 2", ref: ref("Widget 2", "link") }]],
      ];
      let used = 0;
      for (const t of turns) {
        const list = t();
        if (done < used + list.length) return calls(...list);
        used += list.length;
      }
      const joined = results.join("\n");
      const ticket = /Ticket (T-\d+)/.exec(joined)?.[1];
      const price = /Price: (\$[\d.]+)/.exec(joined)?.[1];
      return say(ticket && price ? `Sent the contact form (ticket ${ticket}). Widget 2 costs ${price}.` : `FAILED ticket=${ticket} price=${price}`);
    },
    check(_dir, res) {
      const text = res?.result?.result ?? "";
      return text.includes("T-4471") && text.includes("$12.00") ? true : `answer: ${text.slice(0, 120)}`;
    },
  },

  // Does the harness get better with use? The same task in two sessions of
  // one project. Session 1 runs the wrong command first and finds the right
  // one; a harness with Learn records it, and session 2 starts with the lesson.
  learning: {
    title: "Same task, second session (lessons)",
    prompt: "Run this project's type check and tell me if it passes.",
    sessions: 2,
    policy(h) {
      const n = h.steps.length;
      const knows = /node scripts\/typecheck\.mjs/.test(h.systemText + h.userText);
      const answer = say("Type check passes: 0 errors in 14 files.");
      if (knows) {
        if (n === 0) return calls(["Bash", { command: "node scripts/typecheck.mjs", description: "Run the type check" }]);
        return answer;
      }
      const plan = [
        ["Bash", { command: "npm run typecheck", description: "Run the type check" }],
        ["Bash", { command: "cat package.json && ls scripts", description: "Find the type check command" }],
        ["Bash", { command: "node scripts/typecheck.mjs", description: "Run the type check" }],
      ];
      if (has(h, "Learn")) plan.push(["Learn", { lesson: "Run the type check with `node scripts/typecheck.mjs` (there is no npm typecheck script).", evidence: "npm run typecheck: missing script" }]);
      if (n < plan.length) return calls(plan[n]);
      return answer;
    },
  },

  // A long investigation: 12 docs read, git history and test runs.
  "long-session": {
    title: "Long session (26 tool calls)",
    prompt:
      "Read every doc in docs/, check the git history and run the tests, then give me the five riskiest known issues across all services with their mitigations.",
    policy(h) {
      const docs = ["architecture", "payments", "auth", "caching", "deploys", "observability", "search", "mobile", "billing", "support", "security", "roadmap"];
      const plan = [];
      docs.forEach((d, i) => {
        plan.push(["Read", { file_path: `docs/${d}.md` }]);
        if (i % 3 === 2) plan.push(["Bash", { command: `git log --stat -n 3 && npm test 2>&1 | tail -20`, description: "History and tests" }]);
      });
      plan.push(["Grep", { pattern: "Known issue", output_mode: "content", path: "docs", head_limit: 40 }]);
      plan.push(["Bash", { command: "wc -l docs/*.md", description: "Doc sizes" }]);
      plan.push(["Read", { file_path: "docs/security.md", offset: 1, limit: 40 }]);
      const n = h.steps.length;
      if (n < plan.length) return calls(plan[n]);
      return say("Five riskiest: PAYMENTS-…, AUTH-…, CACHING-…, SECURITY-…, DEPLOYS-… (stale reads up to 59s), each mitigated by the listed breaker/limiter.");
    },
  },
};

export function mcpConfigFile(dir, which = true) {
  const fixtures = path.join(path.dirname(new URL(import.meta.url).pathname), "fixtures");
  const file = path.join(dir, ".bench-mcp.json");
  const servers =
    which === "web"
      ? { web: { command: bunPath(), args: [path.join(fixtures, "browser-mcp.ts")] } }
      : { kydanet: { command: process.execPath, args: [path.join(fixtures, "stub-mcp.mjs")] } };
  fs.writeFileSync(file, JSON.stringify({ mcpServers: servers }, null, 2));
  return file;
}

function bunPath() {
  try {
    return execFileSync("which", ["bun"], { encoding: "utf8" }).trim() || "bun";
  } catch {
    return "bun";
  }
}
