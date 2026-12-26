import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { Cue } from "@/features/screening/classify";
import { run, redact } from "@/lib/tools";
import { PublicFailure, providerFailure, transient } from "@/features/jobs/jobs";
import type { Store } from "@/lib/storage";

function seconds(time: string) {
  return time.split(":").reduce((n, s) => n * 60 + Number(s), 0);
}
export function captions(vtt: string, duration: number) {
  const cues: Cue[] = [];
  let previous = "";
  for (const block of vtt.replaceAll("\r", "").split(/\n\n+/)) {
    const match = block.match(/^([\d:.]+) --> ([\d:.]+).*\n([\s\S]*)/m);
    if (!match) continue;
    const start = seconds(match[1]),
      end = Math.min(duration, seconds(match[2]));
    const full = match[3]
      .replace(/<[^>]*>/g, "")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&")
      .replace(/\s+/g, " ")
      .trim();
    const words = full.split(" ");
    let overlap = Math.min(words.length, previous.split(" ").length);
    while (
      overlap &&
      !(" " + previous).endsWith(" " + words.slice(0, overlap).join(" "))
    )
      overlap--;
    const text = redact(words.slice(overlap).join(" "));
    previous = full;
    if (text && start >= 0 && start < end) cues.push({ start, end, text });
  }
  return cues;
}
export async function speech(
  store: Store,
  video: { path: string; sum: string },
  duration: number,
  offset = 0,
) {
  const { STT_URL, STT_MODEL, STT_KEY } = process.env;
  if (!STT_URL || !STT_MODEL || !STT_KEY) return [];
  const audio = await run("ffprobe", [
    "-v",
    "error",
    "-select_streams",
    "a",
    "-show_entries",
    "stream=index",
    "-of",
    "csv=p=0",
    video.path,
  ]);
  if (!audio.trim()) return [];
  const cues: Cue[] = [];
  for (let start = 0; start < duration; start += 600) {
    const length = Math.min(600, duration - start);
    const name = "audio-" + Math.round(offset * 1000) + "-" + start;
    const part = await store.file(
      name + ".mp3",
      [video.sum, length],
      async (path) => {
        await run("ffmpeg", [
          "-v",
          "error",
          "-ss",
          String(start),
          "-i",
          video.path,
          "-t",
          String(length),
          "-ac",
          "1",
          "-ar",
          "16000",
          path,
        ]);
      },
    );
    const segments = await store.json(name, part.sum, async () => {
      const body = new FormData();
      body.set(
        "file",
        new Blob([new Uint8Array(await readFile(part.path))]),
        "speech.mp3",
      );
      body.set("model", STT_MODEL);
      body.set("response_format", "verbose_json");
      try {
        const r = await fetch(STT_URL, {
          method: "POST",
          body,
          redirect: "error",
          signal: AbortSignal.timeout(180000),
          headers: { Authorization: "Bearer " + STT_KEY },
        });
        if (!r.ok) throw providerFailure("Speech", r.status);
        return z
          .object({
            segments: z.array(
              z.object({
                start: z.number(),
                end: z.number(),
                text: z.string(),
              }),
            ),
          })
          .parse(await r.json()).segments;
      } catch (error) {
        if (error instanceof PublicFailure) throw error;
        if (transient(error)) throw new PublicFailure("Speech connection failed temporarily.", true);
        throw new PublicFailure(
          "Speech transcription failed. Check STT settings.",
        );
      }
    });
    for (const s of segments)
      if (s.start >= 0 && s.start < length && s.end > s.start)
        cues.push({
          start: offset + start + s.start,
          end: offset + start + Math.min(length, s.end),
          text: redact(s.text),
        });
  }
  return cues;
}
