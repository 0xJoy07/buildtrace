import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { pool, db } from "../src/db";
import { projects } from "../src/db/schema";
import { create, read, retry } from "@/features/projects/api";
import { build } from "@/features/jobs/build";
import { tick, PublicFailure } from "@/features/jobs/jobs";
import { transport } from "../src/lib/tools";

const post = (data: unknown) =>
  create(
    new Request("http://localhost/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    }),
  );
test("HTTP input validation", async () => {
  assert.equal((await post({ url: "invalid" })).status, 400);
  assert.equal((await read("missing")).status, 404);
});
test(
  "API to worker to guide using fixture providers",
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    assert.equal(process.env.DATABASE_URL, process.env.TEST_DATABASE_URL);
    assert.match(new URL(process.env.DATABASE_URL!).pathname, /_test$/);
    const url = "https://youtu.be/abcd_123-90",
      repo = "https://github.com/demo/cli";
    const ids: string[] = [];
    t.after(async () => {
      for (const id of ids) {
        await db.delete(projects).where(eq(projects.id, id));
        await rm(join("data", id), { recursive: true, force: true });
      }
      await pool.end();
    });
    assert.equal((await read(randomUUID())).status, 404);
    let scenario = "",
      git = 0,
      full = 0;
    const original = transport.execute;
    const source = "console.log('hello')";
    t.mock.method(transport, "execute", async (cmd: string, args: string[]) => {
      if (cmd === "yt-dlp") {
        if (args.includes("--dump-json"))
          return JSON.stringify({
            title: "Demo",
            duration: 8,
            id: "abcd_123-90",
          });
        const output = args[args.indexOf("-o") + 1];
        if (args.includes("--write-subs")) {
          if (scenario !== "silent")
            await writeFile(
              output.replace("%(ext)s", "en.vtt"),
              "WEBVTT\n\n00:00:00.000 --> 00:00:03.000\nCreate file\n\n00:00:04.000 --> 00:00:07.000\nPrint hello",
            );
        } else {
          if (!args.includes("--download-sections")) full++;
          await original("ffmpeg", [
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=blue:s=320x240:d=8",
            output,
          ]);
        }
        return "";
      }
      if (cmd === "git") {
        git++;
        if (scenario === "bad-repo") throw new PublicFailure("Temporary repository failure", true);
        if (args.includes("clone"))
          await writeFile(join(args.at(-1)!, "HEAD"), "fixture");
        if (args.includes("rev-parse")) return "a".repeat(40);
        if (args.includes("ls-tree"))
          return "100644 blob " + "b".repeat(40) + " 20\tmain.js\0";
        if (args.includes("cat-file")) return source;
        return "";
      }
      return original(cmd, args);
    });
    Object.assign(process.env, {
      AI_URL: "https://example.invalid",
      AI_MODEL: "fixture",
      AI_KEY: "fake",
    });
    t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => {
      const task = JSON.parse(String(init.body)).messages[0].content;
      let data: unknown;
      if (task.includes("Accept as project"))
        data = {
          verdict:
            scenario === "theory"
              ? "rejected"
              : scenario === "thin"
                ? "inconclusive"
                : "project",
          reason: "fixture",
          connected: true,
          deliverable: "CLI",
          steps: [
            { sample: 0, detail: "file" },
            { sample: 1, detail: "print" },
          ],
        };
      else if (task.includes("literal OCR"))
        data = { visible: [source, "Node", "Print", "stdout", "hello", "mkdir demo", "node main.js"].join("\n"), unclear: false };
      else if (task.includes("Analyze this interval"))
        data = {
          goal: "Print",
          concept: "stdout",
          expected: "hello",
          observed: true,
          prerequisites: ["Node"],
          dependencies: [],
          env: [],
          unclear: scenario === "blur",
          blockers: [],
          actions: [
            ...["mkdir demo", scenario === "unsupported" ? "invented command" : "node main.js"].map(text => ({
              kind:"command", path:".", destination:"", at:1, origin:"shown", text,
              before:"", whole:false, line:0, why:"", assumption:"", check:"",
            })),
            {
              kind: "create",
              path: "main.js",
              destination: "",
              at: 1,
              origin: scenario === "blur" ? "unknown" : "shown",
              text: source,
              before: "",
              whole: true,
              line: 1,
              why: "entry",
              assumption: "",
              check: "",
            },
          ],
        };
      else if (task.includes("Choose inclusive"))
        data = { from: 1, to: 1, matches: true, laterChanges: false };
      else if (task.includes("Review from"))
        data = {
          setup: "mkdir demo",
          run: "node main.js",
          smoke: "hello",
          gaps: [],
        };
      else throw Error("Unexpected request");
      return Response.json({
        choices: [{ message: { content: JSON.stringify(data) } }],
      });
    });
    for (const [name, withRepo, status] of [
      ["theory", true, "rejected"],
      ["thin", false, "inconclusive"],
      ["silent", false, "done"],
      ["video", false, "done"],
      ["blur", false, "partial"],
      ["unsupported", false, "partial"],
      ["repo", true, "done"],
      ["bad-repo", true, "queued"],
    ] as const) {
      scenario = name;
      git = 0;
      full = 0;
      const response = await post({ url, repo: withRepo ? repo : null });
      assert.equal(response.status, 202);
      const { id } = await response.json();
      assert.ok(!ids.includes(id));
      ids.push(id);
      assert.equal(full, 0);
      assert.equal(await tick(build), true);
      const row = await (await read(id)).json();
      assert.equal(row.status, status, scenario + " " + JSON.stringify(row));
      assert.ok(!("owner" in row));
      if (!withRepo) assert.equal(git, 0);
      if (status === "rejected" || status === "inconclusive") {
        assert.equal(full, 0);
        assert.equal(git, 0);
      }
      if (scenario === "bad-repo") {
        assert.match(row.error, /repository/);
        for (let n = 0; n < 2; n++) {
          await db
            .update(projects)
            .set({ available: sql`now()` })
            .where(eq(projects.id, id));
          await tick(build);
        }
        const failed = await (await read(id)).json();
        assert.equal(failed.status, "failed");
        assert.equal(failed.attempts, 3);
        const attempts = await Promise.all([retry(id),retry(id)]);
        assert.deepEqual(attempts.map(r=>r.status).sort(), [202,409]);
        await tick(async () => { throw new PublicFailure("Permanent metadata failure"); });
        const permanent = await (await read(id)).json();
        assert.equal(permanent.status, "failed");
        assert.equal(permanent.attempts, 1);
        assert.equal(full, 1, "retry should reuse media checkpoint");
      }
      const result = await (await read(id, true)).json();
      if (scenario === "unsupported") assert.ok(!result[0].markdown.includes("invented command"));
      if (status === "done") {
        assert.ok(result[0].markdown.includes(source));
        if (withRepo) assert.ok(result[0].markdown.includes("a".repeat(40)));
      } else if (status === "partial") assert.ok(row.gaps.length);
      else assert.deepEqual(result, []);
    }
  },
);
