import { z } from "zod";
import { ask } from "@/features/analysis/ai";
export type Cue = { start: number; end: number; text: string };
const decision = z.object({
  verdict: z.enum(["project", "rejected", "inconclusive"]),
  deliverable: z.string().max(250),
  reason: z.string().min(1).max(600),
  connected: z.boolean(),
  steps: z
    .array(
      z.object({
        sample: z.number().int(),
        detail: z.string().min(1).max(350),
      }),
    )
    .max(12),
});
export function validate(d: z.infer<typeof decision>, samples: Cue[]) {
  const ids = new Set<number>();
  const evidence = d.steps
    .flatMap(({ sample, detail }) => {
      const cue = samples[sample];
      if (!cue || ids.has(cue.start)) return [];
      ids.add(cue.start);
      return [{ start: cue.start, end: cue.end, detail }];
    })
    .sort((a, b) => a.start - b.start);
  if (
    !evidence.length ||
    evidence.length !== d.steps.length ||
    (d.verdict === "project" &&
      (!d.connected || !d.deliverable.trim() || evidence.length < 2))
  )
    return {
      verdict: "inconclusive" as const,
      reason: "Insufficient distinct evidence of implementation.",
      deliverable: "",
      evidence: [],
    };
  return {
    verdict: d.verdict,
    reason: d.reason,
    deliverable: d.deliverable,
    evidence,
  };
}
export async function classify(
  title: string,
  headings: string[],
  samples: Cue[],
  frames: string[] = [],
) {
  if (!samples.length)
    return validate(
      {
        verdict: "inconclusive",
        steps: [],
        connected: false,
        reason: "No captions",
        deliverable: "",
      },
      [],
    );
  const result = await ask(
    decision,
    "Accept as project only a concrete software, ML or engineering deliverable built through connected coding steps. Cite at least two distinct sample indexes showing implementation and describe how they lead to the outcome. Reject syntax exercises, theory, interviews, installation alone, demos without implementation, news and unrelated snippets. A title or IDE is insufficient. Use inconclusive when thin. Images correspond to samples marked [frame] in order.",
    {
      title,
      headings,
      samples: samples.map((s, sample) => ({ ...s, sample })),
    },
    frames,
  );
  return validate(result, samples);
}
