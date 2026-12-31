// Reduces a JSON value to its shape (keys and value types) so contract
// snapshots catch removed or renamed fields without depending on ids, times
// or token counts.
export function shapeOf(value, depth = 0) {
  if (value === null) return "null";
  if (Array.isArray(value)) {
    if (!value.length) return [];
    // Merge the shapes of every element so a field present in any element shows.
    const merged = value.map((v) => shapeOf(v, depth + 1));
    if (merged.every((m) => typeof m === "string")) return [Array.from(new Set(merged)).sort().join("|")];
    return [mergeShapes(merged)];
  }
  if (typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = shapeOf(value[key], depth + 1);
    return out;
  }
  return typeof value;
}

function mergeShapes(shapes) {
  const objects = shapes.filter((s) => s && typeof s === "object" && !Array.isArray(s));
  if (!objects.length) return shapes[0];
  const out = {};
  for (const o of objects) for (const [k, v] of Object.entries(o)) out[k] ??= v;
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

/** Text of every message in an OpenAI-style request, for routing in mocks. */
export function requestText(body) {
  return (body.messages ?? [])
    .map((m) =>
      typeof m.content === "string"
        ? m.content
        : Array.isArray(m.content)
          ? m.content.map((p) => p.text ?? "").join("\n")
          : ""
    )
    .join("\n");
}
