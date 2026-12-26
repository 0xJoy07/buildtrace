import { and, eq, gt, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db } from "@/db";
import {
  projects as p,
  chapters,
  type Project,
  type Chapter,
} from "@/db/schema";

const lease = sql`now()+interval '90 seconds'`;
export class PublicFailure extends Error {
  readonly temporary: boolean;
  constructor(message: string, temporary = false) {
    super(message);
    this.temporary = temporary;
  }
}

export function transient(error: unknown): boolean {
  if (error instanceof PublicFailure) return error.temporary;
  if (!(error instanceof Error)) return false;
  const code = (error as NodeJS.ErrnoException).code ?? "";
  return error.name === "TimeoutError" ||
    /^(EAI_AGAIN|ECONNRESET|ETIMEDOUT|ECONNREFUSED|UND_ERR_CONNECT_TIMEOUT|40001|40P01|57P01)$/.test(code) ||
    (error.cause instanceof Error && error.cause !== error && transient(error.cause));
}

export function providerFailure(provider: string, status: number) {
  return new PublicFailure(
    provider + " request failed (HTTP " + status + "). Check access, model and quota.",
    [408, 429, 500, 502, 503, 504].includes(status),
  );
}
export async function claim() {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(p)
      .where(
        sql`
    (${p.status}='queued' and ${p.available}<=now()) or
    (${p.status} in ('screening','running') and ${p.lease}<=now())`,
      )
      .orderBy(p.available)
      .limit(1)
      .for("update", { skipLocked: true });
    if (!row) return;
    const [job] = await tx
      .update(p)
      .set({
        owner: randomUUID(),
        lease,
        status: "screening",
        stage: "screening",
        updated: sql`now()`,
        error: null,
      })
      .where(eq(p.id, row.id))
      .returning();
    return job;
  });
}
export function owns(job: Project) {
  return and(
    eq(p.id, job.id),
    eq(p.owner, job.owner!),
    gt(p.lease, sql`now()`),
  );
}
export async function update(
  job: Project,
  values: Parameters<ReturnType<typeof db.update<typeof p>>["set"]>[0],
) {
  const [row] = await db
    .update(p)
    .set({ ...values, updated: sql`now()` })
    .where(owns(job))
    .returning({ id: p.id });
  if (!row) throw Error("Lease expired");
}
export async function prepareChapters(job: Project, total: number) {
  await db.transaction(async (tx) => {
    const [locked] = await tx
      .update(p)
      .set({ done: 0, total, gaps: null })
      .where(owns(job))
      .returning({ id: p.id });
    if (!locked) throw Error("Lease expired");
    // Preserve prior checkpoints until each replacement is safely upserted.
  });
}
export async function saveChapter(job: Project, c: Chapter) {
  if (c.projectId !== job.id) throw Error("Wrong project");
  await db.transaction(async (tx) => {
    const [locked] = await tx
      .update(p)
      .set({ done: sql`greatest(${p.done},${c.idx})`, updated: sql`now()` })
      .where(owns(job))
      .returning({ id: p.id });
    if (!locked) throw Error("Lease expired");
    await tx
      .insert(chapters)
      .values(c)
      .onConflictDoUpdate({
        target: [chapters.projectId, chapters.idx],
        set: c,
      });
  });
}
export type Result = Pick<Project, "gaps"> & {
  status: "done" | "partial" | "rejected" | "inconclusive";
};
export async function tick(processJob: (job: Project) => Promise<Result>) {
  const job = await claim();
  if (!job) return false;
  const timer = setInterval(
    () =>
      void update(job, { lease }).catch(() => {
        /* Retry transient failures on the next heartbeat. Expired writes remain fenced. */
      }),
    25000,
  );
  try {
    const result = await processJob(job);
    await update(job, {
      ...result,
      stage: result.status,
      owner: null,
      lease: null,
    });
  } catch (err) {
    const attempts = job.attempts + 1;
    const retry = transient(err) && attempts < 3;
    await update(job, {
      status: retry ? "queued" : "failed",
      attempts,
      owner: null,
      lease: null,
      available: retry ? sql`now()+${15 * 2 ** (attempts-1)} * interval '1 second'` : sql`now()`,
      error:
        err instanceof PublicFailure
          ? err.message
          : "Processing failed. Check the worker dependencies and configuration.",
    });
  } finally {
    clearInterval(timer);
  }
  return true;
}
