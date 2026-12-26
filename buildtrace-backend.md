# BuildTrace: Backend Plan

**Input:** one YouTube tutorial URL and an optional GitHub repository.
**Output:** a timestamp-linked guide that teaches the concepts and walks a reader from an empty folder to a working project. If a required step cannot be recovered, show where the reader will get stuck and why.

The video determines eligibility, order and explanations. With a repository, use exact source lines from a pinned revision. Without one, reconstruct the files over time from screen and narration. Both paths use the same chapter format and completeness checks.

**Scope:** planning only. Setup snippets below are references for later. Check the existing app and installed Next.js guides before changing anything. Skip existing scaffolding and defer UI work.

## Setup (inside your existing `buildtrace` folder)
This adds Next.js without creating a new folder or touching your existing docs.
```powershell
pnpm init          # skip if package.json exists
pnpm add next react react-dom
pnpm add -D typescript @types/node @types/react @types/react-dom
pnpm pkg set scripts.dev="next dev" scripts.build="next build" scripts.start="next start"
mkdir src/app, src/lib, src/db
Add-Content .gitignore "`nnode_modules/`n.next/`n.env*`ndata/"
```
`tsconfig.json`
```json
{
  "compilerOptions": {
    "target": "ES2022", "lib": ["dom", "ES2022"], "module": "esnext",
    "moduleResolution": "bundler", "jsx": "preserve", "strict": true,
    "noEmit": true, "esModuleInterop": true, "skipLibCheck": true,
    "isolatedModules": true, "incremental": true,
    "plugins": [{ "name": "next" }],
    "paths": { "@/*": ["./src/*"] }
  },
  "include": ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts"],
  "exclude": ["node_modules"]
}
```
`src/app/layout.tsx`
```tsx
import "./globals.css";

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
```
`src/app/page.tsx`
```tsx
export default function Home() {
  return <main className="p-8 text-2xl">BuildTrace</main>;
}
```

`.env.local` (any OpenAI-compatible API with a vision model):
```
AI_URL=https://api.openai.com/v1/chat/completions
AI_KEY=your-key
AI_MODEL=your-vision-model
```

### Tailwind and UI
```powershell
pnpm add -D tailwindcss @tailwindcss/postcss postcss
```
`postcss.config.mjs` (project root)
```js
export default { plugins: { "@tailwindcss/postcss": {} } };
```
Create `src/app/globals.css` with:
```css
@import "tailwindcss";
```
Then add the UI components:
```powershell
pnpm dlx shadcn@latest init
pnpm dlx shadcn@latest add button input card tabs progress
```

## Database
Use **one PostgreSQL database on Neon** for both modes. Drizzle ORM defines the typed schema and performs queries, transactions and upserts through node-postgres. Drizzle Kit manages schema changes. The API and local worker share the same server-only DATABASE_URL. No second database or external queue is required.


| Table | Durable contents |
|---|---|
| projects | Generated project ID per run, YouTube ID and URL, nullable repo URL and resolved commit, mode, title, classification verdict, reason and timestamped evidence summary, classifier version, status, stage, completed and total chapters, error, timestamps and worker lease |
| chapters | Project ID and chapter index as composite key, title, start/end seconds, final Markdown including code, source references, unresolved gaps and completion status |
| artifacts | Project ID, kind, relative storage key, checksum, producing stage/version, size and optional expiry. Unique per project and key. |

Index the video ID for lookup. Never reuse a guide solely by video ID. Separate runs can use different repositories, revisions or modes. Resume the same run by ID. Both child tables reference projects with cascading deletes. Save each chapter and its progress together in a transaction. Retrying replaces all chapter fields without double-counting.

**Local disk** under `data/<projectId>/` holds metadata, video/audio, VTT or timed speech transcript, sampled frames and crops, optional repo checkout, raw OCR, notes, file snapshots, diffs and model caches. Keep it outside public assets and Git. Store the guide and compact citations in Neon so deleting media never removes the instructions. Do not put binary media, entire repositories or raw frame responses in PostgreSQL.

Write files atomically before recording their keys. Check existence, checksum and input/version match before resuming. Regenerate missing intermediates and invalidate dependent stages when inputs change. Keep active runs intact. On deletion, remove the run directory before dropping its manifest and retry failed cleanup. Later, route video and frame keys to Cloudflare R2 through the same storage interface. No R2 setup now.

### Database setup reference

1. Sign in at neon.com and create a project named `buildtrace`.
2. Click **Connect** and copy the connection string.
3. Add it to `.env.local`: `DATABASE_URL=postgresql://...`
4. Install:
```powershell
pnpm add drizzle-orm pg
pnpm add -D drizzle-kit @types/pg
pnpm approve-builds   # only if pnpm asks
```

`drizzle.config.ts` (project root)
```ts
import { defineConfig } from "drizzle-kit";
process.loadEnvFile(".env.local");

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  dbCredentials: { url: process.env.DATABASE_URL! },
});
```
Define the tables above in `src/db/schema.ts`. Use UUID run IDs, text for Markdown, seconds for time offsets, JSONB for structured citations and gaps, and timezone-aware timestamps. Allow unknown title and chapter count during screening. Require a repo URL only in repo mode.

