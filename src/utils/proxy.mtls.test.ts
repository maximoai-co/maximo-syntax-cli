import { afterAll, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import axios from "axios";

// With a proxy plus custom CA certificates, configureGlobalAgents() adds an
// axios interceptor. For URLs that NO_PROXY bypasses it used to give the
// https-only mTLS agent to plain http:// requests too, which Node refuses
// ("Protocol http: not supported"). This calls the interceptor directly, so
// the check is the same under Bun and Node.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "msc-mtls-"));
const caFile = path.join(tmp, "ca.pem");
fs.writeFileSync(caFile, tls.rootCertificates[0]);
const savedEnv = {
  HTTPS_PROXY: process.env.HTTPS_PROXY,
  https_proxy: process.env.https_proxy,
  NO_PROXY: process.env.NO_PROXY,
  no_proxy: process.env.no_proxy,
  NODE_EXTRA_CA_CERTS: process.env.NODE_EXTRA_CA_CERTS,
};
afterAll(async () => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  // Re-run so the interceptor this test installed is removed again.
  const { configureGlobalAgents } = await import("./proxy.js");
  configureGlobalAgents();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("bypassed http:// requests do not get the https mTLS agent", async () => {
  delete process.env.https_proxy;
  delete process.env.no_proxy;
  process.env.HTTPS_PROXY = "http://127.0.0.1:9";
  process.env.NO_PROXY = "127.0.0.1,localhost";
  process.env.NODE_EXTRA_CA_CERTS = caFile;
  const { configureGlobalAgents } = await import("./proxy.js");
  configureGlobalAgents();

  const handlers = (
    axios.interceptors.request as unknown as {
      handlers: Array<{ fulfilled: (c: Record<string, unknown>) => Record<string, unknown> } | null>;
    }
  ).handlers.filter(Boolean);
  expect(handlers.length).toBeGreaterThan(0);
  const intercept = handlers[handlers.length - 1]!.fulfilled;

  const plain = intercept({ url: "http://127.0.0.1:4318/v1/logs" });
  expect(plain.httpAgent).toBeUndefined();

  const secure = intercept({ url: "https://localhost/v1/logs" });
  expect(secure.httpsAgent?.constructor?.name).toBe("Agent");
  expect((secure.httpsAgent as { protocol?: string }).protocol).toBe("https:");
});
