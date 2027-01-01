/** Public wire types for consumers of the Syntax CLI. */
export type { SDKControlRequest, SDKControlResponse } from "./sdk/controlTypes.js";
export * from "./sdk/coreTypes.js";
export type { SettingsJson as Settings } from "../utils/settings/types.js";

export class AbortError extends Error {}
