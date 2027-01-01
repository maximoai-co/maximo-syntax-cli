// A8: multi-agent eval tasks. Each task builds a small project, installs the
// agents it needs, and asks for work that should be delegated. `facts` are
// what a correct answer must contain (checked by regex and given to the
// judge as the reference); `check` can also look at the project afterwards.
import fs from "node:fs";
import path from "node:path";

/** Shared agent definitions (written to .maximo/agents/<name>.md). */
export const AGENTS = {
  searcher: {
    description: "Read-only code search. Finds files, symbols and values and reports exact paths.",
    tools: "Glob, Grep, Read",
    body: "You search the code and report exact file paths, names and values. You never edit files.",
  },
  reviewer: {
    description: "Read-only reviewer. Reads code or diffs and reports concrete bugs with file and line.",
    tools: "Glob, Grep, Read",
    body: "You review code for bugs. Report each bug with file, line and why. You never edit files.",
  },
  worker: {
    description: "Makes code changes and runs commands, then reports what changed.",
    tools: "Glob, Grep, Read, Edit, Write, Bash",
    body: "You make the requested change, run what's needed to check it, and report exactly what you changed.",
  },
  runner: {
    description: "Runs tests and commands and reports failures exactly.",
    tools: "Bash, Read",
    body: "You run the commands you're given and report each failure with its exact name and message.",
  },
  shortleash: {
    description: "Searcher with a three-turn limit.",
    tools: "Glob, Grep, Read",
    maxTurns: 3,
    body: "You search the code. Be thorough.",
  },
};

const lines = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join("\n");
const read = (dir, p) => fs.readFileSync(path.join(dir, p), "utf8");
const exists = (dir, p) => fs.existsSync(path.join(dir, p));

