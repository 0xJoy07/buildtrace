import test from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { writeFile, readFile, rm } from "node:fs/promises";
import { db, pool } from "../src/db";
import { projects as p, chapters } from "../src/db/schema";
import { prepareChapters, claim, update, saveChapter, tick } from "@/features/jobs/jobs";
import { Store, cleanup } from "../src/lib/storage";

test(
  "claim, expiry, fencing, corrupt cache, retries and cleanup",
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    assert.equal(process.env.DATABASE_URL, process.env.TEST_DATABASE_URL);
    assert.match(new URL(process.env.DATABASE_URL!).pathname, /_test$/);
    const [row] = await db
      .insert(p)
      .values({ url: "test", videoId: "test", mode: "video" })
      .returning();
    const storeDir = new Store(row).dir;
    t.after(async () => {
      await db.delete(p).where(eq(p.id, row.id));
      await rm(storeDir, { recursive: true, force: true });
      await pool.end();
    });
    const claims = (await Promise.all([claim(), claim()])).filter(Boolean);
    assert.equal(claims.length, 1);
    const first = claims[0]!;
    assert.equal(first.id, row.id);
    const s = new Store(first);
    let count = 0;
    const put = () =>
      s.file("test.txt", 1, async (path) => writeFile(path, String(++count)));
    const file = await put();
    assert.deepEqual(await put(), file);
    await writeFile(file.path, "corrupt");
    assert.equal(await readFile((await put()).path, "utf8"), "2");
    await update(first, { lease: sql`now()-interval '1 second'` });
    const second = (await claim())!;
    await assert.rejects(update(first, { status: "done" }));
    const c = {
      projectId: row.id,
      idx: 1,
      start: 0,
      end: 1,
      title: "step",
      markdown: "guide",
      sources: [],
      gaps: [],
      status: "done",
    };
    await saveChapter(second, c);
    await prepareChapters(second, 1);
    const prior = await db.select().from(chapters).where(eq(chapters.projectId,row.id));
    assert.equal(prior.length,1);
    await saveChapter(second, c);
    await update(second, { status: "queued", lease: null, owner: null });
    await tick(async () => {
      throw Object.assign(Error("private"), {code:"ETIMEDOUT"});
    });
    const [retry] = await db.select().from(p).where(eq(p.id, row.id));
    assert.equal(retry.done, 1);
    assert.equal(retry.status, "queued");
    assert.equal(retry.attempts, 1);
    assert.ok(!retry.error?.includes("private"));
    await db
      .update(p)
      .set({ status: "done", updated: sql`now()-interval '8 days'` })
      .where(eq(p.id, row.id));
    await cleanup(7);
    await assert.rejects(readFile(file.path));
    assert.deepEqual(
      await db.select().from(chapters).where(eq(chapters.projectId, row.id)),
      [c],
    );
  },
);
