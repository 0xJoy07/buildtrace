import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ask } from "@/features/analysis/ai";
import { run } from "../src/lib/tools";
import { speech } from "@/features/ingestion/transcript";
import type { Store } from "../src/lib/storage";
import { z } from "zod";
test("timed speech fallback sends an audio file and offsets valid segments", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "bt-audio-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "tone.wav");
  await run("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "sine=duration=1",
    path,
  ]);
  const store = {
    file: async (
      name: string,
      _: unknown,
      produce: (path: string) => Promise<void>,
    ) => {
      const path = join(dir, name);
      await produce(path);
      return { path, sum: "hash" };
    },
    json: async (_: string, hash: string, produce: () => Promise<unknown>) =>
      produce(),
  } as unknown as Store;
  Object.assign(process.env, {
    STT_URL: "https://example.invalid",
    STT_KEY: "test",
    STT_MODEL: "mock",
  });
  t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => {
    assert.ok((init.body as FormData).get("file") instanceof Blob);
    return Response.json({
      segments: [
        { start: 0, end: 2, text: "hello" },
        { start: 2, end: 4, text: "invalid" },
      ],
    });
  });
  assert.deepEqual(await speech(store, { path, sum: "tone" }, 1, 90), [
    { start: 90, end: 91, text: "hello" },
  ]);
});
test("provider errors stay technical and do not leak response details", async (t) => {
  Object.assign(process.env, {
    AI_URL: "https://example.invalid",
    AI_KEY: "test",
    AI_MODEL: "mock",
  });
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("sensitive", { status: 429 }),
  );
  await assert.rejects(
    ask(z.object({}), "classify", {}),
    (e) =>
      e instanceof Error &&
      e.message.includes("Model request failed") &&
      !e.message.includes("sensitive"),
  );
});
