import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apply, type Action, type Tree } from "@/features/analysis/reconstruct";
import { changes } from "@/features/analysis/frames";
import { run } from "../src/lib/tools";
import { blob, range } from "@/features/repository/match";
export const base: Action = {
  path: "a.ts",
  at: 1,
  kind: "create",
  origin: "shown",
  line: 1,
  whole: false,
  text: "one\ntwo",
  before: "",
  assumption: "",
  check: "",
  why: "",
  destination: "",
};
test("overlap, conflict, move and deletion", () => {
  const tree: Tree = new Map();
  assert.equal(apply(tree, base), null);
  assert.equal(apply(tree, { ...base, line: 2, text: "two\nthree" }), null);
  assert.ok(apply(tree, { ...base, line: 2, text: "unclear" }));
  assert.deepEqual(tree.get("a.ts")?.lines, ["one", "two", "three"]);
  assert.ok(apply(tree, { ...base, origin: "explained" }));
  assert.equal(
    apply(tree, { ...base, kind: "move", destination: "b.ts" }),
    null,
  );
  assert.equal(apply(tree, { ...base, path: "b.ts", kind: "delete" }), null);
  assert.equal(tree.size, 0);
  assert.ok(apply(tree, { ...base, path: "../hidden" }));
});
test("native ffmpeg detects changes inside 30 seconds", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "bt-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "sample.mp4");
  await run("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=black:s=320x240:d=2",
    "-f",
    "lavfi",
    "-i",
    "color=white:s=320x240:d=2",
    "-filter_complex",
    "concat=n=2:v=1:a=0",
    file,
  ]);
  const stamps = await changes(file, 0, 4);
  assert.ok(
    stamps.includes(1.5) && stamps.includes(2.5),
    JSON.stringify(stamps),
  );
});
test("Git blob is pinned, bounded and never read from working tree", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "bt-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const git = (...args: string[]) => run("git", ["-C", dir, ...args]);
  await git("init");
  const path = "example.js";
  await writeFile(join(dir, path), "one\ntwo\nthree\n");
  const oid = (await git("hash-object", "-w", path)).trim();
  await writeFile(join(dir, path), "modified");
  const repo = { dir, sha: "test", files: [{ path, oid }] };
  const source = await blob(repo, path);
  assert.equal(await blob(repo, "../other"), undefined);
  const pick = { matches: true, laterChanges: false, from: 2, to: 2 };
  assert.equal(range(source!, pick)?.text, "two");
  assert.equal(range(source!, { ...pick, to: 4 }), undefined);
});
test("a conflicting second creation cannot overwrite a full snapshot", () => {
  const tree: Tree = new Map();
  apply(tree, { ...base, whole: true });
  assert.ok(apply(tree, { ...base, whole: true, text: "changed" }));
  assert.deepEqual(tree.get(base.path)?.lines, ["one", "two"]);
});
