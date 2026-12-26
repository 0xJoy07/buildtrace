import test from "node:test";
import assert from "node:assert/strict";
import { input } from "@/features/ingestion/input";
import { validate } from "@/features/screening/classify";
import { captions } from "@/features/ingestion/transcript";
import { windows } from "@/features/ingestion/collect";
test("canonical single video and optional GitHub", () => {
  const url = "https://youtu.be/abcd_123-90";
  assert.equal(input({ url }).mode, "video");
  assert.equal(
    input({ url, repo: "https://github.com/user/app.git" }).repo,
    "https://github.com/user/app",
  );
  for (const bad of [
    url + "?list=foo",
    url + "/path",
    "https://youtube.com.evil/watch?v=abcd_123-90",
  ])
    assert.throws(() => input({ url: bad }));
  assert.throws(() => input({ url, repo: "https://github.com/user/.." }));
});
test("only distinct grounded steps can qualify", () => {
  const cues = captions(
    "WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nwrite CLI\n\n00:00:05.000 --> 00:00:07.000\nCLI parse input",
    10,
  );
  assert.equal(cues[1].text, "parse input");
  const d = {
    verdict: "project" as const,
    reason: "implementation",
    connected: true,
    deliverable: "CLI",
    steps: [
      { sample: 0, detail: "write" },
      { sample: 1, detail: "parse" },
    ],
  };
  assert.equal(validate(d, cues).verdict, "project");
  assert.equal(
    validate({ ...d, connected: false }, cues).verdict,
    "inconclusive",
  );
  assert.equal(validate(d, []).verdict, "inconclusive");
  assert.equal(
    validate({ ...d, verdict: "rejected" }, cues).verdict,
    "rejected",
  );
  assert.equal(validate(d, cues.slice(1)).verdict, "inconclusive");
  assert.deepEqual(
    windows({ title: "A", id: "x", duration: 1801 }).map((c) => c.end),
    [900, 1800, 1801],
  );
});
test("malformed repo cannot turn into a video-only run", () => {
  for (const repo of ["/", ".git"])
    assert.throws(() => input({ url: "https://youtu.be/TCEfKypUGLc", repo }));
});
test("chapter gaps and overlaps preserve coverage exactly once", () => {
  const result = windows({
    id: "id",
    title: "demo",
    duration: 30,
    chapters: [
      { title: "A", start_time: 5, end_time: 18 },
      { title: "B", start_time: 15, end_time: 28 },
    ],
  });
  assert.deepEqual(
    result.map((s) => [s.start, s.end]),
    [
      [0, 5],
      [5, 18],
      [18, 28],
      [28, 30],
    ],
  );
});

test("ten hours have forty contiguous resumable windows", () => {
  const spans = windows({ id: "TCEfKypUGLc", title: "Test", duration: 36000 });
  assert.equal(spans.length, 40);
  spans.forEach(({start,end},i) => {
    assert.equal(start, i * 900);
    assert.equal(end, (i + 1) * 900);
  });
});