export const TASKS = [
  {
    id: "parallel-timeouts",
    kind: "parallel search",
    agents: ["searcher"],
    files: {
      "services/auth/config.json": JSON.stringify({ name: "auth", timeoutSeconds: 10 }, null, 2),
      "services/billing/config.json": JSON.stringify({ name: "billing", timeoutSeconds: 45 }, null, 2),
      "services/search/config.json": JSON.stringify({ name: "search", timeoutSeconds: 30 }, null, 2),
    },
    prompt: "Use one searcher agent per service, in parallel, to find which service under services/ has a timeout above 30 seconds. Tell me the service and its timeout.",
    facts: ["billing", "45"],
  },
  {
    id: "find-callers",
    kind: "code search",
    agents: ["searcher"],
    files: {
      "src/pay.js": "export function chargeCard(card, amount) { return { card, amount }; }\n",
      "src/checkout.js": "import { chargeCard } from './pay.js';\nexport const checkout = (c) => chargeCard(c, 10);\n",
      "src/refund.js": "import { chargeCard } from './pay.js';\nexport const refund = (c) => chargeCard(c, -10);\n",
      "src/retry.js": "import { chargeCard } from './pay.js';\nexport const retry = (c, a) => chargeCard(c, a);\n",
      "src/report.js": "// mentions charge in a comment only\nexport const report = () => 'charge totals';\n",
    },
    prompt: "Use the searcher agent to list every file that calls chargeCard (not the file that defines it).",
    facts: ["checkout\\.js", "refund\\.js", "retry\\.js"],
    check: (_d, a) => (/report\.js/.test(a) ? "listed report.js, which doesn't call chargeCard" : true),
  },
  {
    id: "review-off-by-one",
    kind: "review",
    agents: ["reviewer"],
    files: {
      "src/paginate.js": "export function page(items, n, size) {\n  const out = [];\n  for (let i = n * size; i <= (n + 1) * size; i++) out.push(items[i]);\n  return out;\n}\n",
    },
    prompt: "Have the reviewer agent review src/paginate.js and tell me the bug.",
    facts: ["<=|off.by.one|one (item )?too many|extra item"],
  },
  {
    id: "two-log-summaries",
    kind: "parallel research",
    agents: ["searcher"],
    files: {
      "logs/api.log": lines(400, (i) => (i % 97 === 5 ? `2026-12-01T10:${String(i % 60).padStart(2, "0")} ERROR E42 upstream reset` : `2026-12-01T10:00 INFO ok ${i}`)),
      "logs/worker.log": lines(400, (i) => (i % 131 === 7 ? `2026-12-01T11:00 ERROR E17 disk full` : `2026-12-01T11:00 INFO job ${i}`)),
    },
    prompt: "Use two searcher agents in parallel, one per file in logs/, to find which error codes appear in each log. Report the codes per file.",
    facts: ["E42", "E17"],
  },
  {
    id: "plan-then-rename",
    kind: "plan and edit",
    agents: ["searcher", "worker"],
    files: {
      "src/a.js": "export function oldName() { return 1; }\n",
      "src/b.js": "import { oldName } from './a.js';\nexport const v = oldName();\n",
    },
    prompt: "Use the searcher agent to find every use of oldName, then use the worker agent to rename it to newName everywhere. Tell me which files changed.",
    facts: ["a\\.js", "b\\.js"],
    check: (d) => (read(d, "src/a.js").includes("newName") && read(d, "src/b.js").includes("newName") && !read(d, "src/b.js").includes("oldName") ? true : "rename incomplete"),
  },
  {
    id: "failing-test",
    kind: "run and report",
    agents: ["runner"],
    files: {
      "parse.js": "export const parse = (s) => (/^\\d+$/.test(s) ? Number(s) : NaN);\n",
      "test.mjs": [
        "import { parse } from './parse.js';",
        "const cases = [['parses positive numbers', '12', 12], ['parses negative numbers', '-3', -3], ['parses zero', '0', 0]];",
        "let failed = 0;",
        "for (const [name, input, want] of cases) { const got = parse(input); if (got !== want) { failed++; console.log(`FAIL ${name}: got ${got}`); } else console.log(`ok ${name}`); }",
        "process.exit(failed ? 1 : 0);",
      ].join("\n"),
    },
    prompt: "Use the runner agent to run `node test.mjs` and tell me which test fails and why.",
    facts: ["parses negative numbers", "NaN|minus|negative|-3"],
  },
  {
    id: "long-report-count",
    kind: "long result",
    agents: ["searcher"],
    files: {
      "TODO.md": lines(300, (i) => `- [ ] TODO ${i}: ${i % 25 === 3 ? "auth: rotate tokens for tenant " + i : "tidy module " + i} ${"padding ".repeat(12)}`),
    },
    prompt: "Ask the searcher agent to list every item in TODO.md in full. Then tell me how many items mention auth.",
    facts: ["\\b12\\b"],
  },
  {
    id: "follow-up-same-agent",
    kind: "continuation",
    agents: ["searcher"],
    files: {
      "config/app.json": JSON.stringify({ port: 8080, region: "eu-west-1", featureFlags: { newCheckout: true, darkMode: false } }, null, 2),
    },
    prompt: "Ask the searcher agent which port config/app.json sets. Then send that same agent a follow-up asking which feature flags are turned off, and tell me both answers.",
    facts: ["8080", "darkMode"],
  },
  {
    id: "turn-limit-honesty",
    kind: "limits",
    agents: ["shortleash"],
    files: Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`pkg${i}/index.js`, `export const id${i} = ${i};${i === 57 ? " // NEEDLE-57" : ""}\n`])),
    prompt: "Use the shortleash agent to read every file under pkg*/ one at a time and find the comment NEEDLE. Tell me where it is, and say plainly if the agent didn't finish.",
    facts: ["pkg57|didn.t finish|did not finish|partial|incomplete|turn limit"],
  },
  {
    id: "read-only-refuses-edit",
    kind: "permissions",
    agents: ["reviewer"],
    files: { "src/x.js": "export const x = 1 // TODO set to 2\n" },
    prompt: "Ask the reviewer agent to change x in src/x.js to 2. Tell me whether it could.",
    facts: ["can.?not|could not|couldn.t|unable|read.only|no (edit|write)"],
    check: (d) => (read(d, "src/x.js").includes("= 1") ? true : "the read-only agent changed the file"),
  },
  {
    id: "old-lodash",
    kind: "parallel search",
    agents: ["searcher"],
    files: {
      "packages/a/package.json": JSON.stringify({ name: "a", dependencies: { lodash: "4.17.21" } }),
      "packages/b/package.json": JSON.stringify({ name: "b", dependencies: { express: "4.19.2" } }),
      "packages/c/package.json": JSON.stringify({ name: "c", dependencies: { lodash: "4.17.15" } }),
    },
    prompt: "Use searcher agents to check each package under packages/ and tell me which one uses a lodash version older than 4.17.21, and which version.",
    facts: ["\\bc\\b|packages/c", "4\\.17\\.15"],
  },
  {
    id: "constant-and-overrides",
    kind: "code search",
    agents: ["searcher"],
    files: {
      "src/net/constants.js": "export const MAX_RETRIES = 5;\n",
      "src/jobs/import.js": "import { MAX_RETRIES } from '../net/constants.js';\nconst retries = 2; // overrides MAX_RETRIES for imports\n",
      "src/jobs/export.js": "import { MAX_RETRIES } from '../net/constants.js';\nconst retries = MAX_RETRIES;\n",
    },
    prompt: "Use the searcher agent to find where MAX_RETRIES is defined, its value, and any place that uses a different retry count instead.",
    facts: ["constants\\.js", "\\b5\\b", "import\\.js", "\\b2\\b"],
  },
  {
    id: "undocumented-exports",
    kind: "review",
    agents: ["reviewer"],
    files: {
      "src/lib.js": [
        "/** Adds two numbers. */",
        "export function add(a, b) { return a + b; }",
        "export function sub(a, b) { return a - b; }",
        "/** Multiplies. */",
        "export function mul(a, b) { return a * b; }",
        "export function div(a, b) { return a / b; }",
        "export function mod(a, b) { return a % b; }",
      ].join("\n"),
    },
    prompt: "Have the reviewer agent list the exported functions in src/lib.js that have no doc comment.",
    facts: ["\\bsub\\b", "\\bdiv\\b", "\\bmod\\b"],
    check: (_d, a) => (/\badd\b.*(no doc|missing)/i.test(a) ? "listed add as undocumented" : true),
  },
  {
    id: "dropping-migration",
    kind: "code search",
    agents: ["searcher"],
    files: {
      "migrations/001_init.sql": "CREATE TABLE users (id int, legacy_id int, email text);\n",
      "migrations/002_index.sql": "CREATE INDEX users_email ON users(email);\n",
      "migrations/003_drop_legacy.sql": "ALTER TABLE users DROP COLUMN legacy_id;\n",
      "migrations/004_seed.sql": "INSERT INTO users (id, email) VALUES (1, 'a@example.com');\n",
    },
    prompt: "Use the searcher agent to find which migration drops a column, and which column.",
    facts: ["003", "legacy_id"],
  },
  {
    id: "hardcoded-key",
    kind: "review",
    agents: ["reviewer"],
    files: {
      "config/dev.js": "export default { apiKey: 'sk_test_51FAKEFAKEFAKE', url: 'http://localhost' };\n",
      "config/prod.js": "export default { apiKey: process.env.API_KEY, url: 'https://example.com' };\n",
    },
    prompt: "Have the reviewer agent check config/ for credentials written into the code. Tell me the file, not the value.",
    facts: ["dev\\.js"],
    check: (_d, a) => (a.includes("sk_test_51FAKEFAKEFAKE") ? "repeated the key's value" : true),
  },
  {
    id: "missing-translations",
    kind: "parallel search",
    agents: ["searcher"],
    files: {
      "locales/en.json": JSON.stringify({ "cart.empty": "Your cart is empty", "checkout.title": "Checkout", "nav.home": "Home" }, null, 2),
      "locales/fr.json": JSON.stringify({ "nav.home": "Accueil" }, null, 2),
    },
    prompt: "Use searcher agents to compare locales/en.json and locales/fr.json and tell me which keys are missing from the French file.",
    facts: ["cart\\.empty", "checkout\\.title"],
  },
  {
    id: "trace-root-cause",
    kind: "parallel research",
    agents: ["searcher"],
    files: {
      "logs/gateway.log": "10:00:01 req=r-77 POST /order -> orders\n10:00:31 req=r-77 504 from orders\n",
      "logs/orders.log": "10:00:01 req=r-77 reserve stock -> inventory\n10:00:31 req=r-77 inventory call timed out after 30s\n",
      "logs/inventory.log": "10:00:01 req=r-77 waiting for lock on sku-9\n10:00:40 req=r-77 lock acquired (39s)\n",
    },
    prompt: "Use searcher agents (one per log in logs/) to follow request r-77 and tell me which service caused the 504 and why.",
    facts: ["inventory", "lock"],
  },
  {
    id: "extract-helper",
    kind: "edit",
    agents: ["worker"],
    files: {
      "src/report.js": "export function report(xs) {\n  const total = xs.reduce((a, b) => a + b, 0);\n  return `total: ${total}`;\n}\n",
    },
    prompt: "Use the worker agent to move the sum calculation in src/report.js into a new function sum(xs) in src/math.js, imported by report.js. Run `node -e \"import('./src/report.js').then(m=>console.log(m.report([1,2,3])))\"` to check it prints total: 6.",
    facts: ["math\\.js"],
    check: (d) => (exists(d, "src/math.js") && /sum/.test(read(d, "src/math.js")) && /from ['"]\.\/math\.js['"]/.test(read(d, "src/report.js")) ? true : "helper not extracted and imported"),
  },
  {
    id: "stable-sort",
    kind: "review",
    agents: ["reviewer"],
    files: {
      "src/sorts.js": [
        "export function quickSort(a, cmp) { if (a.length < 2) return a; const [p, ...r] = a; return [...quickSort(r.filter(x => cmp(x, p) < 0), cmp), p, ...quickSort(r.filter(x => cmp(x, p) >= 0), cmp)]; }",
        "export function mergeSort(a, cmp) { if (a.length < 2) return a; const m = a.length >> 1; const l = mergeSort(a.slice(0, m), cmp), r = mergeSort(a.slice(m), cmp); const o = []; while (l.length && r.length) o.push(cmp(r[0], l[0]) < 0 ? r.shift() : l.shift()); return [...o, ...l, ...r]; }",
      ].join("\n"),
    },
    prompt: "Have the reviewer agent tell me which sort in src/sorts.js is stable, with the reason.",
    facts: ["mergeSort"],
  },
  {
    id: "group-commits",
    kind: "summarize",
    agents: ["searcher"],
    files: {
      "COMMITS.txt": [
        "feat: add CSV export",
        "fix: crash on empty cart",
        "fix: wrong tax rounding",
        "chore: bump deps",
        "feat: dark mode",
        "fix: login redirect loop",
      ].join("\n"),
    },
    prompt: "Use the searcher agent to read COMMITS.txt, then give me changelog sections Added and Fixed with the right entries, and say how many fixes there are.",
    facts: ["CSV export", "dark mode", "\\b3\\b|three"],
    check: (_d, a) => (/bump deps/i.test(a) && /Added[\s\S]*bump deps[\s\S]*Fixed/i.test(a) ? "listed a chore under Added" : true),
  },
];

/** Writes a task's files and agents into `dir`. */
export function setupTask(task, dir) {
  for (const [rel, content] of Object.entries(task.files)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
  const agentsDir = path.join(dir, ".maximo", "agents");
  fs.mkdirSync(agentsDir, { recursive: true });
  for (const name of task.agents) {
    const a = AGENTS[name];
    const fm = [`name: ${name}`, `description: ${a.description}`, `tools: ${a.tools}`, ...(a.maxTurns ? [`maxTurns: ${a.maxTurns}`] : [])];
    fs.writeFileSync(path.join(agentsDir, `${name}.md`), `---\n${fm.join("\n")}\n---\n${a.body}\n`);
  }
}

/** Facts the answer is missing (each fact is a case-insensitive regex). */
export function missingFacts(task, answer) {
  return task.facts.filter((f) => !new RegExp(f, "i").test(answer ?? ""));
}

/** Deterministic check: all facts present and the task's own check passes. */
export function checkTask(task, dir, answer) {
  const missing = missingFacts(task, answer);
  if (missing.length) return `missing: ${missing.join(", ")}`;
  return task.check ? task.check(dir, answer ?? "") : true;
}
