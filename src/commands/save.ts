import { defineCommand } from "citty";
import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { apiRequest } from "../lib/client.js";
import { requireApiKey } from "../lib/config.js";
import { parseExpires } from "../lib/duration.js";
import { CliError } from "../lib/errors.js";
import { parseMetadataFlags } from "../lib/metadata.js";
import { validateReuseOptions } from "../lib/upload-options.js";
import { jsonOut, stderr, stdout } from "../lib/output.js";

/** POST /v1/media caps inline `data` at 10 MB decoded. */
export const MAX_INLINE_BYTES = 10 * 1024 * 1024;

export interface SavedMedia {
  id: string;
  kind: "image" | "document" | "video" | "audio";
  url: string;
  branded_url?: string;
  poster_url?: string;
  visibility?: "public" | "private";
  mime_type: string;
  size: number;
  filename: string | null;
  source_host?: string;
  replayed?: boolean;
  deduplicated?: boolean;
  describe_skipped?: string;
}

/**
 * Markdown for a saved file. Images embed; a video shows its poster linked to
 * the MP4 (GitHub and most renderers won't play a video hosted elsewhere);
 * audio and PDFs are plain links.
 */
export function markdownFor(media: SavedMedia): string {
  const label = (media.filename ?? media.id).replace(/[[\]\\]/g, "");
  if (media.kind === "image") return `![${label}](<${media.url}>)`;
  if (media.kind === "video" && media.poster_url) return `[![${label}](<${media.poster_url}>)](<${media.url}>)`;
  return `[${label}](<${media.url}>)`;
}

/** The `url` or `data` half of the request body for one source. */
function sourceBody(source: string): { url: string } | { data: string; filename: string } {
  if (/^https?:\/\//i.test(source)) return { url: source };
  let size: number;
  try {
    size = statSync(source).size;
  } catch {
    throw new CliError(`${source} is neither an http(s) URL nor a readable file.`);
  }
  if (size > MAX_INLINE_BYTES) {
    throw new CliError(
      `${source} is over the 10 MB inline limit for save. Use \`pixelvault upload\` (images, PDFs, MP4) or \`pixelvault audio upload\` instead.`,
    );
  }
  return { data: readFileSync(source).toString("base64"), filename: basename(source) };
}

export default defineCommand({
  meta: {
    name: "save",
    description:
      "Save a link that will expire (e.g. a Replicate, fal, OpenAI or Runway result) or a local file at a permanent URL, whatever it is: image, PDF, MP4 or audio",
  },
  args: {
    sources: {
      type: "positional",
      description: "https URL(s) to keep, or local file path(s) up to 10 MB",
      required: true,
    },
    filename: { type: "string", description: "Original filename (single source only)" },
    folder: { type: "string", description: "Folder to organize the file in" },
    private: { type: "boolean", description: "Store privately and print a signed URL (needs a secret key)", default: false },
    "link-expires": { type: "string", description: "Private link lifetime, e.g. 1h or 7d (requires --private)" },
    "delete-after": { type: "string", description: "Delete the file after this long, e.g. 1d or 30d" },
    meta: { type: "string", description: "Custom metadata as key=value (repeatable), e.g. --meta model=flux" },
    metadata: { type: "string", description: 'Custom metadata as a JSON object, e.g. --metadata \'{"model":"flux"}\'' },
    "idempotency-key": {
      type: "string",
      description: "Make retries safe: the same key returns the file the first call saved (single source only)",
    },
    describe: { type: "boolean", description: "Images: also generate an AI description in the background", default: false },
    social: { type: "boolean", description: "Video: also create a social-ready H.264/AAC copy (check it with optimize-video)", default: false },
    markdown: {
      type: "boolean",
      description: "Print a Markdown snippet instead of the URL (images embed; videos show the poster linked to the MP4)",
      default: false,
    },
    json: { type: "boolean", description: "Output the full JSON response", default: false },
  },
  async run({ args }) {
    const apiKey = requireApiKey();
    // A citty positional binds only the first value; every positional lands in `args._`.
    const sources = args._.length ? args._.map(String) : [String(args.sources)];

    if (args["link-expires"] !== undefined && !args.private) {
      throw new CliError("--link-expires only applies with --private.");
    }
    if (args.filename !== undefined && sources.length > 1) {
      throw new CliError("--filename names a single file, so it can't be used with multiple sources.");
    }
    if (args.markdown && args.json) {
      throw new CliError("--markdown and --json each choose the output; pick one.");
    }
    const idempotencyKey = args["idempotency-key"] as string | undefined;
    const reuseError = validateReuseOptions({ idempotencyKey, fileCount: sources.length });
    if (reuseError) throw new CliError(reuseError);
    const metadata = parseMetadataFlags({ meta: args.meta, metadata: args.metadata });
    const options = {
      ...(args.filename ? { filename: String(args.filename) } : {}),
      ...(args.folder ? { folder: String(args.folder) } : {}),
      visibility: args.private ? "private" : "public",
      ...(args["link-expires"] !== undefined
        ? { sign_expires_in: parseExpires(String(args["link-expires"]), "--link-expires") }
        : {}),
      ...(args["delete-after"] !== undefined
        ? { expires_in: parseExpires(String(args["delete-after"]), "--delete-after") }
        : {}),
      ...(metadata ? { metadata } : {}),
      ...(args.describe ? { describe: true } : {}),
      ...(args.social ? { social_ready: true } : {}),
    };

    const results: SavedMedia[] = [];
    let hadError = false;
    for (const source of sources) {
      try {
        const { data } = await apiRequest<{ data: SavedMedia }>({
          method: "POST",
          path: "/v1/media",
          auth: apiKey,
          body: { ...sourceBody(source), ...options },
          ...(idempotencyKey ? { headers: { "Idempotency-Key": idempotencyKey } } : {}),
        });
        // Fail closed: never print a URL the user would wrongly trust as private.
        if (args.private && data.visibility !== "private") {
          throw new Error("The API did not confirm private visibility; refusing to print the URL.");
        }
        // stderr only: stdout stays the bare URL (or Markdown) for scripts.
        if (data.replayed) stderr(`Replayed: ${source} was already saved with this key; returning the original.`);
        else if (data.deduplicated) stderr(`Deduplicated: ${source} matches an existing image.`);
        if (data.describe_skipped) stderr(`Description skipped: ${data.describe_skipped}.`);

        if (args.json) results.push(data);
        else stdout(args.markdown ? markdownFor(data) : data.url);
      } catch (err) {
        hadError = true;
        stderr(`Failed to save ${source}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (args.json && results.length > 0) jsonOut(results.length === 1 ? results[0] : results);
    if (hadError) process.exit(1);
  },
});
