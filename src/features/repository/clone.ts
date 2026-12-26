import { mkdtemp, readFile, rm, rename } from "node:fs/promises";
import { join } from "node:path";
import { run } from "@/lib/tools";
import type { Store } from "@/lib/storage";
import { PublicFailure, update } from "@/features/jobs/jobs";

export async function repository(s: Store) {
  const { repo, commit } = s.job;
  if (!repo) return null;
  const dir = join(s.dir, "repo");
  try {
    if (!(await readFile(join(dir, "HEAD"), "utf8").catch(() => null))) {
      const temp = await mkdtemp(join(s.dir, "clone-"));
      try {
        await run("git", [
          "-c",
          "http.followRedirects=false",
          "clone",
          "--bare",
          "--depth=1",
          "--single-branch",
          "--",
          repo,
          temp,
        ]);
        await rename(temp, dir);
      } finally {
        await rm(temp, { recursive: true, force: true });
      }
    }
    const sha = (await run("git", ["-C", dir, "rev-parse", "HEAD"])).trim();
    if (!/^[a-f0-9]{40}$/.test(sha) || (commit && commit !== sha))
      throw Error();
    await update(s.job, { commit: sha });
    const files = await s.json("tracked", sha, async () => {
      const list = await run("git", ["-C", dir, "ls-tree", "-rlz", sha]);
      return list.split("\0").flatMap((line) => {
        const m = line.match(
          /^100(?:644|755) blob ([a-f0-9]{40})\s+(\d+)\t(.+)$/,
        );
        return m &&
          Number(m[2]) <= 150000 &&
          !/(^|\/)\.env|\.(pem|key|p12)$|credentials|secrets/i.test(m[3])
          ? [{ path: m[3], oid: m[1] }]
          : [];
      });
    });
    return { sha, files, dir };
  } catch (error) {
    if (error instanceof PublicFailure) throw error;
    throw new PublicFailure(
      "Cannot access the pinned GitHub repository. Check the URL or submit a separate video-only run.",
    );
  }
}
