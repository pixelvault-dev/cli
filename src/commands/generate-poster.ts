import { defineCommand } from "citty";
import { ApiRequestError, apiRequest } from "../lib/client.js";
import { requireApiKey } from "../lib/config.js";
import { CliError } from "../lib/errors.js";
import { jsonOut, stderr, stdout } from "../lib/output.js";
import type { VideoData } from "../lib/video-upload.js";

function limitMessage(error: ApiRequestError): string {
  const used = error.details?.used_seconds;
  const limit = error.details?.limit_seconds;
  const usage = typeof used === "number" && typeof limit === "number"
    ? ` (${used} of ${limit} seconds used)`
    : "";
  return `No poster generated: this month's video-optimization allowance is used up${usage}. `
    + "It resets on the 1st of the month (UTC); see pixelvault usage, or upgrade with pixelvault upgrade.";
}

export default defineCommand({
  meta: {
    name: "generate-poster",
    description: "Create a poster frame for a hosted video that has none (1 s of video-optimization allowance)",
  },
  args: {
    id: {
      type: "positional",
      description: "Video ID (e.g. vid_abc123)",
      required: true,
    },
    json: {
      type: "boolean",
      description: "Output the full video response as JSON",
      default: false,
    },
  },
  async run({ args }) {
    const apiKey = requireApiKey();
    let data: VideoData;
    try {
      ({ data } = await apiRequest<{ data: VideoData }>({
        method: "POST",
        path: `/v1/videos/${encodeURIComponent(String(args.id))}/poster`,
        auth: apiKey,
      }));
    } catch (error) {
      if (error instanceof ApiRequestError && error.code === "optimization_limit_reached") {
        throw new CliError(limitMessage(error));
      }
      throw error;
    }

    if (args.json) {
      jsonOut(data);
      return;
    }
    if (!data.poster_url) throw new CliError("The API returned no poster URL. Try again.");
    stdout(data.poster_url);
  },
});
