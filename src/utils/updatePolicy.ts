/**
 * How and when the CLI updates itself (C9).
 *
 *  - Mode "notify" (default): check for a newer release and tell the user;
 *    never install by itself. `maximo update` installs.
 *  - Mode "on-start": install a newer release only when a session starts (or
 *    from the opt-in daily scheduler), never in the middle of a session. The
 *    new version is used from the next launch.
 *  - Mode "background": the previous behaviour, which installs whenever a
 *    check finds a newer release, including the 30-minute check during a
 *    session.
 *
 * Critical security releases (see securityMinVersion below) install in every
 * mode, as before. The OS-level daily scheduler (launchd / cron / Task
 * Scheduler) is registered only when the user opts in.
 *
 * Rollouts come from Maximo's own release metadata: the "maximoUpdate" field
 * in the published package.json of the release a channel points at. Maximo
 * holds a release back or rolls it back by moving the channel's npm dist-tag
 * or by setting maxVersion there; no third-party flag service is involved.
 */
import { isEnvTruthy } from "./envUtils.js";
import { getInitialSettings } from "./settings/settings.js";

export type AutoUpdateMode = "notify" | "on-start" | "background";
export type UpdateTrigger = "startup" | "interval" | "scheduler" | "manual";

const MODES: readonly AutoUpdateMode[] = ["notify", "on-start", "background"];

function readSettings(): Record<string, unknown> {
  try {
    return (getInitialSettings() ?? {}) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export function parseAutoUpdateMode(value: unknown): AutoUpdateMode | undefined {
  if (typeof value !== "string") return undefined;
  const v = value.trim().toLowerCase();
  if (v === "onstart" || v === "on_start" || v === "next-start") return "on-start";
  if (v === "install" || v === "auto") return "background";
  return (MODES as readonly string[]).includes(v) ? (v as AutoUpdateMode) : undefined;
}

/** MAXIMO_SYNTAX_AUTO_UPDATE_MODE, then the autoUpdateMode setting, then "notify". */
export function getAutoUpdateMode(
  env: NodeJS.ProcessEnv = process.env,
  settings: Record<string, unknown> = readSettings()
): AutoUpdateMode {
  return (
    parseAutoUpdateMode(env.MAXIMO_SYNTAX_AUTO_UPDATE_MODE) ??
    parseAutoUpdateMode(settings.autoUpdateMode) ??
    "notify"
  );
}

/** Whether a newer release found by a check of this kind should be installed now. */
export function shouldInstallNow(mode: AutoUpdateMode, trigger: UpdateTrigger): boolean {
  if (trigger === "manual") return true;
  if (mode === "background") return true;
  if (mode === "on-start") return trigger === "startup" || trigger === "scheduler";
  return false;
}

/** The daily OS scheduler is opt-in: autoUpdateScheduler setting or MAXIMO_SYNTAX_AUTO_UPDATE_SCHEDULER=1. */
export function isAutoUpdateSchedulerOptedIn(
  env: NodeJS.ProcessEnv = process.env,
  settings: Record<string, unknown> = readSettings()
): boolean {
  const fromEnv = env.MAXIMO_SYNTAX_AUTO_UPDATE_SCHEDULER;
  if (fromEnv !== undefined && fromEnv !== "") return isEnvTruthy(fromEnv);
  return settings.autoUpdateScheduler === true;
}

/** npm dist-tag for each release channel. */
export function npmTagForChannel(channel: string | undefined): string {
  if (channel === "stable") return "stable";
  if (channel === "next") return "next";
  return "latest";
}

export type ReleaseRollout = {
  rolloutPercent?: number;
  maxVersion?: string;
  maxVersionMessage?: string;
  securityMinVersion?: string;
  securityCutoffDate?: string;
};

const SEMVER_RE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/;

/** Validates the "maximoUpdate" field of a release. Unknown or malformed values are dropped. */
export function parseReleaseRollout(raw: unknown): ReleaseRollout {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const r = raw as Record<string, unknown>;
  const out: ReleaseRollout = {};
  if (typeof r.rolloutPercent === "number" && Number.isFinite(r.rolloutPercent)) {
    out.rolloutPercent = Math.min(100, Math.max(0, r.rolloutPercent));
  }
  for (const key of ["maxVersion", "securityMinVersion"] as const) {
    const v = r[key];
    if (typeof v === "string" && SEMVER_RE.test(v)) out[key] = v;
  }
  if (typeof r.maxVersionMessage === "string") out.maxVersionMessage = r.maxVersionMessage.slice(0, 500);
  if (typeof r.securityCutoffDate === "string" && !Number.isNaN(Date.parse(r.securityCutoffDate))) {
    out.securityCutoffDate = r.securityCutoffDate;
  }
  return out;
}

/** Parses `npm view <pkg>@<tag> version maximoUpdate --json` output. */
export function parseNpmReleaseView(stdout: string): { version: string | null; rollout: ReleaseRollout } {
  const text = stdout.trim();
  if (!text) return { version: null, rollout: {} };
  try {
    const parsed = JSON.parse(text) as unknown;
    if (typeof parsed === "string") {
      return { version: SEMVER_RE.test(parsed) ? parsed : null, rollout: {} };
    }
    if (parsed && typeof parsed === "object") {
      const o = parsed as Record<string, unknown>;
      const version = typeof o.version === "string" && SEMVER_RE.test(o.version) ? o.version : null;
      return { version, rollout: parseReleaseRollout(o.maximoUpdate) };
    }
  } catch {
    // Older npm may print a bare version.
    if (SEMVER_RE.test(text)) return { version: text, rollout: {} };
  }
  return { version: null, rollout: {} };
}

/** Where single-file native builds are published (one asset per platform). */
export const NATIVE_RELEASES_URL =
  "https://github.com/maximoai-co/maximo-syntax-cli/releases/latest";
