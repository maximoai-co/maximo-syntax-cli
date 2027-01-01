import { expect, test } from "bun:test";
import { createElement } from "react";
import { LegacyRoot } from "react-reconciler/constants.js";
import { createNode } from "./dom.js";
import { FocusManager } from "./focus.js";
import reconciler from "./reconciler.js";

test("a mounted terminal element receives changed styles and input handlers", () => {
  const root = createNode("ink-root");
  root.focusManager = new FocusManager(() => false);
  const fail = (error: Error) => { throw error; };
  const container = reconciler.createContainer(
    root, LegacyRoot, null, false, null, "test", fail, fail, fail, () => {}, null
  );
  const render = (width: number, onKeyDown?: () => void) => {
    const element = createElement("ink-box", { style: { width }, onKeyDown });
    reconciler.updateContainerSync(element, container);
    reconciler.flushSyncWork();
  };
  try {
    const first = () => {};
    const second = () => {};
    render(12, first);
    const box = root.childNodes[0]!;
    if (box.nodeName === "#text") throw new Error("Expected an ink-box");
    expect(box._eventHandlers?.onKeyDown).toBe(first);
    render(20, second);
    expect(root.childNodes[0]).toBe(box);
    expect(box.style.width).toBe(20);
    expect(box._eventHandlers?.onKeyDown).toBe(second);
    render(24);
    expect(box._eventHandlers?.onKeyDown).toBeUndefined();
  } finally {
    reconciler.updateContainerSync(null, container);
    reconciler.flushSyncWork();
    root.yogaNode?.freeRecursive();
  }
});
