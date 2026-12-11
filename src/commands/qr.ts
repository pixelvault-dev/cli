import { defineCommand } from "citty";
import { writeFileSync } from "node:fs";
import { extname } from "node:path";
import { apiRawRequest, apiRequest, ApiRequestError } from "../lib/client.js";
import { requireApiKey } from "../lib/config.js";
import { CliError } from "../lib/errors.js";
import { jsonOut, stderr, stdout } from "../lib/output.js";

export type QrFormat = "svg" | "png";

/** `data` of GET /v1/{images|videos|audio}/{id}/qr?format=json. */
export interface QrData {
  id: string;
  kind: "image" | "document" | "video" | "audio";
  target: "file" | "share";
  /** What scanning the code opens. */
  url: string;
  /** ISO 8601 when the file is temporary: the code stops working then. */
  expires_at: string | null;
  size: number;
  svg: string;
  png_base64: string;
}

const MIN_SIZE = 128;
const MAX_SIZE = 4096;

/** The QR endpoint for an asset id: `vid_` → videos, `aud_` → audio, anything else → images (and PDFs). */
export function qrPath(id: string): string {
  const resource = id.startsWith("vid_") ? "videos" : id.startsWith("aud_") ? "audio" : "images";
  return `/v1/${resource}/${encodeURIComponent(id)}/qr`;
}

/**
 * The file format to write for `-o`: `--format` when given, else the output's
 * extension (.svg/.png), else PNG (it opens everywhere: chat, slides, docs).
 */
export function resolveFormat(output: string, format?: string): QrFormat {
  const ext = extname(output).slice(1).toLowerCase();
  const fromExt = ext === "svg" || ext === "png" ? ext : undefined;
  if (format === undefined) return fromExt ?? "png";
  if (format !== "svg" && format !== "png") {
    throw new CliError(`Invalid --format "${format}". Use svg or png.`, 1);
  }
  if (fromExt && fromExt !== format) {
    throw new CliError(`${output} is a .${fromExt} file but --format is ${format}; pick one.`, 1);
  }
  return format;
}

export function parseSize(value: string): number {
  const size = /^\d+$/.test(value) ? Number(value) : NaN;
  if (!(size >= MIN_SIZE && size <= MAX_SIZE)) {
    throw new CliError(`--size must be a whole number of pixels from ${MIN_SIZE} to ${MAX_SIZE}.`, 1);
  }
  return size;
}

/**
 * Module grid (true = dark, quiet zone included) of the API's QR SVG: a
 * `viewBox="0 0 N N"` and one `M{x} {y}h1v1h-1z` path segment per dark module.
 * Null when the markup is in any other form, so a format change degrades to the
 * "save it with -o" hint instead of drawing a wrong code.
 */
export function parseQrSvg(svg: string): boolean[][] | null {
  const viewBox = /viewBox="0 0 (\d+) \1"/.exec(svg);
  const path = /<path d="([^"]*)"/.exec(svg)?.[1];
  if (!viewBox || !path) return null;
  const n = Number(viewBox[1]);
  const grid = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  const segment = /M(\d+) (\d+)h1v1h-1z/y;
  while (segment.lastIndex < path.length) {
    const match = segment.exec(path);
    if (!match) return null;
    const x = Number(match[1]);
    const row = grid[Number(match[2])];
    if (!row || x >= n) return null;
    row[x] = true;
  }
  return grid;
}

/**
 * The grid as Unicode half blocks, two module rows per text line, drawn black on
 * bright white with explicit ANSI colours so it scans on dark terminal themes too.
 */
export function renderQr(grid: boolean[][]): string {
  const lines: string[] = [];
  for (let y = 0; y < grid.length; y += 2) {
    let line = "";
    for (let x = 0; x < grid.length; x++) {
      const top = grid[y]?.[x] ?? false;
      const bottom = grid[y + 1]?.[x] ?? false;
      line += top ? (bottom ? "█" : "▀") : bottom ? "▄" : " ";
    }
    lines.push(`\x1b[30;107m${line}\x1b[0m`);
  }
  return lines.join("\n");
}

function privateHint(id: string): string {
  if (id.startsWith("vid_")) {
    return `Create a password link instead (\`pixelvault share-link create ${id}\`), or upload the video again without --private.`;
  }
  if (id.startsWith("aud_")) return "Upload the audio again without --private to get a public file.";
  return `Make it public (\`pixelvault visibility ${id} public\`), or create a password link instead (\`pixelvault share-link create ${id}\`).`;
}

function explainQrError(error: unknown, id: string): never {
  if (error instanceof ApiRequestError) {
    switch (error.code) {
      case "qr_private_media":
        throw new CliError(`${error.message} ${privateHint(id)}`, 1);
      case "qr_share_page_unavailable":
        throw new CliError(`${error.message} Drop --share to encode the file's own URL.`, 1);
    }
  }
  throw error;
}