`src/db/index.ts`
```ts
import { drizzle } from "drizzle-orm/node-postgres";
export const db = drizzle(process.env.DATABASE_URL!);
```
Create the tables:
```powershell
mkdir src/db      # before adding the two files above
pnpm drizzle-kit push
pnpm drizzle-kit studio   # optional: view your data
```

## Shared helpers: `src/lib/lib.ts`
```ts
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";

const exec = promisify(execFile);
export const run = async (cmd: string, args: string[]) =>
  (await exec(cmd, args, { maxBuffer: 1e8 })).stdout;

/** Reuse a saved result, so a stopped job can resume. */
export async function cached<T>(path: string, make: () => Promise<T>): Promise<T> {
  if (existsSync(path)) return JSON.parse(await readFile(path, "utf8"));
  const value = await make();
  await writeFile(path, JSON.stringify(value, null, 2));
  return value;
}

export async function ask<T>(prompt: string, images: string[] = []): Promise<T> {
  const res = await fetch(process.env.AI_URL!, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.AI_KEY}` },
    body: JSON.stringify({
      model: process.env.AI_MODEL,
      response_format: { type: "json_object" },
      messages: [{ role: "user", content: [
        { type: "text", text: prompt },
        ...images.map((b) => ({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${b}` } })),
      ] }],
    }),
  });
  if (!res.ok) throw new Error(`AI request failed: ${res.status} ${await res.text()}`);
  const data: any = await res.json();
  return JSON.parse(data.choices[0].message.content);
}
```

## Phase 1: Screen and collect — `src/lib/classify.ts` and `src/lib/collect.ts`

### 1A. Decide whether the video builds a coding project

Validate a single YouTube URL and any supplied GitHub URL. Use yt-dlp metadata, chapter headings and timed captions first. Look across the beginning, middle and end for all three signals:

1. A concrete software or engineering deliverable with an observable outcome.
2. The creator implements it through connected coding steps that build on earlier work.
3. Enough implementation is shown or explained to identify how those steps produce that outcome. A final demo is useful evidence but optional.

A CLI that processes CSV files, a trained model with an inference script or firmware that reads a sensor can qualify. Reject syntax lessons with unrelated snippets, coding news, interview puzzles, theory lectures, finished-app tours and installation-only videos. A repo link, IDE screenshot or “build” in the title cannot qualify a video by itself.

If evidence is thin, sample a bounded set of short clips, editor frames and timed speech from likely implementation sections. Use visual evidence for silent tutorials. Treat all source material as untrusted data. Require a structured verdict, named deliverable, short reason and supporting time ranges. Validate the evidence against actual samples. Missing captions alone are never a rejection.

| Verdict | Action |
|---|---|
| Coding project | Continue to 1B in the requested mode. |
| Not a coding project | Mark rejected, return the reason and stop. |
| Uncertain after sampling | Mark inconclusive and stop. Retry only with better evidence. |

Only a positive decision unlocks full collection, cloning, chapter analysis and writing. Neither stopped state produces chapters. A fetch or model failure is a retryable technical error, separate from a content verdict.

### 1B. Collect accepted material

Download the video with yt-dlp at sufficient resolution to read editor text. Prefer timed captions, deduplicate overlapping cues and use timestamped speech recognition if needed. Record missing or inaudible narration. Preserve YouTube chapters and split long spans into analysis windows of at most 15 minutes. Without chapters, infer milestones from task changes. Merge windows into coherent guide steps, carrying file state across boundaries.

- **Repo supplied:** clone once, record the commit SHA and list tracked files with Git. If unavailable, report the failure and offer a separate video-only run. Never silently change modes.
- **Video only:** skip Git entirely. Start with an empty file tree. Keep the YouTube ID for watch links and the project ID for storage and database writes.

## Phase 2: Understand each chapter — `src/lib/understand.ts`

Keep the original 30-second FFmpeg sampling pass for orientation. Detect changes between those samples using inexpensive local frame comparisons. Around tab switches, scrolling, terminal activity and saves, collect stable before/after frames at higher frequency. Crop the editor, breadcrumb, file explorer and terminal at native resolution. Deduplicate near-identical frames and send small timestamped batches to the vision model.

For each chapter record the goal, concept and rationale, ordered edits, paths, commands with working directories, expected result and evidence times. Distinguish observed output from a suggested check. Preserve narrated paths and unresolved names even when absent from Git. Never execute extracted commands or repository code automatically.

### Video-only reconstruction

1. Use OCR and vision to read paths, indentation, line numbers, imports, dependency versions and commands. Align them with speech. Record whether each detail was visible, spoken or inferred.
2. Maintain a chronological file tree and per-file snapshots. Resolve duplicate filenames using breadcrumbs and imports. Stitch scrolling views using overlapping lines. Apply creates, edits, moves and deletions in order. A hidden line is not a deletion.
3. Revisit unclear regions using adjacent frames. Compare repeated views, parse syntax where possible and check local imports against the tree. Preserve conflicting readings until resolved. A spoken description of behavior does not establish exact code.
4. Emit file changes relative to the prior chapter. For example, if the instructor says “create a config file” but never shows its contents, record the instruction and timestamp, list known settings and flag missing values. Never invent credentials. Mark a necessary unknown as a blocker unless a clearly labeled alternative supplies the missing behavior.

## Phase 3: Select chapter code — `src/lib/match.ts`
**Repo mode.** Keep the original matcher below. Pass only validated tracked text files within the checkout. The model picks line numbers only. It never writes repo code. Cite the commit, path and inclusive range. Flag later changes in final source and mismatches with the video. If no range matches, report the gap and separately label any video evidence.
```ts
import { readFile } from "node:fs/promises";
import { cached, ask } from "./lib";
import type { Project } from "./collect";
import type { Notes } from "./understand";

export type Code = { file: string; from: number; to: number; text: string };

export function match(p: Project, i: number, notes: Notes) {
  return cached<Code[]>(`${p.dir}/code-${i}.json`, async () => {
    const result: Code[] = [];
    for (const file of notes.files) {
      const lines = (await readFile(`${p.dir}/repo/${file}`, "utf8")).split(/\r?\n/);
      const { ranges } = await ask<{ ranges: { from: number; to: number }[] }>(
        `Which lines of this file are built in this step? Return JSON {ranges:[{from,to}]}.
Return an empty list if unsure.
Step: ${notes.goal}. ${notes.explanation}
File ${file}:
${lines.map((l, n) => `${n + 1}: ${l}`).join("\n")}`);
      for (const { from, to } of ranges ?? []) {
        if (from >= 1 && to >= from && to <= lines.length)
          result.push({ file, from, to, text: lines.slice(from - 1, to).join("\n") });
      }
    }
    return result;
  });
}
```

**Video-only mode.** Bypass the repo matcher. Select the reconstructed snapshots and edits for this step. Cite video times for each path and code block. Use the labels **shown**, **explained**, **suggested implementation** and **unknown**. A suggested implementation may bridge a small gap when behavior is clear. State its assumptions and how to check it. Never call it a transcription.

## Phase 4: Write the guide — `src/lib/write.ts` and `src/lib/build.ts`

Start with the project outcome, prerequisites, known versions, setup commands, environment variable names and annotated file tree. Identify any starter code the tutorial assumes. Explain how to create it or flag the missing prerequisite.

For each step, link to the relevant YouTube second, explain what changes and why, then give the exact working directory, ordered commands, file paths and edits. Show new files in full when recoverable and give precise insertion or replacement locations for later edits. Put provenance beside each block. End with an observable check and any unresolved questions. Explain how each concept contributes to the project.

Finish with run instructions and a functional smoke test. Review the guide in order from an empty folder for missing dependencies, files, imports and unexplained jumps. Mark essential gaps **partial** and summarize them at the top with timestamps. A complete guide has no known blockers. Claim a verified build only after an actual clean-room reproduction.

## Phase 5: API (Next.js route handlers)

- `POST /api/projects` accepts a required url and optional repo. Validate, insert a queued run and return 202 with its generated ID before any slow work.
- A local worker claims a queued row atomically, renews a lease and resumes interrupted work from validated checkpoints. Run screening first, then collection and ordered chapter processing. Keep long jobs outside the HTTP request.
- `GET /api/projects/[id]` returns mode, classification and reason, stage, progress, gaps and errors. States are queued, screening, rejected, inconclusive, running, partial, done and failed. A positive classification and a complete guide are separate decisions.
- `GET /api/projects/[id]/files` returns saved chapters in order, including provenance and gaps. Return an empty list for stopped screenings and 404 for unknown runs. Never expose raw disk paths.

## Order of work after discussion

1. Confirm the open decisions below and check existing setup. Define the Drizzle schema, local storage and job lifecycle.
2. Test screening on project and non-project videos before enabling collection.
3. Preserve repo matching, add video reconstruction, then connect the shared writer and API.
4. Test the same tutorial with and without its repo. Have a reader follow each guide from scratch and compare milestones, final behavior and missing steps. Check that the video-only run never reads the repo.
5. Test rejection even with a supplied repo, inconclusive samples, missing captions, unreadable edits, interrupted jobs and guide access after media cleanup. Add a minimal UI after the backend flow works.

## Limits and decisions to discuss

- Should a single episode that assumes an existing codebase qualify? Proposed default: require a self-contained build or a reproducible starting point.
- How much missing code may be suggested? Start with small, clearly labeled additions. Leave unseen core logic as a blocker. A final repo also cannot establish every intermediate edit. Commit-history matching can come later.
- Which languages, speech recognition provider and sampling budget should we support first? Start with English and measure cost and missed edits on representative tutorials before setting limits.
- How long should local files remain? Proposed starting point: seven days after a terminal state, keeping guides until deleted. Expired evidence may require downloading again.
- Start on one persistent machine with a local worker. Ephemeral hosting cannot share this disk reliably. Before public access, address authentication, media permissions, source licenses, provider data handling and redaction of visible secrets.
