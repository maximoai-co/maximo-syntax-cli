/**
 * X7: the sandbox runtime package was never part of the built CLI. The build
 * replaced it with a stub, so in Maximo Syntax every SandboxManager call has
 * always returned null and sandboxing has been unavailable. This module is
 * that same stub, kept in the source so the package can be dropped; the
 * built CLI behaves exactly as before.
 */

export type NetworkHostPattern = { host: string; port: number | undefined };
export type SandboxAskCallback = (params: NetworkHostPattern) => Promise<boolean>;
export type SandboxDependencyCheck = { warnings: string[]; errors: string[] };
export interface FsReadRestrictionConfig {
  denyOnly: string[];
  allowWithinDeny?: string[];
}
export interface FsWriteRestrictionConfig {
  allowOnly: string[];
  denyWithinAllow: string[];
}
export interface NetworkRestrictionConfig {
  allowedHosts?: string[];
  deniedHosts?: string[];
}
export type IgnoreViolationsConfig = Record<string, string[]>;
export interface SandboxViolationEvent {
  line: string;
  command?: string;
  encodedCommand?: string;
  timestamp: Date;
}
export type SandboxRuntimeConfig = {
  network: {
    allowedDomains: string[];
    deniedDomains: string[];
    allowUnixSockets?: string[];
    allowAllUnixSockets?: boolean;
    allowLocalBinding?: boolean;
    httpProxyPort?: number;
    socksProxyPort?: number;
  };
  filesystem: {
    denyRead: string[];
    allowRead?: string[];
    allowWrite: string[];
    denyWrite: string[];
  };
  ignoreViolations?: IgnoreViolationsConfig;
  enableWeakerNestedSandbox?: boolean;
  enableWeakerNetworkIsolation?: boolean;
  ripgrep?: { command: string; args?: string[] };
};

export type SandboxViolationStore = {
  addViolation(violation: SandboxViolationEvent): void;
  getViolations(limit?: number): SandboxViolationEvent[];
  getCount(): number;
  getTotalCount(): number;
  getViolationsForCommand(command: string): SandboxViolationEvent[];
  clear(): void;
  subscribe(listener: (violations: SandboxViolationEvent[]) => void): () => void;
};
export const SandboxViolationStore = null;

export const SandboxRuntimeConfigSchema = {
  parse: (_value: unknown): Partial<SandboxRuntimeConfig> => ({}),
};

const noop = (..._args: unknown[]): any => null;

/** Every method returns null, as the build's stub did. */
export const SandboxManager: Record<string, (...args: any[]) => any> =
  new Proxy({}, { get: () => noop });
