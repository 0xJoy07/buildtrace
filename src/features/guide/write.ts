import { posix } from "node:path";
import { isBuiltin } from "node:module";
import ts from "typescript";
import { z } from "zod";
import type { Chapter } from "@/db/schema";
import type { Step } from "@/features/analysis/understand";
import type { Tree } from "@/features/analysis/reconstruct";
import { redact } from "@/lib/tools";

export const review = z.object({
  setup: z.string(),
  run: z.string(),
  smoke: z.string(),
  gaps: z.array(z.object({ at: z.number(), reason: z.string() })),
});
type Review = z.infer<typeof review>;
const uniq = (values: string[]) => [...new Set(values.filter(Boolean))];
export function groupSteps(steps: Step[]) {
  const merged: Step[] = [];
  for (const step of steps) {
    const prior = merged.at(-1);
    if (
      !prior ||
      (step.group === null
        ? !step.goal || step.goal !== prior.goal
        : step.group !== prior.group)
    ) {
      merged.push({
        ...step,
        title: step.group === null ? step.goal || step.title : step.title,
      });
      continue;
    }
    merged[merged.length - 1] = {
      ...step,
      start: prior.start,
      goal: prior.goal,
      title: prior.title,
      actions: [...prior.actions, ...step.actions],
      concept: prior.concept + "\n\n" + step.concept,
      gaps: [...prior.gaps, ...step.gaps],
      env: [...prior.env, ...step.env],
      prerequisites: [...prior.prerequisites, ...step.prerequisites],
      dependencies: [...prior.dependencies, ...step.dependencies],
    };
  }
  return merged;
}
export function audit(steps: Step[], tree: Tree, report: Review) {
  const gaps = steps.flatMap((s) => s.gaps);
  const actions = steps.flatMap((s) => s.actions);
  const add = (reason: string, at = 0) => gaps.push({ reason, at });
  for (const gap of report.gaps)
    add(gap.reason, gap.at >= 0 && gap.at < steps.at(-1)!.end ? gap.at : 0);
  if (
    !tree.size ||
    !actions.some(
      (a) =>
        !a.issue && a.origin === "shown" && ["create", "edit"].includes(a.kind),
    )
  )
    add("No recoverable implementation");
  if (!report.setup.trim()) add("Missing setup instructions");
  if (!report.run.trim() || !report.smoke.trim())
    add("Run instructions or smoke test missing");
  for (const step of steps) {
    if (!step.expected.trim() || !step.concept.trim() || !step.goal.trim())
      add("Missing concept, goal or expected result", step.start);
    for (const a of step.actions) {
      if (a.origin === "suggested implementation") add("Unverified suggestion omitted", a.at);
      if (a.text.includes("[redacted]") || a.text.includes("[local path]"))
        add("Supply local configuration for " + a.path, a.at);
    }
  }
  const setup = [
    ...steps.flatMap((s) => s.prerequisites),
    ...actions.filter((a) => a.kind === "command").map((a) => a.text),
    ...[...tree]
      .filter(([p]) => p.endsWith("package.json"))
      .map(([, v]) => v.lines.join("\n")),
  ].join(" ");
  for (const name of uniq(steps.flatMap((s) => s.dependencies))) {
    if (!setup.includes(name.split(/(?<!^)@|\s|==/)[0]))
      add("Check dependency setup: " + name);
  }
  for (const [path, snapshot] of tree) {
    const at = actions.find((a) => a.path === path)?.at ?? 0;
    const code = snapshot.lines.join("\n");
    if (!snapshot.complete || snapshot.lines.includes(null))
      add("Incomplete file: " + path, at);
    if (/\.json$/.test(path)) {
      try {
        JSON.parse(code);
      } catch {
        add("Check JSON syntax in " + path, at);
      }
    }
    if (!/\.[cm]?[jt]sx?$/.test(path) || /\.d\.[cm]?ts$/.test(path)) continue;
    const parsed = ts.transpileModule(code, {
      fileName: path,
      reportDiagnostics: true,
      compilerOptions: {
        jsx: ts.JsxEmit.Preserve,
        target: ts.ScriptTarget.ESNext,
      },
    });
    if (
      parsed.diagnostics?.some(
        (d) => d.category === ts.DiagnosticCategory.Error,
      )
    )
      add("Syntax error in " + path, at);
    for (const { fileName } of ts.preProcessFile(code, true, true)
      .importedFiles) {
      if (fileName.startsWith(".")) {
        const target = posix.join(posix.dirname(path), fileName);
        if (
          ![
            "",
            ".js",
            ".jsx",
            ".ts",
            ".tsx",
            ".json",
            "/index.ts",
            "/index.js",
            "/index.tsx",
            "/index.jsx",
          ].some((ext) => tree.has(target + ext))
        )
          add("Unresolved import " + fileName + " in " + path, at);
      } else {
        const pkg = fileName
          .split("/")
          .slice(0, fileName.startsWith("@") ? 2 : 1)
          .join("/");
        if (!isBuiltin(fileName) && !setup.includes(pkg))
          add("Missing installation for " + pkg, at);
      }
    }
  }
  return Array.from(
    new Map(gaps.map((g) => [g.at + ":" + g.reason, g])).values(),
  );
}
function block(code: string) {
  const fence = "`".repeat(
    Math.max(3, ...Array.from(code.matchAll(/`+/g), (m) => m[0].length + 1)),
  );
  return fence + "\n" + code + "\n" + fence;
}
export function write(
  id: string,
  video: string,
  outcome: string,
  steps: Step[],
  tree: Tree,
  report: Review,
) {
  const gaps = audit(steps, tree, report);
  const link = (t: number) =>
    "[Watch " +
    Math.floor(t) +
    "s](https://youtu.be/" +
    video +
    "?t=" +
    Math.floor(t) +
    ")";
  const list = (values: string[]) =>
    uniq(values)
      .map((v) => "- " + v)
      .join("\n") || "None identified";
  const intro = [
    "# " + outcome,
    "Build not independently verified. Review commands before running them.",
    gaps.length
      ? "## Blockers\n" + list(gaps.map((g) => link(g.at) + " " + g.reason))
      : "",
    "## Prerequisites and versions\n" +
      list(steps.flatMap((s) => [...s.prerequisites, ...s.dependencies])),
    "## Environment variable names\n" +
      list(steps.flatMap((s) => s.env).filter((n) => /^[a-z_]\w*$/i.test(n))),
    "## Set up an empty folder",
    report.setup || "Setup not recovered.",
    "## Final files\n" +
      list(
        [...tree].map(
          ([path, f]) =>
            path +
            " - " +
            (steps
              .flatMap((s) => s.actions)
              .find((a) => a.path === path || a.destination === path)?.why ||
              "project file") +
            (f.complete ? "" : " (incomplete)"),
        ),
      ),
  ];
  const chapters: Chapter[] = steps.map((s, i) => {
    const local = gaps.filter(
      (g) => (g.at >= s.start && g.at < s.end) || (i === 0 && g.at < s.start),
    );
    const sources = s.actions.map((a) => ({
      start: a.at,
      end: Math.min(s.end, a.at + 1),
      detail: a.path + " - " + (a.citation || a.origin),
    }));
    const parts = [
      ...(!i ? intro : []),
      "## Step " + (i + 1) + " - " + s.title,
      link(s.start),
      s.goal,
      s.concept || "Explanation missing from the available evidence.",
    ];
    for (const a of s.actions) {
      if (a.origin === "suggested implementation") continue;
      parts.push(
        "### " +
          a.kind +
          " " +
          a.path +
          (a.destination ? " to " + a.destination : ""),
        link(a.at) +
          " - " +
          (a.citation ? "Repository " + a.citation : a.origin),
        a.why,
      );
      if (a.issue) {
        parts.push("Unknown: " + a.issue);
        continue;
      }
      if (a.kind === "command") parts.push("Working directory: " + a.path);
      else if (a.text)
        parts.push(
          a.whole
            ? "Complete file"
            : a.before
              ? "Replace this exact text:\n" + block(a.before) + "\nWith:"
              : "Fragment starting at line " + a.line,
        );
      if (a.text) parts.push(block(a.text));
    }
    parts.push(
      (s.observed ? "Observed result: " : "Suggested check: ") + s.expected,
    );
    if (local.length)
      parts.push("Open questions\n" + list(local.map((g) => g.reason)));
    if (i === steps.length - 1)
      parts.push(
        "## Run the project",
        report.run || "Run command not recovered.",
        "## Functional smoke test",
        report.smoke || "No recorded check.",
      );
    return {
      projectId: id,
      idx: i + 1,
      title: s.title,
      start: s.start,
      end: s.end,
      markdown: redact(parts.filter(Boolean).join("\n\n")),
      sources,
      gaps: local,
      status: local.length ? "partial" : "done",
    };
  });
  return { chapters, gaps };
}
