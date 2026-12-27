import { writeFileSync } from "node:fs";
import { defineCommand } from "citty";
import { apiRequest, ApiRequestError } from "../lib/client.js";
import { requireApiKey } from "../lib/config.js";
import { CliError } from "../lib/errors.js";
import { jsonOut, stderr, stdout } from "../lib/output.js";

/** `data` of GET /v1/videos/{id}/digest. */
export interface VideoDigestData {
  id: string;
  /** Links, a [m:ss] transcript and the storyboard sheets, ready for an AI agent. */
  markdown: string;
  duration_seconds: number | null;
  language?: string;
  transcript_segments: number;
  storyboard_sheets: number;
}

export function isVideoId(value: string): boolean {
  return /^vid_[A-Za-z0-9_-]+$/.test(value);
}

/** Fetch the digest; turns "not enriched yet" into the command that fixes it. */
export async function fetchVideoDigest(id: string, auth: string): Promise<VideoDigestData> {
  try {
    const res = await apiRequest<{ data: VideoDigestData }>({
      path: `/v1/videos/${encodeURIComponent(id)}/digest`,
      auth,
    });
    return res.data;
  } catch (error) {
    if (error instanceof ApiRequestError && error.code === "enrichment_not_ready") {
      throw new CliError(
        `${error.message} Run pixelvault enrich-video ${id} --digest: it starts or resumes the job, waits, then prints the digest.`,
      );
    }
    throw error;
  }
}

export default defineCommand({
  meta: {
    name: "digest",
    description: "Print a video as Markdown an AI agent can read: links, timestamped transcript, storyboard frames",
  },
  args: {
    id: {
      type: "positional",
      description: "Video asset ID (vid_…) with a completed enrich-video job",
      required: true,
    },
    output: {
      type: "string",
      description: "Also save the Markdown to this file",
      alias: "o",
    },
    json: {
      type: "boolean",
      description: "Output the API JSON (markdown, duration_seconds, language, transcript_segments, storyboard_sheets)",
      default: false,
    },
  },
  async run({ args }) {
    const id = String(args.id);
    if (!isVideoId(id)) {
      throw new CliError("digest takes a video asset ID (vid_…). Upload and transcribe a file first with pixelvault enrich-video <file.mp4> --digest.", 1);
    }
    const data = await fetchVideoDigest(id, requireApiKey());
    const output = args.output as string | undefined;
    if (output) {
      writeFileSync(output, data.markdown.endsWith("\n") ? data.markdown : `${data.markdown}\n`);
      stderr(`Saved ${output}`);
    }
    if (args.json) {
      jsonOut(output ? { ...data, output } : data);
      return;
    }
    stdout(data.markdown);
  },
});
