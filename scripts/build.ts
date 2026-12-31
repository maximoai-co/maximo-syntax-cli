/**
 * Maximo Syntax build script — bundles the TypeScript source into a single
 * distributable JS file using Bun's bundler.
 *
 * Handles:
 * - bun:bundle feature() flags → all false (disables internal-only features)
 * - MACRO.* globals → inlined version/build-time constants
 * - src/ path aliases
 */

import { readFileSync } from "fs";

const pkg = JSON.parse(readFileSync("./package.json", "utf-8"));
const version = pkg.version;
const isDevelopmentBuild = process.argv.includes("--dev");
const isStandaloneBuild = process.argv.includes("--standalone");
const buildNodeEnv = isDevelopmentBuild ? "development" : "production";

// Bun can otherwise infer NODE_ENV=development while bundling from a
// checkout. Make the build mode explicit so release artifacts never inherit
// the environment of the machine that produced them.
process.env.NODE_ENV = buildNodeEnv;

// Feature flags for the open build.
// Most Anthropic-internal features stay off. TRANSCRIPT_CLASSIFIER is enabled
// so Maximo ships auto mode (LLM permission classifier) for Maximo AI /
// MyTabulon logins. Do not flip unrelated flags without verifying those
// subsystems work in the open tree.
const featureFlags: Record<string, boolean> = {
  VOICE_MODE: true,
  PROACTIVE: false,
  KAIROS: false,
  BRIDGE_MODE: false,
  DAEMON: false,
  AGENT_TRIGGERS: false,
  MONITOR_TOOL: false,
  ABLATION_BASELINE: false,
  DUMP_SYSTEM_PROMPT: false,
  CACHED_MICROCOMPACT: false,
  // A14: orchestrator mode is compiled in; it stays off unless turned on.
  COORDINATOR_MODE: true,
  CONTEXT_COLLAPSE: false,
  COMMIT_ATTRIBUTION: false,
  TEAMMEM: false,
  UDS_INBOX: false,
  BG_SESSIONS: false,
  AWAY_SUMMARY: false,
  TRANSCRIPT_CLASSIFIER: true,
  WEB_BROWSER_TOOL: false,
  // Fullscreen transcript focus/navigation/copy/raw-view UX is supported by
  // the open tree and is part of Maximo Syntax's public interaction model.
  MESSAGE_ACTIONS: true,
  BUDDY: false,
  CHICAGO_MCP: false,
  COWORKER_TYPE_TELEMETRY: false,
};

// Compile-time feature() constants. Bun replaces feature("X") with true/false
// during bundling based on this list — the bun:bundle plugin shim alone is not
// enough because Bun DCE's the false branch before the plugin runs.
const enabledFeatures = Object.entries(featureFlags)
  .filter(([, on]) => on)
  .map(([name]) => name);

