import { z } from "zod";
import { action, apply, type Action, type Tree } from "@/features/analysis/reconstruct";
import { crops, frame, sample } from "@/features/analysis/frames";
import { ask } from "@/features/analysis/ai";
import { match } from "@/features/repository/match";
import type { Material } from "@/features/ingestion/collect";
import type { Store } from "@/lib/storage";
import type { Gap } from "@/db/schema";

const notes = z.object({
  goal: z.string(),
  concept: z.string(),
  expected: z.string(),
  observed: z.boolean(),
  prerequisites: z.array(z.string()),
  dependencies: z.array(z.string()),
  env: z.array(z.string()),
  actions: z.array(action),
  blockers: z.array(z.string()),
  unclear: z.boolean(),
});
const ocr = z.object({ visible: z.string(), unclear: z.boolean() });
const prompt =
  "Analyze this interval in English. Align timed narration, images and OCR. Extract goal, reasoning, dependencies with versions, prerequisites, env names only and observable result. List chronological actions with absolute video seconds, using the exact frame time for visible edits and commands. For commands put working directory in path. Use empty strings or zero for unused fields. Resolve relative project paths via breadcrumbs, imports and prior tree. For code use exact visible indentation, whole only for fully visible files, otherwise 1-based start line and unique before text for replacements. Preserve hidden lines. Speech alone is explained, never exact code. Never suggest code or commands. Use unknown for anything missing. For goal, concept, expected result, action why, prerequisites and dependencies extract short literal excerpts of the supplied transcript or OCR, never invented explanations. Never fill missing core logic. Record essential omissions as blockers. Flag unclear images.";
export type Edit = Action & { citation?: string; issue?: string };
export type Step = Material["windows"][number] &
  Omit<z.infer<typeof notes>, "actions"> & { actions: Edit[]; gaps: Gap[] };
