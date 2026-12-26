import {
  pgTable,
  text,
  uuid,
  integer,
  doublePrecision,
  timestamp,
  jsonb,
  index,
  primaryKey,
  check,
  bigint,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

const time = (name: string) => timestamp(name, { withTimezone: true });
export type Evidence = { start: number; end: number; detail: string };
export type Gap = { at: number; reason: string };
export const projects = pgTable(
  "projects",
  {
    id: uuid().defaultRandom().primaryKey(),
    videoId: text("video_id").notNull(),
    url: text().notNull(),
    mode: text({ enum: ["repo", "video"] }).notNull(),
    repo: text(),
    commit: text(),
    title: text(),
    verdict: text({ enum: ["project", "rejected", "inconclusive"] }),
    reason: text(),
    deliverable: text(),
    evidence: jsonb().$type<Evidence[]>(),
    classifier: text(),
    status: text({
      enum: [
        "queued",
        "screening",
        "running",
        "failed",
        "rejected",
        "inconclusive",
        "partial",
        "done",
      ],
    })
      .default("queued")
      .notNull(),
    stage: text().default("queued").notNull(),
    done: integer().default(0).notNull(),
    total: integer(),
    gaps: jsonb().$type<Gap[]>(),
    error: text(),
    attempts: integer().default(0).notNull(),
    owner: uuid(),
    lease: time("lease"),
    available: time("available").defaultNow().notNull(),
    created: time("created").defaultNow().notNull(),
    updated: time("updated").defaultNow().notNull(),
  },
  (t) => [
    index("by_video").on(t.videoId),
    index("queue").on(t.status, t.available),
    check(
      "repo_mode",
      sql`(${t.mode}='repo' and ${t.repo} is not null) or (${t.mode}='video' and ${t.repo} is null)`,
    ),
  ],
);
const projectId = () =>
  uuid("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" });
export const chapters = pgTable(
  "chapters",
  {
    projectId: projectId(),
    idx: integer().notNull(),
    title: text().notNull(),
    start: doublePrecision().notNull(),
    end: doublePrecision().notNull(),
    markdown: text().notNull(),
    sources: jsonb().$type<Evidence[]>().notNull(),
    gaps: jsonb().$type<Gap[]>().notNull(),
    status: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.idx] })],
);
export const artifacts = pgTable(
  "artifacts",
  {
    projectId: projectId(),
    key: text().notNull(),
    kind: text().notNull(),
    checksum: text().notNull(),
    version: text().notNull(),
    size: bigint({ mode: "number" }).notNull(),
    expires: time("expires"),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.key] })],
);
export type Project = typeof projects.$inferSelect;
export type Chapter = typeof chapters.$inferInsert;
