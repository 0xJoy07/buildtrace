import { z } from "zod";
import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  rename,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { classify, type Cue } from "./classify";
import { captions, speech } from "./transcript";
import { run, redact } from "./tools";
import { Store } from "./storage";
import { PublicFailure, update } from "./jobs";

const metadata = z.object({
  id: z.string(),
  title: z.string(),
  duration: z.number().positive(),
  chapters: z
    .array(
      z.object({
        title: z.string(),
        start_time: z.number(),
        end_time: z.number(),
      }),
    )
    .nullish(),
});
type Meta = z.infer<typeof metadata>;
export function windows(info: Meta) {
  const spans: NonNullable<Meta["chapters"]> = [];
  let cursor = 0;
  for (const c of [...(info.chapters ?? [])].sort(
    (a, b) => a.start_time - b.start_time,
  )) {
    const start = Math.max(cursor, c.start_time),
      end = Math.min(info.duration, c.end_time);
    if (end <= start) continue;
    if (start > cursor)
      spans.push({ title: info.title, start_time: cursor, end_time: start });
    spans.push({ ...c, start_time: start, end_time: end });
    cursor = end;
  }
  if (cursor < info.duration)
    spans.push({
      title: info.title,
      start_time: cursor,
      end_time: info.duration,
    });
  return spans.flatMap((c, group) => {
    const end = Math.min(info.duration, c.end_time),
      start = Math.max(0, c.start_time);
    return Array.from(
      { length: Math.max(0, Math.ceil((end - start) / 900)) },
      (_, i) => ({
        group: info.chapters?.length ? group : null,
        title: redact(c.title),
        start: start + i * 900,
        end: Math.min(end, start + (i + 1) * 900),
      }),
    );
  });
}
const youtube = (url: string, args: string[]) =>
  run(
    "yt-dlp",
    [
      "--ignore-config",
      "--no-playlist",
      "--no-progress",
      "--socket-timeout",
      "15",
      "--retries",
      "1",
      "--extractor-retries",
      "1",
      "--js-runtimes",
      "node",
      ...args,
      "--",
      url,
    ],
    args.includes("--skip-download") ? 120000 : 3600000,
  );
async function download(s: Store, duration: number, start?: number) {
  const name = start === undefined ? "video" : "sample-" + start;
  const section =
    start === undefined
      ? []
      : [
          "--download-sections",
          "*" + start + "-" + Math.min(duration, start + 8),
        ];
  return s.file(name + ".mp4", [s.job.url, duration, section], async (path) => {
    await youtube(s.job.url, [
      ...section,
      "-f",
      "bv*[height<=1440]+ba/b/bv[height<=1440]",
      "--merge-output-format",
      "mp4",
      "--remux-video",
      "mp4",
      "-o",
      path,
    ]);
  });
}
async function subtitles(s: Store, info: Meta) {
  return s.json("captions", [info.id, info.duration], async () => {
    const dir = await mkdtemp(join(s.dir, "subs-"));
    try {
      await youtube(s.job.url, [
        "--skip-download",
        "--write-subs",
        "--write-auto-subs",
        "--sub-langs",
        "en,en-US,en-GB",
        "--sub-format",
        "vtt",
        "-o",
        join(dir, "subs.%(ext)s"),
      ]);
      const files = await readdir(dir);
      const file = files.includes("subs.en.vtt")
        ? "subs.en.vtt"
        : files.find((f) => f.endsWith(".vtt"));
      if (!file) return [];
      const raw = await readFile(join(dir, file), "utf8");
      await s.file("captions.vtt", raw, (path) => writeFile(path, raw));
      return captions(raw, info.duration);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
}
export async function screen(s: Store) {
  const info = await s.json("metadata", s.job.url, async () => {
    const m = metadata.parse(
      JSON.parse(await youtube(s.job.url, ["--dump-json", "--skip-download"])),
    );
    if (m.id !== s.job.videoId)
      throw new PublicFailure("Video identifier mismatch.");
    return m;
  });
  const cues = await subtitles(s, info);
  const headings = info.chapters?.map((c) => c.title) ?? [];
  const decision = await s.json("classification", [info, cues], async () => {
    const samples = cues.filter(
      (_, i) => i % Math.max(1, Math.ceil(cues.length / 160)) === 0,
    );
    const first = await classify(info.title, headings, samples);
    if (first.verdict !== "inconclusive") return first;
    const frames: string[] = [];
    const extra: Cue[] = [];
    for (const fraction of [0.12, 0.48, 0.82]) {
      const start = Math.floor(info.duration * fraction);
      const clip = await download(s, info.duration, start);
      const length = Math.min(8, info.duration - start);
      if (!cues.length) extra.push(...(await speech(s, clip, length, start)));
      for (const n of [0.25, 0.75]) {
        const t = length * n;
        const frame = await s.file(
          "screen-" + start + "-" + Math.round(100 * n) + ".jpg",
          [clip.sum, t],
          async (path) => {
            await run("ffmpeg", [
              "-v",
              "error",
              "-ss",
              String(t),
              "-i",
              clip.path,
              "-frames:v",
              "1",
              "-q:v",
              "2",
              path,
            ]);
          },
        );
        frames.push(frame.path);
        extra.push({
          start: start + t,
          end: Math.min(info.duration, start + t + 1),
          text: "[frame]",
        });
      }
    }
    return classify(info.title, headings, [...samples, ...extra], frames);
  });
  await update(s.job, {
    ...decision,
    title: redact(info.title),
    classifier: "project-v1",
    stage: "classified",
  });
  return { info, cues, decision };
}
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
  } catch {
    throw new PublicFailure(
      "Cannot access the pinned GitHub repository. Check the URL or submit a separate video-only run.",
    );
  }
}
export async function collect(
  s: Store,
  screened: Awaited<ReturnType<typeof screen>>,
) {
  if (screened.decision.verdict !== "project")
    throw Error("Screening required");
  await update(s.job, { status: "running", stage: "collecting" });
  const { info, cues } = screened;
  const video = await download(s, info.duration);
  const narration = cues.length ? cues : await speech(s, video, info.duration);
  const repo = s.job.mode === "repo" ? await repository(s) : null;
  if (s.job.mode === "repo" && !repo)
    throw new PublicFailure("Repository required.");
  return {
    video,
    narration,
    repo,
    windows: windows(info),
    outcome: screened.decision.deliverable,
  };
}
export type Material = Awaited<ReturnType<typeof collect>>;