function warnExpiry(expiresAt: string | null | undefined): void {
  if (expiresAt) {
    stderr(`Warning: this file is temporary. It expires at ${expiresAt}, and the QR code stops working then.`);
  }
}

function writeOutput(output: string, bytes: Uint8Array): void {
  // A 200 with an empty body would otherwise report success and leave a broken file.
  if (bytes.byteLength === 0) {
    throw new CliError("The API returned 0 bytes; refusing to write an empty file", 1);
  }
  try {
    writeFileSync(output, bytes);
  } catch (err) {
    throw new CliError(`Failed to save ${output}: ${err instanceof Error ? err.message : String(err)}`, 1);
  }
}

function requiredHeader(res: Response, name: string): string {
  const value = res.headers.get(name);
  if (!value) throw new CliError(`The API response is missing ${name}`, 1);
  return value;
}

export default defineCommand({
  meta: {
    name: "qr",
    description:
      "Make a QR code that opens a hosted image, PDF, video or audio file (or its share page): print its URL, show it in the terminal, or save it as PNG/SVG",
  },
  args: {
    id: {
      type: "positional",
      description: "Asset ID: img_… (images and PDFs), vid_… (MP4) or aud_… (audio)",
      required: true,
    },
    output: {
      type: "string",
      description: "Save the code to this file (.png or .svg; other names get --format, default png)",
      alias: "o",
    },
    format: {
      type: "string",
      description: "File format for -o: svg or png (default: from the -o extension, else png)",
    },
    share: {
      type: "boolean",
      description: "Open the pixelvault.dev share page (player + preview card) instead of the file itself",
      default: false,
    },
    size: {
      type: "string",
      description: `PNG width and height in pixels, ${MIN_SIZE}-${MAX_SIZE} (default 1024)`,
    },
    json: {
      type: "boolean",
      description: "Output the API JSON (url, expires_at, svg, png_base64, …)",
      default: false,
    },
  },
  async run({ args }) {
    const id = args.id as string;
    const output = args.output as string | undefined;
    const formatArg = args.format as string | undefined;
    if (formatArg !== undefined && !output) {
      throw new CliError("--format picks the file type for -o; add -o qr.png or -o qr.svg.", 1);
    }
    const format = output ? resolveFormat(output, formatArg) : undefined;
    let size = args.size === undefined ? undefined : parseSize(args.size as string);
    if (size !== undefined && format === "svg") {
      stderr("Note: --size applies to PNG only; an SVG scales to any size.");
      size = undefined;
    }

    const auth = requireApiKey();
    const request = (query: Record<string, string>) => {
      const params = new URLSearchParams(query);
      if (args.share) params.set("target", "share");
      if (size !== undefined) params.set("size", String(size));
      return { path: `${qrPath(id)}?${params}`, auth };
    };

    // --json: the API JSON as-is; with -o, also write the file from it (one request).
    if (args.json) {
      let res: { data: QrData };
      try {
        res = await apiRequest<{ data: QrData }>(request({ format: "json" }));
      } catch (error) {
        explainQrError(error, id);
      }
      const data = res.data;
      warnExpiry(data.expires_at);
      if (output) {
        writeOutput(
          output,
          format === "svg" ? Buffer.from(data.svg, "utf8") : Buffer.from(data.png_base64, "base64"),
        );
        stderr(`Saved ${output} (opens ${data.url})`);
        jsonOut({ ...data, output });
      } else {
        jsonOut(data);
      }
      return;
    }

    let res: Response;
    try {
      // Without -o the SVG is all we need: it carries the module grid for the terminal.
      res = await apiRawRequest(request({ format: format ?? "svg" }));
    } catch (error) {
      explainQrError(error, id);
    }
    const url = requiredHeader(res, "X-PixelVault-QR-URL");
    warnExpiry(res.headers.get("X-PixelVault-Expires-At"));

    if (output) {
      writeOutput(output, new Uint8Array(await res.arrayBuffer()));
      stderr(`Saved ${output} (opens ${url})`);
      stdout(url); // URL to stdout (machine-parseable), confirmation to stderr
      return;
    }

    stdout(url);
    const saveHint = `pixelvault qr ${id}${args.share ? " --share" : ""} -o qr.png`;
    const grid = process.stdout.isTTY ? parseQrSvg(await res.text()) : null;
    if (grid && grid.length <= (process.stdout.columns || 80)) {
      stdout(renderQr(grid));
      stderr(`Scan it from the screen, or save it for print: ${saveHint} (or qr.svg)`);
    } else {
      stderr(`Save the QR code as an image: ${saveHint} (or -o qr.svg for print)`);
    }
  },
});
