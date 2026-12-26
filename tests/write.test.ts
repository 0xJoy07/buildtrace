import test from "node:test";
import assert from "node:assert/strict";
import { write } from "@/features/guide/write";
import type { Step } from "@/features/analysis/understand";
import { redact } from "../src/lib/tools";
const step: Step = {
  start: 0,
  end: 10,
  title: "Hello",
  group: 0,
  concept: "stdout",
  expected: "hi",
  goal: "Print",
  observed: true,
  prerequisites: ["Node"],
  dependencies: [],
  env: ["API_KEY=unsafe", "PORT"],
  blockers: [],
  unclear: false,
  gaps: [],
  actions: [
    {
      at: 2,
      path: "main.js",
      destination: "",
      origin: "shown",
      whole: true,
      kind: "create",
      before: "",
      line: 1,
      text: "console.log('hi')",
      why: "entry",
      assumption: "",
      check: "",
    },
  ],
};
const report = {
  setup: "Create folder",
  run: "node main.js",
  smoke: "Look for hi",
  gaps: [],
};
test("guide includes links, complete edits, names only, and no verification claim", () => {
  const result = write(
    "id",
    "abc",
    "CLI",
    [step],
    new Map([["main.js", { lines: [step.actions[0].text], complete: true }]]),
    report,
  );
  assert.deepEqual(result.gaps, []);
  const md = result.chapters[0].markdown;
  for (const value of [
    "?t=2",
    "PORT",
    "not independently verified",
    "console.log",
    "Look for hi",
  ])
    assert.ok(md.includes(value));
  assert.ok(!md.includes("unsafe"));
  assert.ok(!redact('API_KEY="abcd"').includes("abcd"));
});
test("cross-chapter audit marks unresolved code partial", () => {
  const result = write(
    "id",
    "abc",
    "CLI",
    [step],
    new Map([
      [
        "main.js",
        {
          lines: ["import x from './absent'; import z from 'zod';"],
          complete: false,
        },
      ],
    ]),
    report,
  );
  assert.equal(result.chapters[0].status, "partial");
  assert.ok(result.gaps.length >= 3, JSON.stringify(result.gaps));
});
test("suggestions alone cannot establish completion", () => {
  const proposed: Step = {
    ...step,
    actions: [
      {
        ...step.actions[0],
        origin: "suggested implementation",
        assumption: "Node",
        check: "prints hi",
      },
    ],
  };
  assert.ok(
    write(
      "id",
      "abc",
      "CLI",
      [proposed],
      new Map([["main.js", { lines: ["example"], complete: true }]]),
      report,
    ).gaps.length,
  );
});
test("secrets and local paths are filtered without mangling ordinary identifiers", () => {
  for (const text of [
    "Authorization: Basic abcdef",
    "D:\\workspace\\demo.ts",
    "API_KEY=demo",
  ])
    assert.notEqual(redact(text), text);
  for (const text of ["const monkey = 7;", "const key = event.key;"])
    assert.equal(redact(text), text);
});
