import type { Project } from "../db/schema";
import { screen, collect } from "./collect";
import { Store } from "./storage";
import { update, reset, saveChapter, type Result } from "./jobs";
import { understand, type Step } from "./understand";
import { groupSteps, review, write } from "./write";
import { ask } from "./tools";
import type { Tree } from "./reconstruct";

export async function build(job: Project): Promise<Result> {
  const s = new Store(job);
  const screened = await screen(s);
  if (screened.decision.verdict !== "project") {
    await reset(job, 0);
    return { status: screened.decision.verdict, gaps: [] };
  }
  const m = await collect(s, screened);
  const tree: Tree = new Map();
  const windows: Step[] = [];
  for (let i = 0; i < m.windows.length; i++) {
    await update(job, {
      stage: "Analyzing window " + (i + 1) + " of " + m.windows.length,
    });
    windows.push(await understand(s, m, i, tree));
  }
  if (!windows.length) throw Error("Missing windows");
  const steps = groupSteps(windows);
  await reset(job, steps.length);
  await update(job, { stage: "Reviewing guide" });
  const summary = {
    outcome: m.outcome,
    files: [...tree.keys()],
    steps: steps.map((s) => ({
      ...s,
      actions: s.actions.map((a) => ({ ...a, text: a.text.slice(0, 800) })),
    })),
  };
  const report = await s.json("review", summary, () =>
    ask(
      review,
      "Review from an empty folder. Flag missing starter code, prerequisites, commands, imports, unexplained transitions and core omissions with video seconds. Summarize initial setup, evidence-backed final run instructions and a functional smoke test. Leave unknown instructions empty. Do not invent commands or claim verification.",
      summary,
    ),
  );
  const { chapters, gaps } = write(
    job.id,
    job.videoId,
    m.outcome,
    steps,
    tree,
    report,
  );
  if (!m.narration.length)
    chapters[0].markdown =
      "No timed narration available. This guide relies on screen evidence.\n\n" +
      chapters[0].markdown;
  await update(job, { stage: "Writing chapters" });
  for (const chapter of chapters) await saveChapter(job, chapter);
  return { status: gaps.length ? "partial" : "done", gaps };
}
