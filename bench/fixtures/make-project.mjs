// Builds the benchmark workspace: a small Node project with a function used
// across many files, a large server log with one root cause, and a docs folder
// for long reading sessions. Deterministic, so every run sees the same bytes.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

function write(root, rel, text) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

export function makeProject(root) {
  fs.mkdirSync(root, { recursive: true });
  write(root, "package.json", JSON.stringify({ name: "acme-shop", version: "1.4.0", type: "module", scripts: { test: "node --test" } }, null, 2) + "\n");
  // The type check is a plain script, not an npm script (the "learning" scenario).
  write(root, "scripts/typecheck.mjs", 'console.log("typecheck: 0 errors in 14 files");\n');
  write(
    root,
    "src/api/users.js",
    `// User API client.
const cache = new Map();

/** Fetch a user's profile, cached for the lifetime of the process. */
export async function fetchUserData(id) {
  if (!id) throw new Error("user id required");
  if (cache.has(id)) return cache.get(id);
  const user = { id, name: \`User \${id}\`, plan: id % 2 ? "pro" : "free" };
  cache.set(id, user);
  return user;
}

export function clearUserCache() {
  cache.clear();
}
`
  );
  write(
    root,
    "src/api/orders.js",
    `import { fetchUserData } from "./users.js";

export async function ordersFor(userId) {
  const user = await fetchUserData(userId);
  return [{ id: 1, owner: user.name, total: user.plan === "pro" ? 90 : 100 }];
}
`
  );
  write(
    root,
    "src/ui/profile.js",
    `import { fetchUserData } from "../api/users.js";

export async function renderProfile(id) {
  const u = await fetchUserData(id);
  return \`<h1>\${u.name}</h1><p>\${u.plan}</p>\`;
}
`
  );
  write(
    root,
    "src/ui/header.js",
    `import { fetchUserData } from "../api/users.js";

export async function headerGreeting(id) {
  const { name } = await fetchUserData(id);
  return \`Welcome back, \${name}\`;
}
`
  );
  write(
    root,
    "src/jobs/sync.js",
    `import { fetchUserData } from "../api/users.js";

export async function syncUsers(ids) {
  const out = [];
  for (const id of ids) out.push(await fetchUserData(id));
  return out.length;
}
`
  );
  write(
    root,
    "src/index.js",
    `export { fetchUserData, clearUserCache } from "./api/users.js";
export { ordersFor } from "./api/orders.js";
export { renderProfile } from "./ui/profile.js";
export { headerGreeting } from "./ui/header.js";
export { syncUsers } from "./jobs/sync.js";
`
  );
  write(
    root,
    "test/users.test.js",
    `import test from "node:test";
import assert from "node:assert/strict";
import * as api from "../src/index.js";

const load = api.loadUserProfile ?? api.fetchUserData;

test("loads a user", async () => {
  const u = await load(3);
  assert.equal(u.name, "User 3");
});

test("orders use the profile", async () => {
  const [o] = await api.ordersFor(4);
  assert.equal(o.total, 100);
});

test("header greets", async () => {
  assert.equal(await api.headerGreeting(5), "Welcome back, User 5");
});
`
  );

  // A 4,000-line server log: noise, warnings, and one root cause that
  // cascades into 500s.
  const r = rng(42);
  const lines = [];
  const start = Date.UTC(2026, 10, 17, 22, 0, 0);
  const paths = ["/api/orders", "/api/users/me", "/api/cart", "/api/checkout", "/healthz", "/api/search"];
  for (let i = 0; i < 4000; i++) {
    const ts = new Date(start + i * 900).toISOString();
    const rid = `req_${(100000 + i).toString(36)}`;
    const p = paths[Math.floor(r() * paths.length)];
    let line;
    if (i === 2417) line = `${ts} ERROR [db] ${rid} pool exhausted: 20/20 connections busy (timeout 5000ms) while handling POST /api/checkout`;
    else if (i > 2417 && r() < 0.18) line = `${ts} ERROR [http] ${rid} 500 Internal Server Error ${p} cause=PoolTimeoutError: pool exhausted`;
    else if (r() < 0.04) line = `${ts} WARN  [cache] ${rid} slow cache read ${Math.floor(r() * 400 + 100)}ms ${p}`;
    else line = `${ts} INFO  [http] ${rid} ${r() < 0.5 ? "GET" : "POST"} ${p} 200 ${Math.floor(r() * 120 + 8)}ms`;
    lines.push(line);
  }
  write(root, "logs/server.log", lines.join("\n") + "\n");

  // Docs for long reading sessions (~2.5k tokens each).
  const topics = ["architecture", "payments", "auth", "caching", "deploys", "observability", "search", "mobile", "billing", "support", "security", "roadmap"];
  topics.forEach((t, k) => {
    const rr = rng(100 + k);
    const paras = [];
    paras.push(`# ${t[0].toUpperCase() + t.slice(1)}\n`);
    for (let i = 0; i < 28; i++) {
      const n = Math.floor(rr() * 1000);
      paras.push(
        `## ${t} note ${i + 1}\nThe ${t} service handles request class ${n} through the ${["edge", "core", "worker", "queue"][i % 4]} tier. ` +
          `Owners rotate weekly; the runbook lives in docs/${t}.md#note-${i + 1}. Budget ${n % 97}ms p95, retries ${i % 4}, ` +
          `fallback ${["cache", "replica", "static", "none"][n % 4]}. Known issue ${t.toUpperCase()}-${n}: under load the ${t} tier ` +
          `can return stale data for up to ${n % 60}s; mitigated by the ${["circuit breaker", "rate limiter", "warm pool", "shadow read"][i % 4]}.\n`
      );
    }
    write(root, `docs/${t}.md`, paras.join("\n"));
  });

  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["-c", "user.email=bench@maximoai.co", "-c", "user.name=bench", "add", "-A"], { cwd: root });
  execFileSync("git", ["-c", "user.email=bench@maximoai.co", "-c", "user.name=bench", "commit", "-qm", "acme-shop fixture"], { cwd: root });
  return root;
}
