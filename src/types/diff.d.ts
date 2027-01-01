import "diff";

// diff 7 forwards patch options to diffLines, including its time budget.
declare module "diff" {
  export type StructuredPatchHunk = Hunk;
  interface PatchOptions {
    timeout?: number;
  }
}
