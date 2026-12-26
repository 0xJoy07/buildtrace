import { z } from "zod";
import type { Material } from "@/features/ingestion/collect";
import type { Action } from "@/features/analysis/reconstruct";
import { ask } from "@/features/analysis/ai";
import { run, redact } from "@/lib/tools";
import { Store } from "@/lib/storage";

type Repo = NonNullable<Material["repo"]>;
const selection = z.object({
  from: z.number().int(),
  to: z.number().int(),
  laterChanges: z.boolean(),
  matches: z.boolean(),
});
export async function blob(repo: Repo, path: string) {
  const entry = repo.files.find((f) => f.path === path);
  if (!entry) return;
  const source = await run("git", [
    "-C",
    repo.dir,
    "cat-file",
    "blob",
    entry.oid,
  ]);
  if (!source || /[\0\uFFFD]/.test(source) || source !== redact(source)) return;
  return source;
}
export function range(source: string, pick: z.infer<typeof selection>) {
  const lines = source.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  if (
    !pick.matches ||
    pick.from < 1 ||
    pick.to < pick.from ||
    pick.to > lines.length
  )
    return;
  return {
    ...pick,
    text: source
      .split("\n")
      .slice(pick.from - 1, pick.to)
      .join("\n")
      .replace(/\r$/, ""),
    whole: pick.from === 1 && pick.to === lines.length,
  };
}
export async function match(s: Store, repo: Repo, a: Action, key: string) {
  const source = await blob(repo, a.path);
  if (!source) return;
  const pick = await s.json("match-" + key, [a, repo.sha], () =>
    ask(
      selection,
      "Choose inclusive line numbers for only this tutorial edit in the final file. Return matches false if uncertain or inconsistent. Flag later changes. Never generate code.",
      {
        action: a,
        lines: source.split(/\r?\n/).map((line, i) => [i + 1, line]),
      },
    ),
  );
  const r = range(source, pick);
  if (!r) return;
  const normalize = (text: string) => text.replace(/\r\n/g, "\n").trim();
  if (
    a.origin === "shown" &&
    a.text &&
    !normalize(r.text).includes(normalize(a.text))
  )
    return;
  return { ...r, sha: repo.sha };
}
