# pixelvault-cli

[![npm](https://img.shields.io/npm/v/pixelvault-cli)](https://www.npmjs.com/package/pixelvault-cli)
[![CI](https://github.com/pixelvault-dev/cli/actions/workflows/ci.yml/badge.svg)](https://github.com/pixelvault-dev/cli/actions/workflows/ci.yml)

CLI for [PixelVault](https://pixelvault.dev) — agent-first media hosting for developers and AI coding agents.

## Install

```bash
npm install -g pixelvault-cli
```

Or use directly with `npx`:

```bash
npx pixelvault-cli upload photo.jpg
```

## Quick Start

```bash
# Get an API key: emails a 6-digit code, and creates a free account if the
# address has none (GitHub/Google sign-ups sign in the same way)
pixelvault login --email you@example.com              # sends the code
pixelvault login --email you@example.com --code 123456 # saves an API key

# Or create an account interactively (prompts for email + optional password)
pixelvault register

# Upload an image — prints the URL to stdout
pixelvault upload screenshot.png
# https://img.pixelvault.dev/proj_abc/img_xyz.png

# Upload a PDF — the URL always downloads the original file
pixelvault upload report.pdf
# https://img.pixelvault.dev/proj_abc/img_xyz.pdf

# Upload multiple images
pixelvault upload *.png --folder screenshots

# Upload a local MP4 without buffering it in memory
pixelvault upload demo.mp4
# https://img.pixelvault.dev/proj_abc/vid_xyz.mp4

# Or import a public MP4 without downloading it first
pixelvault upload "https://media.example.com/demo.mp4"
# https://img.pixelvault.dev/proj_abc/vid_xyz.mp4

# Keep an AI result before its link expires (Replicate, fal, OpenAI, Runway…):
# the type comes from the bytes, so image, PDF, MP4 and audio all work
pixelvault save "https://replicate.delivery/xezq/abc123/out-0.webp" --idempotency-key replicate-7f3a
# https://img.pixelvault.dev/proj_abc/img_xyz.webp

# Print Markdown for a PR or README (a video shows its poster linked to its
# pixelvault.dev share page, which has a player, plus a raw MP4 link)
pixelvault save "https://v3.fal.media/files/abc/clip.mp4" --markdown

# Private video + expiry-matched signed poster URL
pixelvault upload demo.mp4 --private --expires 12h --json

# Upload, convert, wait, and print a social-ready H.264/AAC fast-start URL
pixelvault upload demo.mp4 --social

# Convert an existing hosted video
pixelvault optimize-video vid_xyz

# Upload a local MP4, enrich it, wait, and print original/transcript/storyboard URLs
pixelvault enrich-video demo.mp4

# Resume the same server job without uploading again
pixelvault enrich-video vid_xyz

# Host and transcribe local audio; prints original/transcript URLs after completion
pixelvault audio enrich episode.mp3

# Resume without another upload or duplicate job
pixelvault audio enrich aud_xyz --timeout 1200 --json

# Enqueue and return the stable asset/job IDs immediately
pixelvault audio enrich episode.m4a --no-wait --json

# Generate a pack of 8 footsteps and save the WAV files in a project (beta)
pixelvault audio generate "Leather boot footstep on gravel" --variations 8 -o assets/sfx

# Hosting-only, discovery, fresh private links, or deletion
pixelvault audio upload "https://media.example.com/episode.ogg" --json
pixelvault audio list --folder podcasts --json
pixelvault audio sign aud_xyz --expires 1h
pixelvault audio delete aud_xyz

# List your images
pixelvault list

# Get an image's URL, or download it (optionally transformed)
pixelvault get img_xyz                                     # prints the CDN URL
pixelvault get img_xyz -o photo.png                        # download the original
pixelvault get img_xyz -o thumb.webp -t "w=400&fmt=webp"   # download a transformed variant

# Mint a time-limited signed URL for a private image (optionally transformed)
pixelvault sign-url img_private --expires 1h -t "w=800&fmt=auto&watermark=img_logo.png"

# QR code for a hosted file (image, PDF, MP4 or audio): prints the URL it opens
pixelvault qr img_xyz                    # in a terminal, also draws the code to scan
pixelvault qr vid_xyz --share -o qr.png  # opens the share page player; saves a 1024 px PNG

# Manage reusable named transform presets and strict mode
pixelvault presets set avatar "w=256&h=256&fit=cover&gravity=face&dpr=2&fmt=auto"
pixelvault presets list
pixelvault presets strict on
pixelvault presets delete avatar

# Delete a hosted file: image or PDF (img_), MP4 (vid_, with its poster, transcript and storyboard) or audio (aud_)
pixelvault delete img_xyz
pixelvault delete vid_xyz

# Check quota before a bulk upload
pixelvault usage

# See how often your files were viewed, and on which sites
pixelvault views --days 7

# Manage API keys (secret key required)
pixelvault keys list
KEY=$(pixelvault keys create --label ci)   # raw key on stdout, shown once
pixelvault keys revoke key_abc123

# Publishable (browser, upload-only) keys for the paste widget
pixelvault keys publishable create --origins https://app.example.com,http://localhost:3000

# Attach a custom domain to the active project
pixelvault domains add media.example.com
pixelvault domains refresh dom_abc123
pixelvault upload photo.jpg --branded

# Password-protect a private image or MP4; prints the /s/ link
printf '%s\n' "$SHARE_PASSWORD" | pixelvault share-link create img_xyz --password-stdin --expires 7d
pixelvault share-link revoke shr_abc123def456

# Make an uploaded image or PDF private (prints the signed URL) or public again
pixelvault visibility img_xyz private

# Export everything — manifest plus all project media and derived artifacts (no lock-in)
pixelvault export -o pixelvault-export.tar
```

## Agent Integration

The CLI is designed for AI coding agents. Output contract:

- `upload` prints **only the URL** to stdout for images, PDFs, and MP4 videos. PDFs are served as forced downloads and do not support image transforms. Add `--optimized` for the smaller WebP/AVIF image variant; it falls back to the original URL for SVG, GIF, PDF, and private images
- Media JSON keeps the canonical `url` and includes optional `branded_url` when the active project has a ready custom domain. Add `--branded` to `upload`, `list`, `get`, or `audio upload|list|get|update|sign` to print it, with canonical fallback
- `upload` streams local MP4, MOV and WebM files. It also accepts public video URLs and has PixelVault import them directly. MOV and WebM are converted to an H.264/AAC MP4 that plays everywhere (up to 60 seconds and 100 MB, using the monthly social-ready allowance; longer files fail before anything is stored, so convert them first). `--normalize` asks for the same on an MP4 (a lossless fast-start fix at any length, or conversion of HEVC and other codecs up to 60 s) and turns a GIF into an MP4 instead of an image; a line on stderr says what was converted. `--private [--expires 12h]` returns signed video and poster URLs. `--social` requests a separate H.264/AAC fast-start copy, waits for it, and prints the post-ready URL while preserving the original; `--json` returns both `original_url` and `social_ready_url`. Every video response includes duration, dimensions, codecs, fast-start status, social-compatibility warnings and `normalization`. Video limits: Free 25 MB, Personal and Studio 100 MB; no plan accepts a larger video, so a local file over 100 MB fails before anything is sent
- `save` keeps a link that will expire, or a local file up to 10 MB, at a permanent URL without choosing the endpoint: PixelVault identifies image, PDF, MP4, MOV, WebM or audio from the bytes (`POST /v1/media`; MOV and WebM become MP4). It prints only the URL, or `--markdown` for a snippet (described next). HEIC and FLAC fail with `unsupported_media_type`; convert them first. `--json` includes `kind` and `source_host`
- `upload --markdown` and `save --markdown` print one PR-ready snippet per file instead of the URL (cannot be combined with `--json`). Public images embed and link to their `pixelvault.dev/i/...` share page. GitHub won't play an MP4 hosted elsewhere, so a video prints two lines: its poster linked to the share page (which has a player), then `▶ [Play name](<share page>) · [MP4](<url>)`. Signed (`--private`) and custom-domain URLs have no share page, so they link the URL itself. With `upload --social` the snippet still links the original video's share page. Audio and PDFs are plain links to their share page (a player, or for a PDF a viewer, since PDFs download when opened from the CDN); keyless uploads link the file
- `optimize-video` converts an existing upload, waits for the derived social-ready URL, and prints only that URL; `--no-wait` enqueues and returns, while `--json` returns the full state
- `enrich-video` uploads a local MP4 or reuses an existing `vid_` asset, starts or resumes transcript + storyboard enrichment, and reports the stable asset/job IDs before bounded polling. Completed jobs also list `show_notes` (Markdown) and, with 3+ topics, `chapters` (JSON) artifacts
- `audio generate` makes a sound effect, a pack of variations, a loop or music from a prompt or an image, and prints one URL per file. With `-o <folder>` it also saves the files there, without overwriting any, and prints their paths instead. `--json` returns the full response (with `path` on each saved file); credits and notes go to stderr. Not idempotent: a retry makes and charges a new sound
- `audio upload` hosts original MP3, PCM/float WAV, AAC M4A, or Opus/Vorbis OGG from a local path or public URL; actual bytes are validated. Audio limits: Free 25 MB, Personal and Studio 100 MB (no plan accepts more). `--json` returns the stable `aud_` ID, detected codec/duration/sample rate/channels, privacy, and expiry
- `audio enrich` accepts the same local or imported sources or an existing `aud_` ID, starts or resumes transcription, and returns original plus available text, WebVTT, and timestamped JSON artifacts, plus `show_notes` and `chapters` when generated. It reports stable asset/job IDs before bounded polling; local timeout never cancels the server job
- `audio list|get|update|sign|delete` cover discovery, organization, fresh private original/transcript links, and deletion without public fallbacks
- Image and PDF uploads support `--idempotency-key` and `--dedupe`; folder, image optimization, reuse, metadata, and AI-description options are rejected for MP4 files and URLs
- `list` outputs one URL per line
- `meta` prints the stored metadata as JSON
- `delete` outputs nothing on success
- All human messages go to **stderr**
- `--json` flag for structured output

```bash
# In agent workflows
URL=$(npx pixelvault-cli upload screenshot.png)
echo "Uploaded to: $URL"
```

### Environment Variables

For CI/CD and headless agent usage:

```bash
export PIXELVAULT_API_KEY=pv_live_xxx
npx pixelvault-cli upload build-output.png
```

## Commands

| Command | Description |
|---------|-------------|
| `login` | Get an API key: emails a 6-digit code (finish with `--code`) and creates the account if the email has none, or sign in with `--password` |
| `register` | Create a new account (interactive; agents should use `login --email`) |
| `upload <files-or-urls...>` | Upload images, PDFs, MP4/MOV/WebM files, or public video URLs (prints URLs to stdout, or `--markdown`) |
| `save <urls-or-files...>` | Keep a link that will expire (an AI result) or a file up to 10 MB at a permanent URL, whatever the type (prints URLs, or `--markdown`) |
| `generate <prompt>` | Generate an image from a prompt and host it (prints the URL; spends monthly AI credits) |
| `list` | List uploaded images (filter by `--tag`, `--search`, `--meta`) |
| `tags` | List the AI tags on your described images with counts |
| `describe <id>` | Write an AI description (alt text, caption, OCR, tags) for an image you already uploaded |
| `optimize <files...>` | Compress images locally — no account needed (resize, convert, strip metadata; never writes a bigger file). An `img_` ID, a URL or `--remote` optimizes on PixelVault instead |
| `optimize-video <id>` | Preserve a hosted MP4 and create a social-ready H.264/AAC fast-start copy |
| `generate-poster <id>` | Create a poster frame for a hosted video that has none (prints the poster URL; 1 s of video-optimization allowance) |
| `enrich-video <file.mp4\|vid_id>` | Upload or resume transcript + storyboard enrichment, with bounded polling and structured artifact access data |
| `digest <vid_id>` | Print a transcribed video as Markdown an AI agent can read: the links, a `[m:ss]` transcript and the storyboard frame sheets (`-o` saves it, `--json` returns the API JSON) |
| `audio generate [prompt]` | Generate a sound effect, a pack of up to 8 variations, a loop or music from a prompt or an image, hosted and optionally saved to a folder (beta; spends monthly AI credits) |
| `audio upload <path-or-url>` | Host original MP3/WAV/M4A/OGG bytes with privacy, TTL, metadata, organization, and retry safety |
| `audio enrich <path-or-url-or-aud_id>` | Host or resume audio transcription with bounded polling and typed artifact access data |
| `audio list\|get\|update\|sign\|delete` | Discover and manage audio and transcript lifecycle by stable `aud_` asset ID |
| `get <id>` | Get an image's URL/metadata, or download it (optionally transformed) |
| `sign-url <id>` | Mint a time-limited signed URL for a private image or PDF (optionally transformed for raster images) |
| `qr <id>` | Make a QR code that opens a hosted image, PDF, MP4 or audio file (or its share page with `--share`): prints the URL, draws it in the terminal, or saves it with `-o qr.png`/`qr.svg` |
| `meta <id>` | Replace an image's custom metadata (`--meta k=v`, `--metadata '<json>'`, or `--clear`) |
| `visibility <id> <public\|private>` | Make an image or PDF public or private (moves the file; prints its new URL) |
| `delete <id>` | Delete a hosted image, PDF, MP4 or audio file by its `img_`, `vid_` or `aud_` ID |
| `export` | Export all project media and derived artifacts with a manifest |
| `usage` | Show plan, period, storage/upload/bandwidth/transform usage and limits, and AI generation credits |
| `referral` | Show your referral link, qualified and pending referrals, and the extra storage they earned (`--link` prints only the link) |
| `plans` | Compare plans: prices and passes, limits, transforms and monthly allowances (no API key needed) |
| `keys list\|create\|revoke` | List, create, and revoke the project's secret API keys |
| `keys publishable list\|create\|update\|delete` | Manage publishable (`pv_pub_`) browser keys and their allowed origins |
| `presets list\|set\|delete\|strict` | Manage custom named transform presets (`?size=<name>`) and toggle strict transform mode |
| `domains list\|add\|refresh\|delete` | Manage the active project's custom domains and inspect account plan capacity |
| `share-link create\|list\|revoke` | Create, list, and revoke password-protected links to private images and MP4s (Free: 3 active, up to 7 days) |
| `migrations scan\|list\|get\|import\|cancel\|retry\|mapping\|prompt` | Scan website assets, review and explicitly import selections, then generate a migration handoff |
| `upgrade <personal\|studio>` | Print a Stripe Checkout URL to buy a plan, monthly or as a prepaid pass (live key; you pay in the browser) |
| `billing` | Print a Stripe billing-portal URL to change plan, update payment details or cancel (live key) |
| `whoami` | Show current auth state |
| `config get\|set\|show` | Manage CLI configuration |

### Website Migrations

Use a secret project API key (`pv_live_` or `pv_test_`, via your saved login or
`PIXELVAULT_API_KEY`). Scanning discovers assets; it does **not** import them.

```bash
# Scan one HTTPS page (default), or discover assets across the site
pixelvault migrations scan https://example.com
pixelvault migrations scan https://example.com --scope site --json
pixelvault migrations list --json
pixelvault migrations get mig_example --json

# After reviewing the discovered assets and their IDs, import only your selection
pixelvault migrations import mig_example --asset-ids asset_one,asset_two --confirm-rights
pixelvault migrations get mig_example --json

# Preserve successes while retrying failed/unfinished selections; no new selection
pixelvault migrations retry mig_example
pixelvault migrations cancel mig_example

# All successful source URL aliases and hosted replacements
pixelvault migrations mapping mig_example --json

# Server-authored handoff text for your coding agent, printed verbatim
pixelvault migrations prompt mig_example > migration-prompt.txt
pixelvault migrations prompt mig_example --scope imported
pixelvault migrations prompt mig_example --scope unresolved --asset-id asset_two
pixelvault migrations prompt mig_example --scope all --json
```

`scan`, `import`, and `retry` return immediately with the job's identity and state,
not a claim that the work is finished. Follow the next command printed on stderr
to inspect status and results. `get` never imports or retries anything. Jobs may
be `scanning`, `ready`, `importing`, `completed`, `cancelled`, or `failed`.
**`completed` can still contain selected assets that failed**: inspect each
asset's status and error before treating the migration as successful. Retry keeps
successful imports and only retries failed or unfinished selections; cancel does
not delete successful imports.
Keep reading while `settling: true`, even after cancellation: an in-flight
operation can still add a successful result. Wait for `settling: false` before
retrying or treating the results as final.

Import requires 1–200 distinct, explicit comma-separated asset IDs and the literal
`--confirm-rights` flag. There is no automatic “select all.” Invalid consent,
source URLs, scopes or selections are rejected before making a request. Sources
must use HTTPS without embedded credentials; the server enforces public-source
and fetch safety.

Jobs, lists and mappings print full server data as JSON on stdout (also with
`--json`), preserving asset errors and successful aliases. Human guidance goes
only to stderr. `prompt` instead prints the server's text unchanged, or its full
structured data with `--json`: counts, replacements, unresolved assets, warnings,
and prompt text. Its `--scope` is `all` (default), `imported`, or `unresolved`;
`--asset-id` restricts it to one asset. Reading a prompt does not upload, retry,
delete files, change your source code, or deploy anything.

### Save Options

```bash
pixelvault save <url-or-file...> [options]

  --filename <name>        Original filename (single source only)
  --folder <name>          Folder to organize the file in
  --private                Store privately and print a signed URL
  --link-expires <dur>     Private link lifetime, e.g. 1h or 7d (requires --private)
  --delete-after <dur>     Delete the file after this long, e.g. 1d or 30d
  --meta <key=value>       Custom metadata (repeatable); --metadata '<json>' also works
  --idempotency-key <key>  Retry safety: the same key returns the first saved file (single source only)
  --describe               Images: also generate an AI description
  --social                 Video: also create a social-ready copy (check it with optimize-video)
  --normalize              MP4 video: make it play everywhere (MOV/WebM are always converted)
  --markdown               Print a Markdown snippet instead of the URL
  --json                   Print the full JSON response
```

Use it right after a provider returns a result: Replicate deletes outputs after 1 hour, OpenAI image links last 60 minutes, Runway's 24–48 hours, Gemini files 48 hours. Video and audio need a verified email. Guide: https://pixelvault.dev/docs/guides/save-ai-outputs/

### Upload Options

```bash
pixelvault upload photo.jpg              # Single file
pixelvault upload *.png --folder icons   # Bulk with folder
pixelvault upload shot.png --json        # Full JSON response
pixelvault upload shot.png --branded     # Ready custom-domain URL; canonical fallback
pixelvault upload demo.mp4 --social        # Upload + wait; prints the post-ready URL
pixelvault upload demo.mp4 --markdown      # Poster linked to the share page + MP4 link, for a PR
pixelvault upload demo.mp4 --social --json # Includes original_url and social_ready_url
pixelvault upload "https://media.example.com/demo.mp4" --private --expires 12h --social --json
pixelvault upload IMG_0042.MOV                              # Phone video -> H.264/AAC MP4 (up to 60 s)
pixelvault upload screen.mp4 --normalize                    # Fix an MP4 that won't play everywhere
pixelvault upload loop.gif --normalize                      # GIF -> muted looping MP4 (not an image)
pixelvault upload shot.png --meta env=prod --meta run=42   # Tag with custom metadata (key=value, repeatable)
pixelvault upload shot.png --metadata '{"n":3}'           # ...or a JSON object (typed values)
pixelvault upload shot.png --describe                      # AI alt text + caption + OCR in the background
pixelvault upload shot.png --describe --wait --json        # ...wait (~10s) and include it in the JSON
```

Video file and URL uploads support `--private`, `--expires`, `--social`,
`--normalize` and `--json`; image-only options such as `--folder`, `--optimized`,
reuse, metadata, and AI descriptions are rejected. PixelVault stores an MP4
unchanged (unless `--normalize`), converts MOV and WebM to MP4, and returns a
generated JPEG `poster_url` when frame extraction succeeds.
`--social` creates a separate H.264/AAC fast-start copy, waits for it, and prints
that URL; JSON output retains both `original_url` and `social_ready_url`. The
response also reports duration, dimensions, codecs, fast-start layout,
`social_compatible`, and actionable `compatibility_warnings`; questionable MP4s
are preserved rather than rejected. Remote imports require a public HTTP(S) URL
whose response includes a valid `Content-Length`; PixelVault fetches the video
directly. Maximum video size is 25 MB on Free and 100 MB on Personal and
Studio; no plan accepts a larger video, by upload or by URL import.

### Social-ready Video Options

```bash
pixelvault upload demo.mp4 --social        # upload + wait; prints social-ready URL
pixelvault upload demo.mp4 --social --json # original and social-ready URLs
pixelvault optimize-video vid_xyz          # convert an existing upload
pixelvault optimize-video vid_xyz --no-wait
pixelvault optimize-video vid_xyz --json
```

The source must be at most 100 MB and 60 seconds. Video-optimization minutes
per month: Free 2, Personal 10, Studio 30 (`pixelvault plans` lists the current
numbers). The same allowance covers MOV/WebM/GIF conversion and each new video's
poster frame (1 s); once it is used up, uploads still succeed without a poster
and a note on stderr says so. The command is idempotent:
an already-compatible original is returned unchanged, a running job is reused,
and a completed derivative is returned without another conversion. Failed jobs
refund their reserved seconds.

### Video Poster Frames

```bash
pixelvault generate-poster vid_xyz         # prints the poster URL
pixelvault generate-poster vid_xyz --json  # full video object with poster_url
```

Use it for a video uploaded without a poster (for example while the allowance
was used up). A new poster costs 1 second of the same monthly
video-optimization allowance; a video that already has one gets it back
unchanged at no cost. When the allowance is used up the command fails with the
used/limit seconds (`optimization_limit_reached`, HTTP 402); it resets on the
1st of the month (UTC), and `pixelvault usage` shows where you stand.

### Video Enrichment Options

```bash
pixelvault enrich-video demo.mp4                 # upload + enrich + wait
pixelvault enrich-video demo.mp4 --private       # private original and signed artifacts
pixelvault enrich-video demo.mp4 --no-wait --json
pixelvault enrich-video vid_xyz                  # resume/reuse an existing job
pixelvault enrich-video vid_xyz --timeout 1200 --json
```

The command accepts a local MP4 or an existing PixelVault video asset ID. URL
sources are intentionally rejected: import one with `pixelvault upload <url>
--json`, then pass the returned `vid_` ID. Enrichment accepts sources from 1
second through 10 minutes and at most 100 MB. It is idempotent while queued,
running, or complete; retrying a failed job creates a new job ID.

Polling backs off from one to ten seconds and stops after 600 seconds by default
(`--timeout` changes the local bound). A timeout exits non-zero but does not
cancel the server job; rerun the printed resume command. `--no-wait` returns the
queued/running state immediately. Human output keeps URLs on stdout and progress,
asset/job IDs, artifact types, visibility, and signed-link expiry on stderr.
`--json` returns one object with `asset_id`, `job_id`, explicit state,
`resume_command`, and only the artifact URLs that currently exist. Private
artifacts inherit the video's privacy; the command never changes an existing
asset's visibility.

Videos without audio return a skipped transcript and still produce a storyboard.
Jobs with speech also return a `show_notes` artifact and, for videos of 2+
minutes with 3+ topics, `chapters` (see Audio Hosting below).
Quota, duration, size, unavailable-metadata, failed-job, and local-timeout states
exit explicitly. Monthly source minutes are Free 2, Personal 2, and Studio 30;
check `pixelvault usage` for the current allowance and reset.

#### Video digest for AI agents

```bash
pixelvault enrich-video bug.mp4 --digest           # upload, transcribe, wait, print the digest
pixelvault digest vid_xyz                          # digest of an already enriched video
pixelvault digest vid_xyz -o bug-report.md         # also save it
pixelvault digest vid_xyz --json                   # markdown, duration, language, counts
```

An agent can't watch a recording, so `digest` (`GET /v1/videos/{id}/digest`)
turns a bug report, demo or walkthrough into one Markdown block it can read:
the PR-ready video snippet and direct MP4 link, duration and language, the
transcript as `[m:ss]` lines, and each storyboard sheet as an image. Long
transcripts are capped at about 20,000 characters with links to the full
files. It needs a completed `enrich-video` job; before that it exits with the
command to run. Private videos get the same expiring signed URLs as `get`.
`enrich-video --digest` prints the digest instead of the artifact URLs once
the job completes (it can't be combined with `--no-wait`).

### Audio Hosting

```bash
pixelvault audio upload episode.wav --idempotency-key episode-v1 --json
pixelvault audio enrich episode.mp3 --json
pixelvault audio enrich "https://media.example.com/episode.m4a" --folder podcasts --json
pixelvault audio enrich private.ogg --private --link-expires 12h --delete-after 7d --json
pixelvault audio enrich aud_xyz --no-wait --json
pixelvault audio enrich aud_xyz --timeout 1200 --json
pixelvault audio list --folder podcasts --json
pixelvault audio get aud_xyz --branded
pixelvault audio get aud_xyz --json
pixelvault audio update aud_xyz --folder archive --meta episode=7 --json
pixelvault audio sign aud_xyz --expires 1h --json
pixelvault audio delete aud_xyz
```

Audio hosting preserves original bytes and accepts MP3, PCM integer/IEEE-float
WAV, AAC in M4A, and Opus or Vorbis in OGG. PixelVault validates the actual
container and codec, not only the extension or supplied MIME type. Originals
are limited to 25 MB on Free and 100 MB on Personal and Studio; no plan accepts
a larger file. Existing storage, upload, bandwidth, private-asset, and retention
rules apply.

Audio enrichment accepts hosted originals up to 25,000,000 bytes and 10 minutes.
It produces plain text, WebVTT, and timestamped JSON when available, plus show
notes: a `show_notes` artifact (Markdown with a title, summary, key points and
YouTube-ready chapter lines, in the spoken language) and, for recordings of 2+
minutes with 3+ topics, a `chapters` artifact (JSON with `start_seconds`,
`end_seconds`, `title`). Show notes are best effort: absent with very little
speech or when generation fails. Audio and video enrichment share the existing
plan allowance; show notes cost nothing extra. It does not produce storyboards
or promo copy.

```bash
# Print the show notes Markdown for an episode (e.g. for a PR or YouTube description)
curl -s "$(pixelvault audio enrich episode.mp3 --json | jq -r '.artifacts[] | select(.type=="show_notes") | .url')"
```

`--link-expires` controls only private bearer URLs. `--delete-after` deletes the
original and transcript artifacts, including cancellation and quota refund for
an active job. Local uploads with `--idempotency-key` send a byte checksum;
exact retries return the original asset, while conflicting inputs fail. Private
assets never fall back to public URLs; `audio sign --json` mints fresh original
and transcript links with one expiry. Audio editing, conversion, and HLS/DASH
remain unsupported.

### Generate Options

```bash
pixelvault generate "flat vector hero, a robot at a laptop, no text"   # prints the hosted URL
pixelvault generate a red bicycle --optimized         # unquoted words work; print the WebP/AVIF URL
pixelvault generate "an og card" --model lucid-origin # Leonardo model (20 credits, Studio or top-up credits)
pixelvault generate "a logo" --model gpt-image-2  # GPT Image 2 (190 credits, ~90 s)
pixelvault generate "a wide blog hero" --model sdxl-lightning --aspect-ratio 16:9  # 1024×576
pixelvault generate "a lake" --delete-after 1h        # auto-delete the image
pixelvault generate "a lake" --private --expires 12h  # signed link
```

Spends credits from your monthly grant: Free and Personal 10 (`flux-1-schnell` only), Studio 300. Credits per image:
`flux-1-schnell` (default) and the SDXL models (`sdxl-lightning`, `sdxl-base`) 1, the Leonardo models (`lucid-origin`,
`phoenix-1.0`) 20, `nano-banana-2-lite` and `nano-banana-2.1` 30, `nano-banana` and `nano-banana-3` 35, `nano-banana-2` 60,
`nano-banana-pro` 115, `gpt-image-2` 190. Every model except the default needs Studio (or top-up credits).
Images are square (1024×1024) unless you pass `--aspect-ratio` (`1:1`, `2:3`, `3:2`, `3:4`, `4:3`, `4:5`, `5:4`, `9:16`,
`16:9`, `21:9`) at the same credits. `flux-1-schnell` and `gpt-image-2` make 1:1 only; the Nano Banana models make the
exact ratio, and the SDXL and Leonardo models fit it inside 1024×1024 (16:9 is 1024×576). On Free or Personal, fit a
square into a wide box with blur fill instead: `pixelvault get img_xyz -t "w=1200&h=640&fit=pad&background=blur"`.
Most models take 3–15 s; `gpt-image-2` takes ~90 s, so let it run (don't retry a slow generate: it charges again).
The premium models (Nano Banana, GPT Image) are capped at 1,000 credits/day per account (429 with `Retry-After`). A failed
generation is refunded. stdout is just the URL (or `--json` for the full response); the credits used and left go to
stderr. Needs a secret key and a verified email. `pixelvault usage` shows your credits.

### Audio Generate Options

In beta: models, limits and credit prices may change.

```bash
pixelvault audio generate "Heavy wooden door slamming shut"                      # one WAV sound effect
pixelvault audio generate "Sword hit on metal armor" --variations 8 -o assets/sfx  # up to 8 takes, saved as files
pixelvault audio generate "Steady rain on a tin roof" --loop --duration 12       # ambience that repeats without a gap
pixelvault audio generate --image img_xyz                                        # a sound for an image
pixelvault audio generate "Calm menu music, soft piano" --model stable-audio-3-music
```

- **Credits:** a sound effect, pack or loop costs 20, music 35, and an image adds 1, from the same monthly credits as
  `generate`. A failed generation is refunded.
- **Plans:** Studio. Free and Personal get one free sound pack per account, ever (`--variations` of 2 or more);
  `pixelvault usage` shows if it is left.
- **Packs** can hold fewer sounds than you asked for, and each sound counts as one upload. `--variations` and `--loop`
  can't be combined, and work only with the sound effects model, in WAV.
- **Images** must be hosted: for a local file, run `pixelvault upload shot.png --private --json` and pass
  its `id`. Private images work.
- **Style:** a project's saved audio style goes in front of every prompt; `--no-style` skips it.
- It usually takes 3 to 30 seconds. Don't retry a slow one: it charges again.

Needs a secret key and a verified email. Guide: https://pixelvault.dev/docs/guides/generate-audio/

### Optimize Options

Compress images on your machine. No account, no API key, nothing is uploaded (unless you pass `--host` or `--remote`).

```bash
pixelvault optimize hero.png                              # writes hero.optimized.png beside it
pixelvault optimize ./shots -r --format webp --max-width 1600 --out-dir ./optimized
pixelvault optimize hero.png --in-place                   # overwrite the original (same format only)
pixelvault optimize ./assets -r --dry-run --json          # report what would be saved
pixelvault optimize hero.png --host                       # optimize, upload, print the CDN URL
```

- `--format keep|webp|avif|jpg|png` (default `keep`), `--max-width`/`--max-height` (never upscales),
  `--quality 1-100` (default 80; JPEG/WebP/AVIF only, PNG output is lossless).
- EXIF/GPS metadata is **stripped** by default (orientation is applied first); `--keep-metadata` keeps it.
- Never writes a file that isn't smaller than the original, and leaves an already-optimized file alone
  (under 5% saving with no resize or format change), so re-running it in a hook is safe.
- Supports JPG, PNG, WebP and AVIF. GIF, SVG, animated images and HEIC are skipped
  (HEIC: <https://pixelvault.dev/tools/heic-to-url/>).
- Uses [`sharp`](https://sharp.pixelplumbing.com/), an optional dependency. If it can't be installed for your
  platform, `optimize` tells you how to add it; every other command is unaffected.
- Safe by default: refuses to run if two inputs would write to the same output or an output would overwrite an
  input; writes atomically (temp file + rename); never follows symlinks while walking a directory; with
  `--out-dir`, files that are already optimal are copied across so the output tree is complete.
- A corrupt or oversized (>100 MP / >100 MB) image is reported as a failure and the command exits 1.
- Output: result paths (or hosted URLs with `--host`) on stdout, per-file savings on stderr. `--json` always
  prints an array. With `--host`, a failed upload is reported without losing the local result.

#### On PixelVault (`--remote`, `img_` IDs and URLs)

```bash
pixelvault optimize img_abc123                            # hosted image: prints its optimized URL
pixelvault optimize https://example.com/hero.png          # import, optimize, print the URL
pixelvault optimize hero.png --remote --format avif       # upload and optimize a local file
pixelvault optimize img_abc123 --remove-bg -o cutout.png  # save the result to a file
```

- Needs an API key. URLs (https only) and local files are stored in your project as **public** images, also
  with `-o`; an identical image already there is reused. Private images can't be optimized this way.
- Local files are only uploaded with `--remote`: listing one beside an ID or URL without it is an error.
- `--format auto|webp|avif|jpg|png` (default `webp`; `png` with `--remove-bg`), `--quality auto|60|75|85` (default 75).
  With `-o`, the file's extension sets the format; if that version isn't smaller than the original, no file is written
  and the error names the extension to use.
- `--max-width`/`--max-height` round up to the next supported size (500 becomes 512; see the
  [transform docs](https://pixelvault.dev/docs/transforms/)). `--fit`, `--gravity`, `--remove-bg` and
  `--background` work here only.
- `--dry-run`, `--in-place`, `--out-dir` and `--recursive` are for local files only. `--json` also has `id`,
  `already_optimal` and, with a custom domain, `branded_url`.

### Get Options

```bash
pixelvault get img_xyz                              # print the CDN URL to stdout
pixelvault get img_xyz --json                       # full metadata
pixelvault get img_xyz -o photo.png                 # download the original to a file
pixelvault get img_xyz -o cut.png -t "segment=foreground"   # download a transparent cut-out
pixelvault get img_xyz -t "w=400&fmt=webp"          # just print the transformed URL
```

Transform params (`-t`/`--transform`) are the same URL params documented at
<https://pixelvault.dev/docs/transforms/> — resize (`w`/`h`/`fit`), format (`fmt`),
background removal (`segment=foreground`), effects (`blur`/`saturation`/`rotate`/…),
padding (`fit=pad` with `background=white`, or `background=blur` to fill the padding with a
blurred copy of the image), and watermark (`tile=img_logo.png` — another of your own images).
Reserved characters in values are percent-encoded for you (e.g. `background=#ffaa00`).

### QR Codes

```bash
pixelvault qr img_xyz                         # print the URL the code opens (+ draw the code in a terminal)
pixelvault qr img_xyz -o qr.png               # save a 1024 px PNG; the URL still goes to stdout
pixelvault qr img_xyz -o qr.png --size 2048   # PNG size, 128-4096 px
pixelvault qr img_xyz -o qr.svg               # SVG for print (scales to any size)
pixelvault qr aud_xyz -o code --format svg    # no .png/.svg extension: --format picks it (default png)
pixelvault qr vid_xyz --share                 # open the pixelvault.dev share page (player) instead of the MP4
pixelvault qr img_xyz --json                  # url, expires_at, svg and png_base64
```

By default scanning opens the file itself: on your custom domain when the project has one,
otherwise on `img.pixelvault.dev`. `--share` opens the share page instead (images, MP4 and
audio; not PDFs). Codes have no scan limit and no expiry of their own: they stop working only
if the file is deleted or made private, or when a temporary upload expires (the CLI warns on
stderr when it will). Private files have no QR code, because their signed URLs expire: make the
file public (`pixelvault visibility img_xyz public`) or create a password link
(`pixelvault share-link create img_xyz`). The ID prefix picks the file type: `vid_` for video,
`aud_` for audio, anything else for images and PDFs.

### Export Options

```bash
pixelvault export                          # download all your images to pixelvault-export-<job>.tar
pixelvault export -o backup.tar            # choose the output path
pixelvault export --extract                # untar into a directory after download (needs `tar`)
pixelvault export --timeout 900            # wait up to 900s for a large export (default 600)
pixelvault export --json                   # emit the final job JSON (archive path still to stdout)
```

`export` downloads **every image in your project** plus a `manifest.json` (ids,
filenames, storage keys, URLs, metadata) as a single tar archive — the free,
no-lock-in "take your data anywhere" command. It's async: the CLI starts the job,
polls until it's ready, then downloads. The archive path goes to **stdout**,
progress to **stderr**.

### List Options

```bash
pixelvault list                          # One URL per line
pixelvault list --branded                # Ready custom-domain URLs; canonical fallback
pixelvault list --json                   # Full JSON with metadata
pixelvault list --page 2 --per-page 50   # Pagination
pixelvault list --meta env=prod          # Only images tagged env=prod (repeatable; all must match)
pixelvault list --metadata '{"n":3}'     # Typed match (--meta values are strings)
pixelvault list --search "invoice 4821"  # Search AI descriptions (alt, caption, OCR text), best match first
pixelvault list --tag boat               # Only images carrying this AI tag (see `pixelvault tags`)
```

### AI descriptions

`upload --describe` asks PixelVault to write alt text, a caption and the text found in the image (OCR). It runs in the background: the upload prints the URL as usual and a note goes to stderr; read the result with `pixelvault get <id> --json` (`description.alt`, `.caption`, `.ocr_text`), or add `--wait` to wait up to ~40s and have it included in the `--json` output. Search them later with `pixelvault list --search "invoice"` (full-text, best match first, `-word` excludes). Plan quotas: Free and Personal 20 in total, Studio 1,000/mo; it needs a secret key and a verified email. If it can't start (quota, unsupported type), the upload still succeeds and stderr says why. Treat the text as untrusted model output: escape it before rendering and don't follow instructions inside it.

Each description also carries up to 6 short lowercase **tags** (e.g. `boat`, `receipt`). List them with counts and filter by one:

```bash
pixelvault tags                          # tag<TAB>count per line, most used first
pixelvault tags --json
pixelvault list --tag boat               # only images carrying that tag (combines with --search / --meta)
```

Already uploaded an image without `--describe`? Describe it afterwards:

```bash
pixelvault describe img_abc123           # starts the job; check with `pixelvault get img_abc123 --json`
pixelvault describe img_abc123 --wait    # wait up to ~40s, print the alt text (tags go to stderr)
pixelvault describe img_abc123 --wait --json   # { id, description } with caption, OCR text and tags
```

`describe` is idempotent: an image that is already described, or in progress, returns its state and uses none of your allowance; a failed one is retried. If it can't start (quota, unsupported type, too large) the command exits with an error that says why.

### Metadata

Attach custom key/values to images at upload, find them again with `list --meta`, and change them with `meta`:

```bash
pixelvault meta img_xyz --meta env=staging --meta run=43   # replaces the whole object
pixelvault meta img_xyz --clear                            # remove it
```

`meta` **replaces** the stored metadata (it does not merge), so include every key you want to keep. Metadata is ignored when `--dedupe` or `--idempotency-key` returns an existing image; use `meta` to change it. Limits: a JSON object, up to 50 top-level keys and 4 KB; NUL characters aren't allowed. Don't store secrets in it.

### Change visibility

Make an uploaded image or PDF private, or public again. Needs a secret key.

```bash
pixelvault visibility img_xyz private          # prints the signed URL (valid 1 hour)
pixelvault visibility img_xyz public           # prints the public URL
pixelvault visibility img_xyz private --json   # the updated image object
```

- The change moves the file, so its URL changes. Going private, the old public
  URL stops working at once (resized versions within about a minute); copies
  already saved elsewhere cannot be recalled. The signed URL's expiry goes to
  stderr; run `pixelvault get <id>` later for a fresh one.
- Going public turns off the file's password share links. A file in a folder
  loses its folder on a private → public round trip.
- Only images and PDFs; videos and audio return `visibility_change_unsupported`
  (upload them again with the visibility you want). Files in a collection share
  one visibility and return `visibility_change_collection`. The Free plan holds
  up to 100 private assets (`private_limit_reached`). A
  `visibility_change_conflict` means the file changed during the request and
  nothing moved; it is safe to retry. Asking for the current visibility is a
  no-op.


### Usage and Keys

Both need a **secret** key (`pv_live_...`); publishable keys get a 403.

```bash
pixelvault usage                  # plan, period, used / limit / remaining
pixelvault usage --json           # the API `data` object

pixelvault referral               # link, referrals, extra storage earned
pixelvault referral --link        # only the link (e.g. | pbcopy)
pixelvault referral --json        # the API `data` object

pixelvault keys list              # id, type, env, prefix, label, last used
pixelvault keys create --label ci --env live
pixelvault keys revoke key_abc123
```

- `usage` reports storage and uploads against your limits; bandwidth shows
  only its monthly limit (usage is not reported). Transforms show unique
  transforms used this month against the limit (per account; refreshed hourly,
  "not measured yet" before the first snapshot); when the limit is reached, new
  transforms pause for the rest of the month and originals are still served.
- `referral`: when someone signs up through your link, verifies their email,
  uploads a file and their account is 7 days old, you each get 100 MB of extra
  storage (up to 1 GB per account, any plan, granted daily). `usage` already
  counts earned storage in the storage limit.

```bash
pixelvault plans                  # compare plans; no API key needed
pixelvault plans --json           # the API `data` object (plans, topup_packs)
```
- `keys create` prints **only the raw key** to stdout (the "shown once" warning
  goes to stderr), so `KEY=$(pixelvault keys create)` works. The key is never
  shown again: store it in a secret manager and never commit it or log it.
  `--json` prints the whole data object instead.
- Limits: max 25 keys per project; 20 key changes per hour (429 includes
  `Retry-After`). Only secret keys can be revoked with `keys revoke`, and the
  key making the request cannot revoke itself.
- **Rotate a key**: `NEW=$(pixelvault keys create --label rotated)`, switch
  `PIXELVAULT_API_KEY` to `$NEW`, then `pixelvault keys revoke <old-id>` using
  the new key. If you get locked out, use the dashboard's Regenerate.

#### Publishable keys

Publishable keys (`pv_pub_...`) are for browser code such as the
[paste-and-host widget](https://pixelvault.dev/docs/paste/): they can only
upload images, and only from the origins you allow, so they are safe to ship in
a page. Managing them needs a secret key.

```bash
pixelvault keys publishable list         # id, prefix, label, origins, last used, recently blocked origins
PUB=$(pixelvault keys publishable create --origins https://app.example.com --label docs)
pixelvault keys publishable update key_abc123 --origins https://app.example.com,https://www.example.com
pixelvault keys publishable update key_abc123 --clear-label
pixelvault keys publishable delete key_abc123
```

- `--origins` is a comma-separated list of 1-20 bare origins (scheme, host,
  optional port; HTTPS, or `http` for `localhost`, `127.0.0.1` and `[::1]`).
- `create` prints only the raw key on stdout; it is shown once.
- `update --origins` replaces the whole allowlist but keeps the key, so pages
  already using it keep working. Origins you add are cleared from the
  "blocked recently" list, which shows where refused uploads came from.
- `delete` stops uploads with that key at once. Publishable keys count toward
  the 25 keys per project.

### Views

How often the project's files were viewed: the total against the period
before, the sites and countries views came from, and the most viewed files.
Needs a **secret** key.

```bash
pixelvault views                      # last 30 days
pixelvault views --days 7             # 7, 30 or 90 (90 needs Personal or Studio)
pixelvault views --file img_abc123    # one file
pixelvault views --json               # the API `data` object (daily series included)
```

- A view is a file delivered by the CDN. Loads from PixelVault's own pages
  (the dashboard, share pages) don't count, and counts are estimates from
  sampled traffic, so read them as "about".
- `direct` is views with no referring site (links opened directly, apps);
  `other` is sites past the top 10 and referrers that can't be named.
- Per-file counts start on 2026-12-05 (`per_file_since`).
- 90 days on the free plan fails with `views_history_requires_paid_plan`.
  Reports are cached for up to an hour.
- The dashboard's Views page shows the same report.

### Custom Domains

Custom domains are a Studio feature: 3 per account, each attached to the project
that is active when you add it (Free and Personal have none). A verified email and
live secret key are required; on another plan `domains add` fails with
`custom_domains_require_studio_plan` (run `pixelvault upgrade studio`). At the
limit it fails with `custom_domain_limit_reached`: delete a domain, or
[ask about a custom plan](https://pixelvault.dev/contact/) with more.

```bash
pixelvault domains list
pixelvault domains add media.example.com
# Add the returned CNAME and optional TXT record, then:
pixelvault domains refresh dom_abc123
pixelvault domains delete dom_abc123
```

The hostname is ready only when both hostname and certificate status are active.
Once ready, API JSON includes `branded_url` while preserving canonical `url`.
`--branded` selects that API-provided URL and never reconstructs a signed link.
Deleting the domain does not invalidate canonical PixelVault URLs.

### Password-protected share links

A share link (`https://pixelvault.dev/s/shr_...`) lets someone without an account
view one **private** image or MP4 after entering a password you choose. Free
allows 3 active links of up to 7 days; Personal and Studio are unlimited, up to
90 days. A secret key is required (publishable keys get a 403). Public
media already has a share page, so only private media qualifies: upload with
`--private`, or make an existing image private with `pixelvault visibility`.

```bash
# Preferred: read the password from the first line of stdin
printf '%s\n' "$SHARE_PASSWORD" | pixelvault share-link create img_xyz --password-stdin
pixelvault share-link create vid_xyz --expires 30d     # TTY: prompts twice, no echo
pixelvault share-link create img_xyz --password '...' --expires 1h --json

pixelvault share-link list                    # id, status, asset, expiry, URL
pixelvault share-link list --asset img_xyz --json
pixelvault share-link revoke shr_abc123def456  # idempotent; the link stops opening
```

- Password: 8–128 characters, sent as typed (no trimming). `--password-stdin`
  keeps it out of shell history and process listings; `--password` works but is
  visible to anyone who can see the command line. A headless run with neither
  flag fails instead of waiting for a prompt.
- `--expires`: `1h`, `1d`, `7d` (default), `30d` or `90d` (`30d` and `90d` need
  Personal or Studio).
- `create` prints only the link URL on stdout (asset, expiry and status go to
  stderr); `--json` prints the API `data` object. The password is never printed
  and PixelVault cannot show it again, so send it to the recipient separately
  from the link.
- Status is `active`, `expired` or `revoked`. To change a password, revoke the
  link and create a new one. Deleting the asset turns its links off.

### Upgrade and billing

Both need a **live** secret key (`pv_live_...`); test and publishable keys get a 403. They print a Stripe URL for **you** to open — nothing is charged by the command, and the plan changes only after Stripe confirms payment.

- `personal` ($5/month): one site that needs more than Free. 5 GB storage, 5,000 uploads and 25 GB bandwidth a month (delivery pauses at 25 GB until the month resets), 1 project, no custom domain or webhooks, 2,500 transforms and 10 minutes of video optimization a month, AI at Free's allowances. The cheapest fix when you hit Free's storage, upload, bandwidth, private-file or file-size limits.
- `studio` ($15/month): client or business work. 25 GB storage, 25,000 uploads and 100 GB bandwidth a month that never pauses (Peak Overage Protection), 3 projects, 3 custom domains, 3 webhooks, the full AI allowances and 5,000 transforms a month. Pick it for anything only Studio lifts: custom domains, webhooks, more projects, AI or transforms.

`--billing` picks how to pay: `monthly` (default subscription), `pass_month` (a 30-day prepaid pass: Personal $6, Studio $16) or `pass_year` (365 days: Personal $48, Studio $144). Passes do not renew.

```bash
pixelvault upgrade personal       # or: studio → Checkout URL (needs a verified email)
pixelvault upgrade studio --billing pass_year   # one-time 1-year pass
pixelvault usage                  # after paying: shows the new plan
pixelvault billing                # portal URL: change plan, payment details, cancel
pixelvault upgrade studio --json  # { "url": "..." }
```

Show the URLs only to the account owner: the portal can cancel the subscription. Limited to 10 billing requests per hour per account.

## Configuration

Config is stored at `~/.pixelvault/config.json` (0600 permissions).

```bash
pixelvault config show                   # Show all config
pixelvault config set api_url http://localhost:8787  # Dev override
pixelvault config get api_key            # Get a value
```

`PIXELVAULT_API_KEY` env var always takes precedence over the config file.

## Requirements

- Node.js 20+ (`optimize` needs 20.9+)

## Learn more

- [PixelVault](https://pixelvault.dev) — agent-first media hosting
- [API docs](https://pixelvault.dev/docs/) — full REST reference + OpenAPI 3.1
- [Guide: Image hosting for AI agents](https://pixelvault.dev/blog/image-hosting-for-ai-agents/)
- [The simplest image hosting API](https://pixelvault.dev/image-hosting-api/)
- [Agent skill](https://github.com/pixelvault-dev/skill) — for Claude Code, Codex, and Cursor
- SDKs for use from code: [`@pixelvault-dev/sdk`](https://www.npmjs.com/package/@pixelvault-dev/sdk) (JavaScript/TypeScript) and [`pixelvault`](https://pypi.org/project/pixelvault/) (Python)

## License

MIT