const result = await Bun.build({
  entrypoints: ["./src/entrypoints/cli.tsx"],
  outdir: "./dist",
  target: "node",
  format: "esm",
  splitting: false,
  sourcemap: "external",
  minify: !isDevelopmentBuild,
  naming: isStandaloneBuild ? "cli-standalone.mjs" : "cli.mjs",
  // @ts-expect-error Bun.BuildConfig.features is supported at runtime (bun:bundle DCE)
  features: enabledFeatures,
  define: {
    // MACRO.* build-time constants
    // Keep the internal compatibility version high enough to pass
    // first-party minimum-version guards, but expose the real package
    // version separately in Maximo Syntax branding.
    "MACRO.VERSION": JSON.stringify("99.0.0"),
    "MACRO.DISPLAY_VERSION": JSON.stringify(version),
    "MACRO.BUILD_TIME": JSON.stringify(new Date().toISOString()),
    "process.env.NODE_ENV": JSON.stringify(buildNodeEnv),
    // Distribution package identifiers. These MUST be defined so the updater,
    // installer, and doctor diagnostics reference Maximo's own packages instead
    // of falling back to @anthropic-ai/claude-code (which would make the two
    // CLIs fight over the same global install).
    "MACRO.PACKAGE_URL": JSON.stringify("@maximoai/maximo-syntax-cli"),
    "MACRO.NATIVE_PACKAGE_URL": JSON.stringify(
      "@maximoai/maximo-syntax-cli-native"
    ),
    "MACRO.ISSUES_EXPLAINER": JSON.stringify(
      "report the issue at https://github.com/maximoai-co/maximo-syntax-cli/issues"
    ),
  },
  plugins: [
    {
      name: "bun-bundle-shim",
      setup(build) {
        const internalFeatureStubModules = new Map([
          [
            "../daemon/workerRegistry.js",
            'export async function runDaemonWorker() { throw new Error("Daemon worker is unavailable in the open build."); }',
          ],
          [
            "../daemon/main.js",
            'export async function daemonMain() { throw new Error("Daemon mode is unavailable in the open build."); }',
          ],
          [
            "../cli/bg.js",
            `
export async function psHandler() { throw new Error("Background sessions are unavailable in the open build."); }
export async function logsHandler() { throw new Error("Background sessions are unavailable in the open build."); }
export async function attachHandler() { throw new Error("Background sessions are unavailable in the open build."); }
export async function killHandler() { throw new Error("Background sessions are unavailable in the open build."); }
export async function handleBgFlag() { throw new Error("Background sessions are unavailable in the open build."); }
`,
          ],
          [
            "../cli/handlers/templateJobs.js",
            'export async function templatesMain() { throw new Error("Template jobs are unavailable in the open build."); }',
          ],
          [
            "../environment-runner/main.js",
            'export async function environmentRunnerMain() { throw new Error("Environment runner is unavailable in the open build."); }',
          ],
          [
            "../self-hosted-runner/main.js",
            'export async function selfHostedRunnerMain() { throw new Error("Self-hosted runner is unavailable in the open build."); }',
          ],
        ] as const);

        // Resolve `import { feature } from 'bun:bundle'` to a shim
        build.onResolve({ filter: /^bun:bundle$/ }, () => ({
          path: "bun:bundle",
          namespace: "bun-bundle-shim",
        }));
        build.onLoad({ filter: /.*/, namespace: "bun-bundle-shim" }, () => ({
          // Whitelist only explicitly enabled flags — default false for safety.
          contents: `const FLAGS = ${JSON.stringify(featureFlags)};
export function feature(name) { return FLAGS[name] === true; }`,
          loader: "js",
        }));

        build.onResolve(
          {
            filter:
              /^\.\.\/(daemon\/workerRegistry|daemon\/main|cli\/bg|cli\/handlers\/templateJobs|environment-runner\/main|self-hosted-runner\/main)\.js$/,
          },
          (args) => {
            if (!internalFeatureStubModules.has(args.path)) return null;
            return {
              path: args.path,
              namespace: "internal-feature-stub",
            };
          }
        );
        build.onLoad(
          { filter: /.*/, namespace: "internal-feature-stub" },
          (args) => ({
            contents: internalFeatureStubModules.get(args.path) ?? "export {}",
            loader: "js",
          })
        );

        // Resolve react/compiler-runtime to the standalone package
        build.onResolve({ filter: /^react\/compiler-runtime$/ }, () => ({
          path: "react/compiler-runtime",
          namespace: "react-compiler-shim",
        }));
        build.onLoad(
          { filter: /.*/, namespace: "react-compiler-shim" },
          () => ({
            contents: `export function c(size) { return new Array(size).fill(Symbol.for('react.memo_cache_sentinel')); }`,
            loader: "js",
          })
        );

        // NOTE: @opentelemetry/* kept as external deps (too many named exports to stub)

        // Resolve native addon and missing snapshot imports to stubs
        for (const mod of [
          "audio-capture-napi",
          "audio-capture.node",
          "image-processor-napi",
          "modifiers-napi",
          "url-handler-napi",
          "color-diff-napi",
          "@anthropic-ai/mcpb",
          "@ant/claude-for-chrome-mcp",
          "@anthropic-ai/sandbox-runtime",
          "asciichart",
          "plist",
          "cacache",
          "fuse",
          "code-excerpt",
          "stack-utils",
        ]) {
          build.onResolve({ filter: new RegExp(`^${mod}$`) }, () => ({
            path: mod,
            namespace: "native-stub",
          }));
        }
        build.onLoad({ filter: /.*/, namespace: "native-stub" }, () => ({
          // Comprehensive stub that handles any named export via Proxy
          contents: `
const noop = () => null;
const noopClass = class {};
const handler = {
  get(_, prop) {
    if (prop === '__esModule') return true;
    if (prop === 'default') return new Proxy({}, handler);
    if (prop === 'ExportResultCode') return { SUCCESS: 0, FAILED: 1 };
    if (prop === 'resourceFromAttributes') return () => ({});
    if (prop === 'SandboxRuntimeConfigSchema') return { parse: () => ({}) };
    return noop;
  }
};
const stub = new Proxy(noop, handler);
export default stub;
export const __stub = true;
// Named exports for all known imports
export const SandboxViolationStore = null;
export const SandboxManager = new Proxy({}, { get: () => noop });
export const SandboxRuntimeConfigSchema = { parse: () => ({}) };
export const BROWSER_TOOLS = [];
export const getMcpConfigForManifest = noop;
export const ColorDiff = null;
export const ColorFile = null;
export const getSyntaxTheme = noop;
export const plot = noop;
export const createMaximoForChromeMcpServer = noop;
// OpenTelemetry exports
export const ExportResultCode = { SUCCESS: 0, FAILED: 1 };
export const resourceFromAttributes = noop;
export const Resource = noopClass;
export const SimpleSpanProcessor = noopClass;
export const BatchSpanProcessor = noopClass;
export const NodeTracerProvider = noopClass;
export const BasicTracerProvider = noopClass;
export const OTLPTraceExporter = noopClass;
export const OTLPLogExporter = noopClass;
export const OTLPMetricExporter = noopClass;
export const PrometheusExporter = noopClass;
export const LoggerProvider = noopClass;
export const SimpleLogRecordProcessor = noopClass;
export const BatchLogRecordProcessor = noopClass;
export const MeterProvider = noopClass;
export const PeriodicExportingMetricReader = noopClass;
export const trace = { getTracer: () => ({ startSpan: () => ({ end: noop, setAttribute: noop, setStatus: noop, recordException: noop }) }) };
export const context = { active: noop, with: (_, fn) => fn() };
export const SpanStatusCode = { OK: 0, ERROR: 1, UNSET: 2 };
export const ATTR_SERVICE_NAME = 'service.name';
export const ATTR_SERVICE_VERSION = 'service.version';
export const SEMRESATTRS_SERVICE_NAME = 'service.name';
export const SEMRESATTRS_SERVICE_VERSION = 'service.version';
export const AggregationTemporality = { CUMULATIVE: 0, DELTA: 1 };
export const DataPointType = { HISTOGRAM: 0, SUM: 1, GAUGE: 2 };
export const InstrumentType = { COUNTER: 0, HISTOGRAM: 1, UP_DOWN_COUNTER: 2 };
export const PushMetricExporter = noopClass;
export const SeverityNumber = {};
`,
          loader: "js",
        }));

        // Resolve .md and .txt file imports to empty string stubs
        build.onResolve({ filter: /\.(md|txt)$/ }, (args) => ({
          path: args.path,
          namespace: "text-stub",
        }));
        build.onLoad({ filter: /.*/, namespace: "text-stub" }, () => ({
          contents: `export default '';`,
          loader: "js",
        }));
      },
    },
  ],
  external: isStandaloneBuild ? [
    // Optional image resizer (optionalDependency). Loaded at runtime when
    // installed; without it, images go through unresized as before.
    "sharp",
    // Optional provider/telemetry adapters are loaded only when explicitly
    // configured and are not installed in the public checkout by default.
    "@aws-sdk/client-bedrock",
    "@aws-sdk/client-sts",
    "@azure/identity",
    "@opentelemetry/exporter-trace-otlp-http",
    "@opentelemetry/exporter-trace-otlp-proto",
    "@opentelemetry/exporter-logs-otlp-proto",
    "@opentelemetry/exporter-logs-otlp-grpc",
    "@opentelemetry/exporter-metrics-otlp-proto",
    "@opentelemetry/exporter-metrics-otlp-grpc",
    "@opentelemetry/exporter-metrics-otlp-http",
    "@opentelemetry/exporter-prometheus",
  ] : [
    // Optional image resizer (optionalDependency). Loaded at runtime when
    // installed; without it, images go through unresized as before.
    "sharp",
    // OpenTelemetry — too many named exports to stub, kept external
    "@opentelemetry/api",
    "@opentelemetry/api-logs",
    "@opentelemetry/core",
    "@opentelemetry/exporter-trace-otlp-grpc",
    "@opentelemetry/exporter-trace-otlp-http",
    "@opentelemetry/exporter-trace-otlp-proto",
    "@opentelemetry/exporter-logs-otlp-http",
    "@opentelemetry/exporter-logs-otlp-proto",
    "@opentelemetry/exporter-logs-otlp-grpc",
    "@opentelemetry/exporter-metrics-otlp-proto",
    "@opentelemetry/exporter-metrics-otlp-grpc",
    "@opentelemetry/exporter-metrics-otlp-http",
    "@opentelemetry/exporter-prometheus",
    "@opentelemetry/resources",
    "@opentelemetry/sdk-trace-base",
    "@opentelemetry/sdk-trace-node",
    "@opentelemetry/sdk-logs",
    "@opentelemetry/sdk-metrics",
    "@opentelemetry/semantic-conventions",
    // Cloud provider SDKs
    "@aws-sdk/client-bedrock",
    "@aws-sdk/client-bedrock-runtime",
    "@aws-sdk/client-sts",
    "@aws-sdk/credential-providers",
    "@azure/identity",
    "google-auth-library",
  ],
});

if (!result.success) {
  console.error("Build failed:");
  for (const log of result.logs) {
    console.error(log);
  }
  process.exit(1);
}

console.log(`✓ Built maximo-syntax-cli v${version} → dist/${isStandaloneBuild ? "cli-standalone.mjs" : "cli.mjs"}`);