export async function understand(
  s: Store,
  m: Material,
  i: number,
  tree: Tree,
): Promise<Step> {
  const span = m.windows[i];
  const frames = await sample(s, m.video, span, i);
  const batches: (z.infer<typeof notes> & { batchStart: number })[] = [];
  for (let j = 0; j < frames.length; j += 5) {
    const batch = frames.slice(j, j + 5);
    const start = batch[0].t,
      end = frames[j + 5]?.t ?? span.end;
    const transcript = m.narration.filter(
      (c) => c.end > start && c.start < end,
    );
    const texts = [];
    for (const f of batch) {
      const key = "ocr-" + Math.round(f.t * 1000);
      const text = await s.json(key, f.sum, () =>
        ask(
          ocr,
          "Perform literal OCR of editor, tabs, terminal and file tree. Preserve whitespace. Flag unreadable text.",
          { time: f.t },
          [f.path],
        ),
      );
      texts.push({ at: f.t, ...text });
    }
    const data = {
      start,
      end,
      transcript,
      texts,
      prior: [...tree.keys()],
      earlierActions: batches.at(-1)?.actions.map((a) => [a.kind, a.path]),
      imageHashes: batch.map((f) => f.sum),
      tracked: m.repo?.files.slice(0, 1500).map((f) => f.path),
    };
    const key = "grounded-notes-" + i + "-" + j;
    const paths = batch.map((f) => f.path);
    let n = await s.json(key, data, () => ask(notes, prompt, data, paths));
    if (n.unclear || texts.some((t) => t.unclear)) {
      const f =
        batch[
          Math.max(
            0,
            texts.findIndex((t) => t.unclear),
          )
        ];
      const adjacent = await frame(
        s,
        m.video,
        Math.max(span.start, f.t - 0.25),
      );
      n = await s.json(key + "-review", [data, n, adjacent.sum], async () =>
        ask(
          notes,
          prompt +
            " Last four images are an adjacent frame and three crops. Reconcile conflicts, keeping unresolved ones as blockers.",
          { ...data, firstPass: n, revisit: f.t },
          [...paths, adjacent.path, ...(await crops(s, f))],
        ),
      );
    }
    const evidence = [...texts.map(t => t.visible), ...transcript.map(c => c.text)];
    const quoted = (value: string) =>
      value.trim() && evidence.some(source => source.includes(value.trim())) ? value.trim() : "";
    if (!quoted(n.concept)) n.blockers.push("No source excerpt explains this interval.");
    n.concept = quoted(n.concept);
    n.goal = quoted(n.goal);
    n.expected = quoted(n.expected);
    n.prerequisites = n.prerequisites.filter(quoted);
    n.dependencies = n.dependencies.filter(quoted);
    n.env = n.env.filter(quoted);
    const valid = n.actions.filter((a) => a.at >= start && a.at < end);
    for (const action of valid) {
      action.why = quoted(action.why);
      if (action.origin === "explained" && action.kind === "command" &&
          (!action.text.trim() || !transcript.some(c => c.start <= action.at && c.end >= action.at && c.text.includes(action.text)))) {
        action.origin = "unknown";
        action.why = "Command not found in narration";
      }
      if (action.before && !tree.get(action.path)?.lines.join("\n").includes(action.before)) {
        action.before = "";
      }
      if (action.kind === "move" || action.kind === "delete") {
        action.text = "";
        if (!quoted(action.path) || (action.kind === "move" && !quoted(action.destination))) {
          action.origin = "unknown";
        }
      }
      if (
        action.origin !== "shown" ||
        !["create", "edit", "command"].includes(action.kind)
      )
        continue;
      const clean = (v: string) => v.replace(/\r\n/g, "\n").trim();
      const corroborating = texts.find(
        (t) =>
          Math.abs(t.at - action.at) <= 3 &&
          clean(action.text) &&
          clean(t.visible).includes(clean(action.text)),
      );
      if (corroborating) action.at = corroborating.at;
      else {
        action.origin = "unknown";
        action.why = "No matching timed OCR for " + action.path;
      }
    }
    if (valid.length !== n.actions.length)
      n.blockers.push("Action outside its evidence interval");
    batches.push({ ...n, actions: valid, batchStart: start });
  }
  const last = batches.at(-1);
  if (!last) throw Error("No frames");
  const actions: Edit[] = [];
  const gaps: Gap[] = batches.flatMap((n) =>
    [...n.blockers, ...(n.unclear ? ["Unreadable edit"] : [])].map(
      (reason) => ({ at: n.batchStart, reason }),
    ),
  );
  for (const a of batches
    .flatMap((n) => n.actions)
    .sort((a, b) => a.at - b.at)) {
    let edit: Edit = { ...a };
    if (m.repo && a.origin !== "suggested implementation" && a.origin !== "unknown" && (a.kind === "edit" || a.kind === "create")) {
      const r = await match(s, m.repo, a, i + "-" + actions.length);
      if (!r || r.laterChanges)
        gaps.push({
          at: a.at,
          reason:
            (r ? "Later changes in " : "No reliable repository match for ") +
            a.path,
        });
      if (r && !r.laterChanges) {
        edit = {
          ...a,
          origin: "shown",
          text: r.text,
          whole: r.whole,
          line: r.from,
          before: "",
          citation: m.repo.sha + " lines " + r.from + "-" + r.to,
        };
      }
    }
    const issue = apply(tree, edit);
    if (issue) {
      gaps.push({ at: a.at, reason: issue });
      edit = { ...edit, issue, text: "" };
    }
    actions.push(edit);
  }
  const snapshots = [...tree];
  await s.json("tree-" + i, [snapshots, actions], async () => ({
    snapshots,
    actions,
  }));
  return {
    ...span,
    ...last,
    goal: batches.find(b => b.goal)?.goal ?? "",
    concept: batches.map((b) => b.concept).filter(Boolean).join("\n\n"),
    dependencies: batches.flatMap((b) => b.dependencies),
    prerequisites: batches.flatMap((b) => b.prerequisites),
    env: batches.flatMap((b) => b.env),
    actions,
    gaps,
  };
}
