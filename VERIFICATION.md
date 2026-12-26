# BuildTrace verification — 26 December 2026

**Live end-to-end test: NOT RUN**. The production server and worker exercised the failure path for https://youtu.be/TCEfKypUGLc. No guide was generated. The local disposable database has been stopped.

## Baseline and comparison

Before editing, the build, type check, lint and test commands exited 0. Two tests required a disposable database and skipped in the baseline. Each move batch passed the same type check and offline tests. The final offline suite passed 18 with 2 database skips. The separate PostgreSQL 18 run passed 20 with zero skips using simulated remote providers. Next production compilation succeeded with the three existing endpoints and new retry endpoint. Git diff whitespace check exited 0. No existing database was migrated.

The local .git index could not be locked. [Checkpoint on main](https://github.com/0xJoy07/buildtrace/commit/a2c18dc28dedb0fde3b1b8526b8817f6c0f8993e) contains the 40 pre-refactor files only. Local HEAD is still fe48af4. The moved modules were locally untracked. The tracked page retained its original path. Avoid pulling over this working tree. Reconcile with the checkpoint before publishing further changes.

## Commands executed

The existing scripts were invoked via their local binaries to avoid pnpm's automatic store reconciliation. No package install or build approval was needed.

```powershell
Set-Location -LiteralPath 'D:\Projects Folder\Projects Latest\buildtrace'
node node_modules/typescript/bin/tsc --noEmit
node node_modules/eslint/bin/eslint.js
node --import tsx --test --test-concurrency=1 tests/*.test.ts
node node_modules/next/dist/bin/next build
pnpm peers check
pnpm ignored-builds
pnpm approve-builds --help
```

The peer check exited 1. ESLint 10.17.0 is outside the plugin ranges for import 2.32.0, jsx-a11y 6.10.2 and react 7.37.5. Lint itself passed. The ignored-builds output could not determine automatic ignores. The workspace explicitly allows esbuild and denies sharp and unrs-resolver. The esbuild 0.28.2 runtime transformed TypeScript. React rendered Button, Card, Input, Progress and Tabs with renderToStaticMarkup. No interactive browser check was performed.

## Metadata diagnosis

In the managed Windows PowerShell process, Resolve-DnsName returned access denied. Node DNS lookup returned ENOTFOUND. Direct yt-dlp 2026.10.26 and the worker-equivalent child process both exited 1. Node passed an argument array to yt-dlp, without a shell. The worker runs outside Docker. Docker info failed and adapter/firewall status was inaccessible. HTTP_PROXY, HTTPS_PROXY, ALL_PROXY, NO_PROXY and the Git HTTP proxy were unset. Independent host DNS, VPN, firewall and Docker DNS remain unverified.

The two pre-edit commands were:

```powershell
yt-dlp --dump-json --skip-download 'https://youtu.be/TCEfKypUGLc' 1>$null
yt-dlp --ignore-config --no-playlist --no-progress --socket-timeout 15 --retries 1 --extractor-retries 1 --js-runtimes node --dump-json --skip-download -- 'https://www.youtube.com/watch?v=TCEfKypUGLc' 1>$null
```

The final worker uses 0 in both retry flags to let the queue apply backoff. It forwards the proxy variables to command-line tools. The 11001 failure was independent of these settings.

<details><summary>Original direct and worker-equivalent stderr</summary>

```text
WARNING: [youtube] HTTPSConnection(host='www.youtube.com', port=443): Failed to resolve 'www.youtube.com' ([Errno 11001] getaddrinfo failed). Retrying (1/3)...
WARNING: [youtube] HTTPSConnection(host='www.youtube.com', port=443): Failed to resolve 'www.youtube.com' ([Errno 11001] getaddrinfo failed). Retrying (2/3)...
WARNING: [youtube] HTTPSConnection(host='www.youtube.com', port=443): Failed to resolve 'www.youtube.com' ([Errno 11001] getaddrinfo failed). Retrying (3/3)...
WARNING: [youtube] TCEfKypUGLc: Unable to download webpage: HTTPSConnection(host='www.youtube.com', port=443): Failed to resolve 'www.youtube.com' ([Errno 11001] getaddrinfo failed) (caused by TransportError("HTTPSConnection(host='www.youtube.com', port=443): Failed to resolve 'www.youtube.com' ([Errno 11001] getaddrinfo failed)")). Giving up after 3 retries
WARNING: [youtube] HTTPSConnection(host='www.youtube.com', port=443): Failed to resolve 'www.youtube.com' ([Errno 11001] getaddrinfo failed). Retrying (1/3)...
WARNING: [youtube] HTTPSConnection(host='www.youtube.com', port=443): Failed to resolve 'www.youtube.com' ([Errno 11001] getaddrinfo failed). Retrying (2/3)...
WARNING: [youtube] HTTPSConnection(host='www.youtube.com', port=443): Failed to resolve 'www.youtube.com' ([Errno 11001] getaddrinfo failed). Retrying (3/3)...
ERROR: [youtube] TCEfKypUGLc: Unable to download API page: HTTPSConnection(host='www.youtube.com', port=443): Failed to resolve 'www.youtube.com' ([Errno 11001] getaddrinfo failed) (caused by TransportError("HTTPSConnection(host='www.youtube.com', port=443): Failed to resolve 'www.youtube.com' ([Errno 11001] getaddrinfo failed)"))
direct exit 1
1 WARNING: [youtube] HTTPSConnection(host='www.youtube.com', port=443): Failed to resolve 'www.youtube.com' ([Errno 11001] getaddrinfo failed). Retrying (1/1)...
WARNING: [youtube] TCEfKypUGLc: Unable to download webpage: HTTPSConnection(host='www.youtube.com', port=443): Failed to resolve 'www.youtube.com' ([Errno 11001] getaddrinfo failed) (caused by TransportError("HTTPSConnection(host='www.youtube.com', port=443): Failed to resolve 'www.youtube.com' ([Errno 11001] getaddrinfo failed)")). Giving up after 1 retries
WARNING: [youtube] HTTPSConnection(host='www.youtube.com', port=443): Failed to resolve 'www.youtube.com' ([Errno 11001] getaddrinfo failed). Retrying (1/1)...
ERROR: [youtube] TCEfKypUGLc: Unable to download API page: HTTPSConnection(host='www.youtube.com', port=443): Failed to resolve 'www.youtube.com' ([Errno 11001] getaddrinfo failed) (caused by TransportError("HTTPSConnection(host='www.youtube.com', port=443): Failed to resolve 'www.youtube.com' ([Errno 11001] getaddrinfo failed)"))
```
</details>

## Host verification

Use ordinary PowerShell outside the network-restricted session. The commands below show presence only for configuration and suppress signed video URLs.

```powershell
Set-Location -LiteralPath 'D:\Projects Folder\Projects Latest\buildtrace'
Get-Command yt-dlp,ffmpeg,ffprobe,git | Select-Object Name,Source
yt-dlp --version
ffmpeg -version | Select-Object -First 1
git --version
Resolve-DnsName www.youtube.com
Test-NetConnection www.youtube.com -Port 443 | Select-Object TcpTestSucceeded
Get-ChildItem Env:*proxy* | Select-Object Name
node --env-file-if-exists=.env.local -e "for(const k of ['DATABASE_URL','AI_URL','AI_MODEL','AI_KEY','STT_URL','STT_KEY','STT_MODEL'])console.log(k,Boolean(process.env[k]))"
$info = yt-dlp --ignore-config --no-playlist --js-runtimes node --dump-json --skip-download -- 'https://youtu.be/TCEfKypUGLc' | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Resolve YouTube access before starting the worker.' }
$info | Select-Object id,duration
```

Expect DNS records, TCP success, the requested ID and positive duration in seconds. If host DNS fails, reconnect to an approved network or required VPN and retry. Use the network administrator's approved proxy settings if required. If only the sandbox fails, run both processes in the working host terminals. Changing DNS servers or disabling security controls is unnecessary when host resolution already works.

Follow [OPERATIONS.md](OPERATIONS.md) for configuration and migrations. On an already configured checkout, run the following in separate PowerShell windows only after reviewing cost.

```powershell
Set-Location -LiteralPath 'D:\Projects Folder\Projects Latest\buildtrace'
pnpm dev --hostname 127.0.0.1
```

```powershell
Set-Location -LiteralPath 'D:\Projects Folder\Projects Latest\buildtrace'
pnpm worker
```

Expect the web server on localhost:3000 and the worker to remain idle until it claims work. A ten-hour tutorial has 40 fifteen-minute windows before chapter splits, about 1,200 baseline frames before deduplication, potentially 1,200 OCR calls and 240 five-frame analysis calls plus review, screening, repository matching, speech and adaptive sampling. This is an illustration, not a quote or a measurement of this video's duration. No paid generation was started.

## Actual application failure path

Job `fae1ff71-5bfb-4196-bf85-5a27e1e74322` returned HTTP 202, queued, entered screening and failed with the source host resolution error. The verdict stayed null and the files endpoint returned zero chapters. A manual retry returned HTTP 202 with the same ID and a concurrent duplicate returned 409. A fresh worker claimed the retry and encountered the same environment failure. This does not establish successful mid-job recovery after a real interruption.

No real captions, video, classification, chapter order, guide, timestamp navigation or ten code samples were verified. A disposable database and fixture providers exercised job leases, corruption recovery, both source modes, screening decisions, and chapter persistence. No independent tutorial build was performed.

<details><summary>Recorded baseline output</summary>

```text
typecheck 0
lint 0
﹣ claim, expiry, fencing, corrupt cache, retries and cleanup (1.0517ms) # SKIP
✔ HTTP input validation (23.4242ms)
﹣ API to worker to guide using fixture providers (0.3999ms) # SKIP
✔ overlap, conflict, move and deletion (1.6684ms)
✔ native ffmpeg detects changes inside 30 seconds (405.2596ms)
✔ Git blob is pinned, bounded and never read from working tree (416.1114ms)
✔ a conflicting second creation cannot overwrite a full snapshot (0.3443ms)
✔ canonical single video and optional GitHub (3.9582ms)
✔ only distinct grounded steps can qualify (2.7515ms)
✔ malformed repo cannot turn into a video-only run (0.2305ms)
✔ chapter gaps and overlaps preserve coverage exactly once (0.1884ms)
✔ timed speech fallback sends an audio file and offsets valid segments (318.8689ms)
✔ provider errors stay technical and do not leak response details (3.058ms)
✔ guide includes links, complete edits, names only, and no verification claim (27.5167ms)
✔ cross-chapter audit marks unresolved code partial (6.1174ms)
✔ suggestions alone cannot establish completion (1.1581ms)
✔ secrets and local paths are filtered without mangling ordinary identifiers (0.1598ms)
ℹ tests 17
ℹ suites 0
ℹ pass 15
ℹ fail 0
ℹ cancelled 0
ℹ skipped 2
ℹ todo 0
ℹ duration_ms 7790.3744
test 0
▲ Next.js 16.5.3 (Turbopack)
✓ Running next.config.ts took 63ms
- Cache Components enabled
- Partial Prefetching enabled

  Creating an optimized production build ...
✓ Compiled successfully in 493ms
  Running TypeScript ...
  Finished TypeScript in 4.7s ...
  Collecting page data using 8 workers ...
  Generating static pages using 8 workers (0/5) ...
  Generating static pages using 8 workers (1/5) 
  Generating static pages using 8 workers (2/5) 
  Generating static pages using 8 workers (3/5) 
✓ Generating static pages using 8 workers (5/5) in 190ms
  Finalizing page optimization ...

Route (app)
┌ ○ /
├ ○ /_not-found
├ ƒ /api/projects
├ ƒ /api/projects/[id]
└ ƒ /api/projects/[id]/files


○  (Static)   prerendered as static content
ƒ  (Dynamic)  server-rendered on demand

build 0
```
</details>
