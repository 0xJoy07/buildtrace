# BuildTrace local operation

## Setup

Use one persistent machine, Node.js 24+, pnpm 12.28.0 and a single Neon PostgreSQL database. Install Git, yt-dlp with Node.js runtime support, FFmpeg and FFprobe on PATH. Docker and Redis are optional and unused. Run commands from the project root with dev dependencies installed. The worker uses the TypeScript compiler for static checks.

Create a private, untracked `.env.local`. Replace placeholders with your Neon direct TLS URL and a vision model that accepts OpenAI-compatible Chat Completions requests with image inputs and JSON object responses. Use full endpoint URLs. Keep these values server-side.

```dotenv
DATABASE_URL=postgresql://USER:PASSWORD@HOST/DATABASE?sslmode=require
AI_URL=https://PROVIDER/v1/chat/completions
AI_MODEL=VISION_MODEL
AI_KEY=PROVIDER_KEY

# Optional speech fallback. Set all three together.
# STT_URL=https://PROVIDER/v1/audio/transcriptions
# STT_MODEL=TRANSCRIPTION_MODEL
# STT_KEY=TRANSCRIPTION_KEY

# Optional cleanup after seven days
# RETENTION_DAYS=7
```

1. Run `pnpm install --frozen-lockfile`, then `pnpm db:migrate`. The checked-in Drizzle migrations create projects, chapters and artifact manifests. Run `pnpm db:generate` only after editing the schema, then review the generated SQL before migrating.
2. Start `pnpm worker` in one terminal. Start `pnpm dev --hostname 127.0.0.1` in another. For production mode use `pnpm build` followed by `pnpm start --hostname 127.0.0.1`.
3. Open [BuildTrace](http://127.0.0.1:3000). Submit one HTTPS YouTube watch or youtu.be URL and an optional public GitHub repository URL. Keep the resulting page URL to revisit that run.

## API and live check

This PowerShell example submits a video-only run. It requires network access and can incur provider charges.

```powershell
$base = 'http://127.0.0.1:3000/api/projects'
$body = @{ url = 'https://youtu.be/TCEfKypUGLc' }
$run = Invoke-RestMethod -Method Post -Uri $base -ContentType 'application/json' -Body ($body | ConvertTo-Json)
$statusUrl = "$base/$($run.id)"
do {
    Start-Sleep -Seconds 3
    $state = Invoke-RestMethod -Uri $statusUrl
    $state | Select-Object status, stage, verdict, reason, done, total, attempts, error
} while ($state.status -in 'queued','screening','running')
$chapters = Invoke-RestMethod -Uri "$statusUrl/files"
$chapters | Select-Object -ExpandProperty markdown
```

Stop polling with Ctrl+C if needed. This leaves the job in PostgreSQL. To compare with repo mode, add `$body.repo = 'https://github.com/OWNER/REPO'` using the actual matching repository before submitting again.

- `POST /api/projects` accepts JSON with `url` and optional `repo`. A 202 response contains a fresh UUID and queued status. A queued run needs a worker on the same database.
- `GET /api/projects/{id}` returns mode, pinned commit when available, classification evidence, progress, gaps and errors. Rejected and inconclusive screenings stop before full collection. A repository failure never switches modes.
- `GET /api/projects/{id}/files` returns ordered chapters with Markdown, sources and gaps. Stopped screenings return an empty array. Invalid input returns 400, unsupported content type 415, unknown IDs 404 and database failures 503.

## Recovery and data handling

Workers use PostgreSQL row locks with `SKIP LOCKED`, 90-second leases and 25-second renewals. Ctrl+C requests a graceful stop. After a crash, another worker can reclaim the same ID when its lease expires. Uncheckpointed external calls may repeat. Only recognized temporary failures retry after 15 and 30 seconds. Missing binaries, invalid metadata, missing credentials, unknown failures and Windows DNS error 11001 stop immediately. Fix the cause, then click **Retry this run**. POST /api/projects/{id}/retry returns 202 with the same UUID for a failed run, 409 if already active or finished and 404 for unknown IDs. It retains the pinned commit and validated artifact cache.

Neon holds run status, chapter text including code, citations, blockers and artifact metadata. Keep `data/<projectId>/` private. It holds media, the optional bare repository, OCR, transcripts, snapshots and intermediate responses. Versioned cache entries use relative keys and checksums. Bump the pipeline version in `src/lib/storage.ts` when changing extraction contracts. R2 is deferred.

Only process material you have permission to use. The AI provider receives evidence including screen images, captions and selected source. The speech provider receives audio when enabled. Redaction is best-effort and images may contain visible secrets. Avoid sensitive sources and review provider retention policies. Keep the app on loopback until authentication, quotas and isolation are in place. Review all extracted commands manually. The worker never runs tutorial commands or repository code.

## Provisional choices and verification limits

- **Language and speech.** English captions are preferred. Without usable captions, the optional speech endpoint must accept multipart MP3 and return `verbose_json` with timed segments. With no configured speech provider or no audio the worker can use visual evidence alone. Provider choice and additional languages remain open.
- **Reconstruction.** New guides omit model-suggested code. Video-only edits need timed OCR support. Commands must occur in OCR or timed narration. Explanations use source excerpts. Missing evidence can make the guide partial. OCR itself may misread source material. Missing core logic should block completion. Repo mode uses the pinned default-branch snapshot, which can differ from earlier edits. Files over 150,000 bytes and sensitive paths are excluded from matching.
- **Series and sampling.** Submit one episode at a time. Playlists are unsupported. Missing starter code may leave a partial guide. Eligibility of dependent episodes remains open. Analysis uses windows up to 15 minutes, a 30-second baseline and adaptive frames. Fast edits can escape OCR. Long videos can exceed provider context or cost limits. No fixed spending cap is enforced.
- **Retention.** Cleanup is off by default. Set `RETENTION_DAYS` to a positive integer to opt in. Seven days is a proposal. The worker checks roughly hourly between jobs, removes expired terminal-run directories before manifests and retries failed cleanup later. Guides remain in Neon. Back up that database separately.

Run `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm build`. Database tests skip unless configured. In a separate test shell set both `TEST_DATABASE_URL` and `DATABASE_URL` to the same **empty disposable PostgreSQL database** ending in `_test`. Run `pnpm db:migrate` then `pnpm test` with no competing workers. Tests claim rows and exercise deletion.

Fixtures test control flow with simulated providers. They cannot establish live YouTube access, Neon connectivity, classifier accuracy or code fidelity. A `partial` guide lists blockers. A `done` guide has no detected blockers. Only a reader reproducing the project from an empty folder and checking the final behavior can verify a build.
