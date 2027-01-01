import type { KEYBINDING_ACTIONS, KEYBINDING_CONTEXTS } from "./schema.js";

export type KeybindingContextName = (typeof KEYBINDING_CONTEXTS)[number];
export type KeybindingAction = (typeof KEYBINDING_ACTIONS)[number] | `command:${string}`;

// The loader accepts arbitrary action names for validation and diagnostics.
export interface KeybindingBlock {
  context: KeybindingContextName;
  bindings: Record<string, string | null>;
}

export interface ParsedKeystroke {
  key: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
  super: boolean;
}

export type Chord = ParsedKeystroke[];

export interface ParsedBinding {
  chord: Chord;
  action: string | null;
  context: KeybindingContextName;
}
