import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../db";
import { projects, artifacts as a, type Project } from "../db/schema";
import { owns } from "@/features/jobs/jobs";

export const hash = (input: unknown) =>
  createHash("sha256").update(JSON.stringify(input)).digest("hex");
async function digest(path: string) {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(path)) h.update(chunk);
  return h.digest("hex");
}
export class Store {
  job: Project;
  dir: string;
  constructor(job: Project) {
    if (!/^[a-f0-9-]{36}$/.test(job.id)) throw Error("Invalid run");
    this.job = job;
    this.dir = join("data", job.id);
  }
  async file(
    key: string,
    input: unknown,
    produce: (path: string) => Promise<void>,
  ) {
    if (!/^[\w-]+\.[a-z0-9]+$/.test(key)) throw Error("Invalid key");
    const projectId = this.job.id;
    const version = hash([
      "pipeline-2",
      process.env.AI_MODEL,
      process.env.AI_URL,
      process.env.STT_MODEL,
      process.env.STT_URL,
      input,
    ]);
    const [old] = await db
      .select()
      .from(a)
      .where(
        and(eq(a.projectId, projectId), eq(a.key, key), eq(a.version, version)),
      );
    await mkdir(this.dir, { recursive: true });
    const pathFor = (sum: string) => join(this.dir, sum + "-" + key);
    if (
      old &&
      (await digest(pathFor(old.checksum)).catch(() => null)) === old.checksum
    )
      return { path: pathFor(old.checksum), sum: old.checksum };
    const temp = join(this.dir, randomUUID() + "-" + key);
    try {
      await produce(temp);
      const size = (await stat(temp)).size;
      if (!size) throw Error("Empty artifact");
      const checksum = await digest(temp);
      const path = pathFor(checksum);
      await rename(temp, path);
      const row = {
        projectId,
        key,
        version,
        checksum,
        size,
        kind: key.split(".").pop()!,
      };
      await db.transaction(async (tx) => {
        const [held] = await tx
          .select({ id: projects.id })
          .from(projects)
          .where(owns(this.job))
          .for("update");
        if (!held) throw Error("Lost lease");
        await tx
          .insert(a)
          .values(row)
          .onConflictDoUpdate({ target: [a.projectId, a.key], set: row });
      });
      return { path, sum: checksum };
    } finally {
      await rm(temp, { force: true });
    }
  }
  async json<T>(
    name: string,
    input: unknown,
    make: () => Promise<T>,
  ): Promise<T> {
    const f = await this.file(name + ".json", input, async (path) =>
      writeFile(path, JSON.stringify(await make())),
    );
    return JSON.parse(await readFile(f.path, "utf8"));
  }
}
export async function cleanup(days: number) {
  if (!Number.isSafeInteger(days) || days < 1) throw Error("Invalid retention");
  const rows = await db.select().from(projects)
    .where(sql`${projects.status} in ('done','partial','rejected','failed','inconclusive')
  and ${projects.updated}<now()-${days} * interval '1 day'
  and exists(select 1 from artifacts where project_id=${projects.id})`);
  for (const job of rows) {
    await rm(new Store(job).dir, { force: true, recursive: true });
    await db.delete(a).where(eq(a.projectId, job.id));
  }
}
