import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { projects, chapters } from "../db/schema";
import { input } from "./input";

function json(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}
const unavailable = () =>
  json(
    { error: "Database unavailable. Check DATABASE_URL and migrations." },
    503,
  );
export async function create(req: Request) {
  if (!req.headers.get("content-type")?.startsWith("application/json"))
    return json({ error: "Expected JSON" }, 415);
  let values;
  try {
    const raw = await req.text();
    if (raw.length > 4096) throw Error();
    values = input(JSON.parse(raw));
  } catch {
    return json(
      {
        error:
          "Use one HTTPS YouTube watch or youtu.be URL and optionally a GitHub repository URL.",
      },
      400,
    );
  }
  if (!process.env.DATABASE_URL) return unavailable();
  try {
    const [run] = await db
      .insert(projects)
      .values(values)
      .returning({ id: projects.id, status: projects.status });
    return json(run, 202);
  } catch {
    return unavailable();
  }
}
export async function read(id: string, files = false) {
  const missing = () => json({ error: "Project not found" }, 404);
  if (!z.uuid().safeParse(id).success) return missing();
  if (!process.env.DATABASE_URL) return unavailable();
  try {
    const [p] = await db.select().from(projects).where(eq(projects.id, id));
    if (!p) return missing();
    if (files)
      return json(
        ["inconclusive", "rejected"].includes(p.status)
          ? []
          : await db
              .select()
              .from(chapters)
              .where(eq(chapters.projectId, id))
              .orderBy(asc(chapters.idx)),
      );
    const {
      videoId,
      title,
      mode,
      commit,
      verdict,
      reason,
      evidence,
      deliverable,
      status,
      stage,
      done,
      total,
      gaps,
      error,
      attempts,
    } = p;
    return json({
      id,
      videoId,
      title,
      mode,
      commit,
      verdict,
      reason,
      evidence,
      deliverable,
      status,
      stage,
      done,
      total,
      gaps,
      error,
      attempts,
    });
  } catch {
    return unavailable();
  }
}
