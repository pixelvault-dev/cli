import { defineCommand } from "citty";
import { apiRequest } from "../lib/client.js";
import { assetPath } from "../lib/asset-path.js";
import { requireApiKey } from "../lib/config.js";

export default defineCommand({
  meta: {
    name: "delete",
    description: "Delete a hosted image, PDF, MP4 or audio file by ID",
  },
  args: {
    id: {
      type: "positional",
      description: "Asset ID: img_… (images and PDFs), vid_… (MP4, with its poster, transcript and storyboard) or aud_… (audio)",
      required: true,
    },
  },
  async run({ args }) {
    const apiKey = requireApiKey();

    await apiRequest<unknown>({
      method: "DELETE",
      path: assetPath(String(args.id)),
      auth: apiKey,
    });

    // Silent on success (agent-friendly)
  },
});
