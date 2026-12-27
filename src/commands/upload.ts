import { defineCommand } from "citty";
import { readFileSync } from "node:fs";
import { basename, extname } from "node:path";
import { apiRequest } from "../lib/client.js";
import { requireApiKey } from "../lib/config.js";
import { parseExpires } from "../lib/duration.js";
import { validateReuseOptions } from "../lib/upload-options.js";
import { parseMetadataFlags } from "../lib/metadata.js";
import { waitForDescription, describeSummary, type ImageDescription } from "../lib/describe.js";
import { stdout, stderr, jsonOut } from "../lib/output.js";
import { isRemoteVideoUrl, localVideoContentType, uploadVideoFile, uploadVideoUrl, type VideoData } from "../lib/video-upload.js";
import { waitForVideoOptimization } from "../lib/video-optimization.js";
import { markdownFor } from "../lib/markdown.js";
import { CliError } from "../lib/errors.js";

const SKIP_REASONS: Record<string, string> = {
  too_long: "conversion handles clips up to 60 seconds",
  too_large: "conversion accepts files up to 100 MB",
  limit_reached: "the monthly video-optimization allowance is used up",
  unavailable: "conversion is temporarily unavailable",
  failed: "conversion failed",
};

/** One stderr line saying what normalize-on-ingest did, or null when nothing was asked or changed. */
export function normalizationNote(video: Pick<VideoData, "normalization">): string | null {
  const result = video.normalization;
  if (!result) return null;
  if (result.status === "converted") {
    return `Converted ${result.from.toUpperCase()} to an H.264/AAC MP4 (${result.seconds ?? 0}s of video-optimization allowance).`;
  }
  if (result.status === "remuxed") return "Moved the MP4's index to the front so it starts playing at once (lossless).";
  if (result.status === "skipped") {
    return `Kept the MP4 as uploaded: ${SKIP_REASONS[result.reason ?? "failed"] ?? "it could not be normalized"}.`;
  }
  return null;
}

/** One stderr line when the video was stored without a poster frame, or null. */
export function posterNote(video: Pick<VideoData, "id" | "poster">): string | null {
  if (video.poster?.status !== "skipped") return null;
  if (video.poster.error?.code === "optimization_limit_reached") {
    return `No poster frame: this month's video-optimization allowance is used up (see pixelvault usage). The video was uploaded; add a poster later with pixelvault generate-poster ${video.id}.`;
  }
  return `No poster frame: ${video.poster.error?.message ?? "poster generation was skipped"}. The video was uploaded.`;
}

interface UploadResponse {
  data: {
    id: string;
    kind?: "image" | "document" | "video";
    url: string;
    branded_url?: string;
    optimized_url?: string;
    poster_url?: string;
    visibility?: "public" | "private";
    mime_type: string;
    size: number;
    filename: string;
    folder?: string | null;
    created_at: string;
    signed_expires?: number;
    /** The API reused an identical existing image (--dedupe). */
    deduplicated?: boolean;
    /** The API returned the original of a repeated --idempotency-key. */
    replayed?: boolean;
    metadata?: Record<string, unknown> | null;
    /** AI description (--describe): pending right after upload, `done` once ready. */
    description?: ImageDescription | null;
    /** --describe was requested but could not start (quota, type, busy, ...). */
    describe_skipped?: string;
  };
}

