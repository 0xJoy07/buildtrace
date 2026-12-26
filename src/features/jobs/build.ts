import type { Project } from "@/db/schema";
import { screen, collect } from "@/features/ingestion/collect";
import { Store } from "@/lib/storage";
import { update, prepareChapters, saveChapter, type Result } from "@/features/jobs/jobs";
import { understand, type Step } from "@/features/analysis/understand";
import { groupSteps, review, write } from "@/features/guide/write";
import { ask } from "@/features/analysis/ai";
import type { Tree } from "@/features/analysis/reconstruct";

export async function build(job: Project): Promise<Result> {
  const s = new Store(job);
  const screened = await screen(s);
  if (screened.decision.verdict !== "project") {
    await prepareChapters(job, 0);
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

  await update(job, { stage: "Reviewing guide" });
  // Keep review requests bounded even when one chapter spans many windows.
  const reports = [];
  for (const [index, window] of windows.entries()) {
    await update(job, {stage: "Reviewing window " + (index+1) + " of " + windows.length});
    const summary = {
      outcome: m.outcome,
      start: window.start,
      end: window.end,
      goal: window.goal,
      expected: window.expected,
      actions: window.actions.map(a => ({
        kind: a.kind, at: a.at, path: a.path,
        text: a.issue ? "" : a.text.slice(0, 400),
      })),
    };
    const result = await s.json("review-window-" + index, summary, () =>
      ask(review,
        "Review from the supplied interval only. Report essential omissions and unexplained jumps with seconds. For setup and run copy exact commands from the actions, for smoke copy an observed result. Leave unknowns empty.",
        summary,
      ),
    );
    const commands = window.actions.filter(a => a.kind === "command" && !a.issue);
    reports.push({
      setup: commands.some(a => a.text === result.setup) ? result.setup : "",
      run: commands.some(a => a.text === result.run) ? result.run : "",
      smoke: result.smoke === window.expected ? result.smoke : "",
      gaps: result.gaps.map(g => ({
        ...g, at: g.at >= window.start && g.at < window.end ? g.at : window.start,
      })),
    });
  }
  const report = {
    setup: reports.find(r => r.setup)?.setup ?? "",
    run: reports.findLast(r => r.run)?.run ?? "",
    smoke: reports.findLast(r => r.smoke)?.smoke ?? "",
    gaps: reports.flatMap(r => r.gaps),
  };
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
  await prepareChapters(job, steps.length);
  await update(job, { stage: "Writing chapters" });
  for (const chapter of chapters) await saveChapter(job, chapter);
  return { status: gaps.length ? "partial" : "done", gaps };
}
