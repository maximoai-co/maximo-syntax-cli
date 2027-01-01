import type { BetaUsage } from "../../services/api/messagesSdk.js";

/** The running totals in EMPTY_USAGE initialise every field, including optional counters. */
export type NonNullableUsage = {
  [K in keyof BetaUsage]-?: NonNullable<BetaUsage[K]>;
};
