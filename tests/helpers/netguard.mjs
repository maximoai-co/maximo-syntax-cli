/**
 * Preload for CLI tests: records every outbound HTTP request the CLI makes
 * and refuses those that leave this machine, so tests never touch the
 * internet. Each request is appended to NETGUARD_FILE as one JSON line:
 *   { via, host, path, auth }
 * `auth` is true when the request carried an Authorization or x-api-key header.
 */
import fs from "node:fs";
import http from "node:http";
import https from "node:https";

const outFile = process.env.NETGUARD_FILE;
const LOOPBACK = /^(127\.0\.0\.1|localhost|\[::1\]|::1)(:\d+)?$/i;

function record(entry) {
  if (!outFile) return;
  try {
    fs.appendFileSync(outFile, JSON.stringify(entry) + "\n");
  } catch {}
}

function hasAuth(headers) {
  if (!headers) return false;
  const keys = typeof headers.keys === "function" ? [...headers.keys()] : Object.keys(headers);
  return keys.some((k) => /^(authorization|x-api-key)$/i.test(k));
}

function describe(args) {
  const [a, b] = args;
  let host = "";
  let path = "";
  let headers;
  if (typeof a === "string" || a instanceof URL) {
    const u = new URL(String(a));
    host = u.host;
    path = u.pathname + u.search;
  } else if (a && typeof a === "object") {
    host = a.host || (a.hostname ? a.hostname + (a.port ? `:${a.port}` : "") : "");
    path = a.path || "";
    headers = a.headers;
  }
  if (b && typeof b === "object" && typeof b !== "function") {
    if (b.hostname || b.host) host = b.host || b.hostname + (b.port ? `:${b.port}` : "");
    if (b.path) path = b.path;
    if (b.headers) headers = b.headers;
  }
  return { host, path, headers };
}

const origHttpRequest = http.request;

for (const [mod, via] of [
  [http, "http"],
  [https, "https"],
]) {
  for (const fn of ["request", "get"]) {
    const orig = mod[fn];
    mod[fn] = function guarded(...args) {
      const { host, path, headers } = describe(args);
      const local = LOOPBACK.test(host);
      record({ via, host, path, auth: hasAuth(headers) });
      if (local) return orig.apply(this, args);
      // Send the request to a closed local port so it fails like an offline
      // machine would, through the caller's normal error handling.
      const cb = args.find((x) => typeof x === "function");
      return origHttpRequest({ host: "127.0.0.1", port: 1, path: "/", method: "GET" }, cb);
    };
  }
}

const origFetch = globalThis.fetch;
globalThis.fetch = function guardedFetch(input, init) {
  const url = new URL(typeof input === "string" || input instanceof URL ? String(input) : input.url);
  let auth = false;
  try {
    auth = hasAuth(new Headers(init?.headers ?? (typeof input === "object" ? input.headers : undefined)));
  } catch {}
  record({ via: "fetch", host: url.host, path: url.pathname + url.search, auth });
  if (LOOPBACK.test(url.host)) return origFetch.call(this, input, init);
  return Promise.reject(new TypeError(`fetch failed (blocked by test netguard): ${url.host}`));
};