export default defineCommand({
  meta: {
    name: "upload",
    description: "Upload one or more images, PDFs, MP4 files, or public MP4 URLs",
  },
  args: {
    files: {
      type: "positional",
      description: "Image/PDF/MP4 file path(s), or public MP4 URL(s), to upload",
      required: true,
    },
    folder: {
      type: "string",
      description: "Folder to organize images in",
    },
    private: {
      type: "boolean",
      description:
        "Upload privately — returns a signed URL only holders of the link can open (needs a secret key)",
      default: false,
    },
    expires: {
      type: "string",
      description:
        "Lifetime of a --private signed link: e.g. 30m, 12h, 7d (default 7d; min 60s, max 30d)",
    },
    optimized: {
      type: "boolean",
      description:
        "Print the optimized URL (WebP/AVIF, usually much smaller) instead of the original; falls back to the original URL when none is returned (SVG, GIF, private)",
      default: false,
    },
    branded: {
      type: "boolean",
      description:
        "Print the active custom-domain URL when available; falls back to the canonical CDN URL",
      default: false,
    },
    social: {
      type: "boolean",
      description:
        "For video uploads, wait for and print a separate social-ready H.264/AAC fast-start URL; the original is preserved",
      default: false,
    },
    normalize: {
      type: "boolean",
      description:
        "Make a video play everywhere: fix an MP4's fast start (lossless) or convert other codecs to H.264/AAC (up to 60 s), and turn a GIF into an MP4. MOV and WebM are always converted",
      default: false,
    },
    "idempotency-key": {
      type: "string",
      description:
        "Make retries safe: repeating the same key with the same file returns the original upload instead of storing a copy (single file only)",
    },
    dedupe: {
      type: "boolean",
      description:
        "Reuse an identical image or PDF already in your project instead of storing and counting another upload",
      default: false,
    },
    meta: {
      type: "string",
      description:
        "Attach custom metadata as key=value (repeatable), e.g. --meta env=prod --meta run=42",
    },
    metadata: {
      type: "string",
      description: 'Attach custom metadata as a JSON object, e.g. --metadata \'{"env":"prod","n":3}\'',
    },
    describe: {
      type: "boolean",
      description:
        "Generate an AI description (alt text, caption, OCR) in the background; needs a secret key. Free and Personal 20 in total, Studio 1,000/mo. Read it with `get <id> --json`, or add --wait",
      default: false,
    },
    wait: {
      type: "boolean",
      description:
        "With --describe: wait up to ~40s for the description and include it in --json output (alt text goes to stderr otherwise)",
      default: false,
    },
    markdown: {
      type: "boolean",
      description:
        "Print a Markdown snippet per file instead of the URL (images embed; videos show the poster linked to the share page, plus an MP4 link)",
      default: false,
    },
    json: {
      type: "boolean",
      description: "Output full JSON response",
      default: false,
    },
  },
  async run({ args }) {
    if (args.markdown && args.json) {
      throw new CliError("--markdown and --json each choose the output; pick one.");
    }
    const apiKey = requireApiKey();

    // Resolve the signed-link lifetime up front so a bad value fails before any
    // upload happens. Private image and video links default to seven days.
    let signExpires: number | null = null;
    if (args.expires !== undefined && !args.private) {
      stderr("--expires only applies to --private uploads (it sets the signed link's lifetime).");
      process.exit(1);
    }
    if (args.private) {
      signExpires = parseExpires(String(args.expires ?? "7d"));
    }

    if (args.private && args.folder) {
      stderr("Note: --folder is ignored for --private uploads.");
    }

    // A citty positional binds only the first value; every positional (including
    // the first, and anything a shell glob expanded to) lands in `args._`.
    const files = args._.length ? args._.map(String) : [String(args.files)];

    const isVideo = (source: string) =>
      isRemoteVideoUrl(source) || localVideoContentType(source, Boolean(args.normalize)) !== null;
    const hasVideo = files.some(isVideo);
    const allVideo = files.every(isVideo);
    if (args.social && !allVideo) {
      stderr("--social only applies to video (MP4, MOV, WebM) file or URL uploads.");
      process.exit(1);
    }
    if (args.normalize && !allVideo) {
      stderr("--normalize only applies to video uploads (MP4, MOV, WebM or GIF files, or video URLs).");
      process.exit(1);
    }
    if (args.branded && (args.optimized || args.social)) {
      stderr("--branded cannot be combined with --optimized or --social; each selects a different output URL.");
      process.exit(1);
    }
    const imageOnlyOption =
      args.folder ||
      args.optimized ||
      args["idempotency-key"] ||
      args.dedupe ||
      args.meta ||
      args.metadata ||
      args.describe ||
      args.wait;
    if (hasVideo && imageOnlyOption) {
      stderr(
        "Video uploads do not support folder, optimization, reuse, metadata, or AI-description options. Use --private and --expires for signed video delivery."
      );
      process.exit(1);
    }
    let hadError = false;

    const idempotencyKey = args["idempotency-key"] as string | undefined;
    const reuseError = validateReuseOptions({
      idempotencyKey,
      dedupe: args.dedupe,
      fileCount: files.length,
    });
    if (reuseError) {
      stderr(reuseError);
      process.exit(1);
    }

    const metadata = parseMetadataFlags({ meta: args.meta, metadata: args.metadata });

    if (args.wait && !args.describe) {
      stderr("--wait only applies together with --describe.");
      process.exit(1);
    }

    const results: UploadResponse["data"][] = [];

    for (const filePath of files) {
      try {
        if (isVideo(filePath)) {
          const options = {
            private: Boolean(args.private),
            signExpiresIn: signExpires,
            socialReady: Boolean(args.social),
            normalize: Boolean(args.normalize),
          };
          let video = isRemoteVideoUrl(filePath)
            ? await uploadVideoUrl(filePath, apiKey, options)
            : await uploadVideoFile(filePath, apiKey, options);
          if (args.private && video.visibility !== "private") {
            throw new Error("The API did not confirm private visibility; refusing to print the URL.");
          }
          if (args.social) {
            video = await waitForVideoOptimization(video, apiKey);
            const optimization = video.social_optimization;
            if (optimization.status === "failed") {
              hadError = true;
              stderr(
                `Uploaded ${filePath} at ${video.original_url}, but social-ready conversion failed: ` +
                (optimization.error?.message ?? "Try again with pixelvault optimize-video.")
              );
              if (args.json) results.push(video);
              continue;
            }
            if (
              (optimization.status !== "complete" && optimization.status !== "not_needed")
              || !optimization.url
            ) {
              hadError = true;
              stderr(
                `Uploaded ${filePath} at ${video.original_url}; optimization is still ${optimization.status}. ` +
                `Check it with pixelvault optimize-video ${video.id}.`
              );
              if (args.json) results.push(video);
              continue;
            }
          }
          const note = normalizationNote(video);
          if (note) stderr(note);
          const poster = posterNote(video);
          if (poster) stderr(poster);
          if (!args.social && video.social_compatible === false) {
            const detail = video.compatibility_warnings.map(({ message }) => message).join(" ");
            stderr(`Video compatibility warning: ${detail || "social compatibility could not be verified."}`);
          }
          if (args.json) {
            results.push(video);
          } else if (args.markdown) {
            // --social prints the social copy's URL, but the Markdown keeps the
            // original's share page (it has the player and the poster).
            const url = args.social ? video.original_url : args.branded ? (video.branded_url ?? video.url) : video.url;
            stdout(markdownFor({ ...video, url }));
          } else {
            stdout(args.social
              ? video.social_optimization.url!
              : args.branded
                ? (video.branded_url ?? video.url)
                : video.url);
          }
          continue;
        }

        const buffer = readFileSync(filePath);
        const fileName = basename(filePath);

        const formData = new FormData();
        formData.append(
          "file",
          new File([buffer], fileName)
        );

        if (args.folder) {
          formData.append("folder", args.folder);
        }

        if (args.private) {
          // The server routes private images to a signed-URL-only path and
          // returns the ready-to-share signed URL in `data.url`. A user-supplied
          // folder is ignored for private uploads (server-side).
          formData.append("visibility", "private");
          if (signExpires !== null) {
            formData.append("sign_expires_in", String(signExpires));
          }
        }

        if (args.dedupe) {
          formData.append("dedupe", "true");
        }

        if (metadata) {
          formData.append("metadata", JSON.stringify(metadata));
        }

        if (args.describe) {
          formData.append("describe", "true");
        }

        const res = await apiRequest<UploadResponse>({
          method: "POST",
          path: "/v1/images",
          auth: apiKey,
          formData,
          ...(idempotencyKey ? { headers: { "Idempotency-Key": idempotencyKey } } : {}),
        });

        // stderr only: stdout stays the bare URL so scripts keep working.
        if (res.data.replayed) {
          stderr(`Replayed: ${filePath} was already uploaded with this key; returning the original.`);
        } else if (res.data.deduplicated) {
          stderr(`Deduplicated: ${filePath} matches an existing image; nothing new was stored.`);
        }

        // Fail closed: if we asked for private but the server didn't confirm it,
        // don't hand back a URL the user would wrongly trust as private.
        if (args.private && res.data.visibility !== "private") {
          hadError = true;
          stderr(`Refusing to report ${filePath}: server did not confirm a private upload.`);
          continue;
        }

        // The upload itself never fails because of --describe; say what happened on stderr.
        if (args.describe) {
          if (res.data.describe_skipped) {
            stderr(`Description skipped for ${filePath}: ${res.data.describe_skipped}.`);
          } else if (args.wait && res.data.description?.status === "pending") {
            res.data.description = await waitForDescription(res.data.id, apiKey);
            if (!args.json) stderr(describeSummary(res.data.description ?? null));
          } else if (res.data.description?.status === "pending") {
            stderr(`Describing ${filePath} in the background; read it with: pixelvault get ${res.data.id} --json`);
          } else if (res.data.description?.status === "done" && !args.json) {
            stderr(describeSummary(res.data.description)); // reused from an identical image
          }
        }

        if (args.json) {
          results.push(res.data);
        } else {
          const url = args.branded
            ? (res.data.branded_url ?? res.data.url)
            : args.optimized
              ? (res.data.optimized_url ?? res.data.url)
              : res.data.url;
          stdout(args.markdown
            ? markdownFor({
              ...res.data,
              url,
              kind: res.data.kind ?? (res.data.mime_type.startsWith("image/") ? "image" : "document"),
            })
            : url);
        }
      } catch (err) {
        hadError = true;
        stderr(
          `Failed to upload ${filePath}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }

    if (args.json && results.length > 0) {
      jsonOut(results.length === 1 ? results[0] : results);
    }

    if (hadError) {
      process.exit(1);
    }
  },
});
