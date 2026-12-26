import { z } from "zod";
import { redact } from "./tools";
export const action = z.object({
  at: z.number(),
  kind: z.enum(["create", "edit", "move", "delete", "command"]),
  path: z.string(),
  destination: z.string(),
  origin: z.enum(["shown", "explained", "suggested implementation", "unknown"]),
  text: z.string(),
  before: z.string(),
  whole: z.boolean(),
  line: z.number().int().nonnegative(),
  why: z.string(),
  assumption: z.string(),
  check: z.string(),
});
export type Action = z.infer<typeof action>;
export type Snapshot = { lines: (string | null)[]; complete: boolean };
export type Tree = Map<string, Snapshot>;
export function safePath(path: string) {
  return (
    !!path &&
    !/[\\:\x00-\x1f]/.test(path) &&
    path.split("/").every((p) => p && p !== ".." && p !== ".")
  );
}
export function apply(tree: Tree, a: Action) {
  const { path, text, kind } = a;
  if (a.origin === "unknown") return "Unclear action: " + a.why;
  if (
    a.origin === "suggested implementation" &&
    (!a.assumption || !a.check || text.split("\n").length > 12)
  )
    return "Missing justification or excessive suggested code";
  if (kind === "command")
    return text && a.path && (a.path === "." || safePath(path))
      ? null
      : "Missing command or working directory";
  if (!safePath(path)) return "File path unresolved";
  const prev = tree.get(path);
  if (kind === "move" || kind === "delete") {
    if (!prev) return "Prior file missing: " + path;
    if (kind === "move") {
      if (!safePath(a.destination) || tree.has(a.destination))
        return "Ambiguous move: " + path;
      tree.set(a.destination, prev);
    }
    tree.delete(path);
    return null;
  }
  if (
    a.origin === "explained" ||
    !text ||
    redact(text) !== text ||
    text.includes("[redacted]")
  )
    return "Source unavailable: " + path;
  if (kind === "edit" && !prev) return "Edit without starting file: " + path;
  if (a.whole && kind === "create" && prev) {
    const lines = text.split("\n");
    if (
      prev.lines.some((old, i) => old !== null && old !== lines[i]) ||
      (prev.complete && prev.lines.length !== lines.length)
    )
      return "Conflicting file creation: " + path;
  }
  if (a.whole) {
    tree.set(path, { lines: text.split("\n"), complete: true });
    return null;
  }
  if (a.before && prev?.complete) {
    const content = prev.lines.join("\n");
    if (content.split(a.before).length !== 2)
      return "Ambiguous replacement in " + path;
    tree.set(path, {
      lines: content.replace(a.before, () => text).split("\n"),
      complete: true,
    });
    return null;
  }
  if (!a.line || a.line > 20000) return "Unknown insertion point: " + path;
  const lines = prev?.lines.slice() ?? [];
  const fragment = text.split("\n");
  for (let i = 0; i < fragment.length; i++) {
    const old = lines[a.line - 1 + i];
    if (old != null && old !== fragment[i]) return "Conflicting views: " + path;
  }
  while (lines.length < a.line - 1) lines.push(null);
  for (let i = 0; i < fragment.length; i++) lines[a.line - 1 + i] = fragment[i];
  tree.set(path, { lines, complete: prev?.complete ?? false });
  return null;
}
