import { defineCommand } from "citty";
import { apiRequest } from "../lib/client.js";
import { requireApiKey } from "../lib/config.js";
import { CliError } from "../lib/errors.js";
import { parseExpires } from "../lib/duration.js";
import { stdout, stderr, jsonOut } from "../lib/output.js";

/** Accepted by POST /v1/images/generate `aspect_ratio` (width:height). */
export const ASPECT_RATIOS = ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"] as const;

interface GenerateResponse {
  data: {
    id: string;
    url: string;
    optimized_url?: string;
    visibility?: "public" | "private";
    mime_type: string;
    size: number;
    width?: number;
    height?: number;
    filename: string;
    folder: string | null;
    created_at: string;
    expires_in?: number;
    signed_expires?: number;
    generation: {
      model: string;
      aspect_ratio?: string;
      credits_charged: number;
      credits_remaining: number;
    };
  };
}

export default defineCommand({
  meta: {
    name: "generate",
    description:
      "Generate an image from a prompt and host it (spends monthly AI credits; secret key required)",
  },
  args: {
    prompt: {
      type: "positional",
      description: "What to draw. Quote it, or pass several words",
      required: true,
    },
    model: {
      type: "string",
      alias: "m",
      description:
        "Credits per image: flux-1-schnell (default, 1), sdxl-lightning/sdxl-base (1), lucid-origin/phoenix-1.0 (20), nano-banana-2-lite/nano-banana-2.1 (30), nano-banana/nano-banana-3 (35), nano-banana-2 (60), nano-banana-pro (115), gpt-image-2 (190, ~90 s); all but the default need Studio or top-up credits",
    },
    "aspect-ratio": {
      type: "string",
      alias: "a",
      description:
        "Shape, width:height: 1:1 (default), 2:3, 3:2, 3:4, 4:3, 4:5, 5:4, 9:16, 16:9, 21:9; same credits as a square. flux-1-schnell and gpt-image-2 make 1:1 only, so pair another ratio with --model (e.g. sdxl-lightning or a nano-banana model)",
    },
    folder: {
      type: "string",
      description: "Folder to organize the image in",
    },
    private: {
      type: "boolean",
      description:
        "Keep it private: returns a signed URL only holders of the link can open",
      default: false,
    },
    expires: {
      type: "string",
      description:
        "Lifetime of a --private signed link: e.g. 30m, 12h, 7d (default 7d; min 60s, max 30d)",
    },
    "delete-after": {
      type: "string",
      description:
        "Delete the image automatically after this long: e.g. 1h, 7d (min 60s, max 30d)",
    },
    optimized: {
      type: "boolean",
      description:
        "Print the optimized URL (WebP/AVIF, usually much smaller) instead of the original; falls back to the original URL when none is returned",
      default: false,
    },
    json: {
      type: "boolean",
      description: "Output the full JSON response",
      default: false,
    },
  },
  async run({ args }) {
    const apiKey = requireApiKey();

    // Every positional (including the first) lands in `args._`, so an unquoted
    // multi-word prompt still works.
    const prompt = (args._.length ? args._.map(String) : [String(args.prompt ?? "")])
      .join(" ")
      .trim();
    if (!prompt) {
      throw new CliError('Give a prompt, e.g. pixelvault generate "a red bicycle".');
    }

    // Resolve durations up front so a bad value fails before any credit is spent.
    if (args.expires !== undefined && !args.private) {
      throw new CliError(
        "--expires only applies to --private images (it sets the signed link's lifetime). Use --delete-after to expire the image itself."
      );
    }
    const signExpires =
      args.expires !== undefined ? parseExpires(String(args.expires)) : undefined;
    const deleteAfter =
      args["delete-after"] !== undefined
        ? parseExpires(String(args["delete-after"]), "--delete-after")
        : undefined;

    const aspectRatio =
      args["aspect-ratio"] !== undefined ? String(args["aspect-ratio"]).trim() : undefined;
    if (aspectRatio !== undefined && !(ASPECT_RATIOS as readonly string[]).includes(aspectRatio)) {
      throw new CliError(`--aspect-ratio must be one of: ${ASPECT_RATIOS.join(", ")}.`);
    }

    if (args.private && args.folder) {
      stderr("Note: --folder is ignored for --private images.");
    }

    const res = await apiRequest<GenerateResponse>({
      method: "POST",
      path: "/v1/images/generate",
      auth: apiKey,
      body: {
        prompt,
        ...(args.model ? { model: String(args.model) } : {}),
        ...(aspectRatio !== undefined ? { aspect_ratio: aspectRatio } : {}),
        ...(args.folder ? { folder: String(args.folder) } : {}),
        ...(args.private ? { visibility: "private" } : {}),
        ...(signExpires !== undefined ? { sign_expires_in: signExpires } : {}),
        ...(deleteAfter !== undefined ? { expires_in: deleteAfter } : {}),
      },
    });

    // Fail closed: if we asked for private but the server didn't confirm it,
    // don't hand back a URL the user would wrongly trust as private.
    if (args.private && res.data.visibility !== "private") {
      throw new CliError(
        "Refusing to report the image: the server did not confirm it is private."
      );
    }

    const g = res.data.generation;
    // stderr only: stdout stays the bare URL so scripts and agents can capture it.
    stderr(
      `Generated with ${g.model}${g.aspect_ratio && g.aspect_ratio !== "1:1" ? ` at ${g.aspect_ratio}` : ""}: ${g.credits_charged} credit${g.credits_charged === 1 ? "" : "s"} used, ${g.credits_remaining} left this month.`
    );

    if (args.json) {
      jsonOut(res.data);
    } else {
      stdout(args.optimized ? (res.data.optimized_url ?? res.data.url) : res.data.url);
    }
  },
});
