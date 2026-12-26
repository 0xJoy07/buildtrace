import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Store } from "@/lib/storage";
import { run } from "@/lib/tools";
import type { Material } from "@/features/ingestion/collect";

type Video = Material["video"];
type Span = Material["windows"][number];
export async function changes(video: string, start: number, end: number) {
  // Downsample locally, then use native pixels for the selected timestamps.
  const { stderr } = await promisify(execFile)(
    "ffmpeg",
    [
      "-hide_banner",
      "-nostdin",
      "-ss",
      String(start),
      "-i",
      video,
      "-t",
      String(end - start),
      "-vf",
      "fps=2,scale=320:-2,select='gt(scene,0.025)',showinfo",
      "-an",
      "-f",
      "null",
      "-",
    ],
    {
      timeout: 180000,
      maxBuffer: 8000000,
      windowsHide: true,
      env: {
        NODE_ENV: process.env.NODE_ENV,
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
      },
    },
  );
  const times = new Set<number>();
  for (let t = start; t < end; t += 30) times.add(t);
  let last = -5;
  for (const m of stderr.matchAll(/pts_time:\s*([\d.]+)/g)) {
    const t = start + Number(m[1]);
    if (t - last < 4 || t >= end) continue;
    last = t;
    times.add(Math.max(start, t - 0.5));
    if (t + 0.5 < end - 0.05) times.add(t + 0.5);
  }
  return [...times].sort((a, b) => a - b);
}
export async function frame(s: Store, video: Video, t: number) {
  const f = await s.file(
    "frame-" + Math.round(t * 1000) + ".jpg",
    [video.sum, t],
    async (path) => {
      await run("ffmpeg", [
        "-v",
        "error",
        "-ss",
        String(t),
        "-i",
        video.path,
        "-frames:v",
        "1",
        "-q:v",
        "2",
        path,
      ]);
    },
  );
  return { ...f, t };
}
export async function sample(s: Store, video: Video, span: Span, i: number) {
  const times = await s.json("changes-" + i, [video.sum, span], () =>
    changes(video.path, span.start, span.end),
  );
  const frames = [];
  let last = "";
  for (const t of times.filter(
    (t) => t === span.start || t < span.end - 0.05,
  )) {
    const f = await frame(s, video, t);
    if (f.sum !== last) frames.push(f);
    last = f.sum;
  }
  return frames;
}
export async function crops(s: Store, f: Awaited<ReturnType<typeof frame>>) {
  const result = [];
  for (const [index, box] of [
    "iw*.35:ih:0:0",
    "iw*.8:ih*.8:iw*.2:0",
    "iw:ih*.4:0:ih*.6",
  ].entries()) {
    const crop = await s.file(
      "crop-" + Math.round(f.t * 1000) + "-" + index + ".jpg",
      f.sum,
      async (path) => {
        await run("ffmpeg", [
          "-v",
          "error",
          "-i",
          f.path,
          "-vf",
          "crop=" + box,
          "-q:v",
          "2",
          path,
        ]);
      },
    );
    result.push(crop.path);
  }
  return result;
}
