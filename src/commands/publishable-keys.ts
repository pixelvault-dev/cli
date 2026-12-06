import { defineCommand } from "citty";
import { apiRequest, ApiRequestError } from "../lib/client.js";
import { requireApiKey } from "../lib/config.js";
import { CliError } from "../lib/errors.js";
import { stdout, stderr, jsonOut } from "../lib/output.js";
import { explainKeyError } from "./keys.js";

export interface PublishableKeyInfo {
  id: string;
  type: "publishable";
  label: string | null;
  key_prefix: string;
  allowed_origins: string[];
  blocked_origins: { origin: string; at: string }[];
  created_at: string;
  last_used_at: string | null;
}

const MAX_ORIGINS = 20;

/** `--origins a,b` → a deduped list; the API normalizes and validates each origin. */
export function parseOrigins(value: string | undefined, flag = "--origins"): string[] | undefined {
  if (value === undefined) return undefined;
  const origins = [...new Set(value.split(",").map((s) => s.trim()).filter(Boolean))];
  if (origins.length === 0) throw new CliError(`${flag} needs at least one origin, e.g. https://app.example.com.`, 1);
  if (origins.length > MAX_ORIGINS) throw new CliError(`${flag} takes at most ${MAX_ORIGINS} origins.`, 1);
  return origins;
}

function checkLabel(label: string | undefined): void {
  if (label !== undefined && label.trim().length > 60) {
    throw new CliError("--label must be 60 characters or fewer.", 1);
  }
}

function explain(err: unknown): never {
  if (err instanceof ApiRequestError) {
    if (err.code === "publishable_key_management_forbidden" || (err.status === 403 && err.code !== "account_suspended")) {
      throw new CliError("Managing publishable keys needs a secret key (pv_live_ or pv_test_), not a publishable one.", 1);
    }
    if (err.code === "not_found") {
      throw new CliError("Publishable key not found on this project; check the id with `pixelvault keys publishable list`.", 1);
    }
  }
  explainKeyError(err);
}

const list = defineCommand({
  meta: { name: "list", description: "List the project's publishable (browser) keys" },
  args: {
    json: { type: "boolean", description: "Output as JSON", default: false },
  },
  async run({ args }) {
    const apiKey = requireApiKey();
    let res: { data: PublishableKeyInfo[] };
    try {
      res = await apiRequest<{ data: PublishableKeyInfo[] }>({ path: "/v1/publishable-keys", auth: apiKey });
    } catch (err) {
      explain(err);
    }

    if (args.json) {
      jsonOut(res.data);
      return;
    }
    if (res.data.length === 0) {
      stderr("No publishable keys. Create one with `pixelvault keys publishable create --origins https://app.example.com`.");
      return;
    }
    for (const k of res.data) {
      stdout(
        [
          k.id,
          `${k.key_prefix}...`,
          k.label ?? "-",
          `origins ${k.allowed_origins.join(",") || "none"}`,
          `last used ${k.last_used_at ?? "never"}`,
        ].join("  ")
      );
      if (k.blocked_origins.length > 0) {
        stdout(`  blocked recently: ${k.blocked_origins.map((b) => b.origin).join(", ")}`);
      }
    }
  },
});

const create = defineCommand({
  meta: {
    name: "create",
    description: "Create an upload-only browser key for the given origins (the raw key is printed once)",
  },
  args: {
    origins: {
      type: "string",
      description: "Comma-separated origins allowed to upload, e.g. https://app.example.com,http://localhost:3000",
      required: true,
    },
    label: { type: "string", description: "Label for the key (max 60 chars)" },
    json: { type: "boolean", description: "Output the full data object as JSON", default: false },
  },
  async run({ args }) {
    const apiKey = requireApiKey();
    const origins = parseOrigins(args.origins);
    checkLabel(args.label);

    let res: { data: { id: string; publishable_key: string; allowed_origins: string[] } };
    try {
      res = await apiRequest<typeof res>({
        method: "POST",
        path: "/v1/publishable-keys",
        auth: apiKey,
        body: { allowed_origins: origins, ...(args.label ? { label: args.label } : {}) },
      });
    } catch (err) {
      explain(err);
    }

    stderr(
      `Shown once. Safe to put in browser code: it can only upload images, from ${res.data.allowed_origins.join(", ")}.`
    );
    if (args.json) jsonOut(res.data);
    else stdout(res.data.publishable_key);
  },
});

const update = defineCommand({
  meta: {
    name: "update",
    description: "Replace a publishable key's origins and/or label (the key itself stays the same)",
  },
  args: {
    id: { type: "positional", description: "Key id (see `pixelvault keys publishable list`)", required: true },
    origins: { type: "string", description: "Comma-separated origins; replaces the whole allowlist" },
    label: { type: "string", description: "New label (max 60 chars)" },
    "clear-label": { type: "boolean", description: "Remove the label", default: false },
    json: { type: "boolean", description: "Output as JSON", default: false },
  },
  async run({ args }) {
    const apiKey = requireApiKey();
    const origins = parseOrigins(args.origins);
    checkLabel(args.label);
    if (args.label !== undefined && args["clear-label"]) {
      throw new CliError("Use --label or --clear-label, not both.", 1);
    }
    const body: { allowed_origins?: string[]; label?: string | null } = {};
    if (origins) body.allowed_origins = origins;
    if (args.label !== undefined) body.label = args.label;
    if (args["clear-label"]) body.label = null;
    if (Object.keys(body).length === 0) {
      throw new CliError("Provide --origins, --label, or --clear-label.", 1);
    }

    let res: { data: { id: string; label: string | null; allowed_origins: string[] } };
    try {
      res = await apiRequest<typeof res>({
        method: "PATCH",
        path: `/v1/publishable-keys/${encodeURIComponent(args.id)}`,
        auth: apiKey,
        body,
      });
    } catch (err) {
      explain(err);
    }

    if (args.json) jsonOut(res.data);
    else stderr(`Updated ${res.data.id}: origins ${res.data.allowed_origins.join(", ")}; label ${res.data.label ?? "-"}.`);
  },
});

const del = defineCommand({
  meta: { name: "delete", description: "Delete a publishable key (pages using it stop uploading at once)" },
  args: {
    id: { type: "positional", description: "Key id (see `pixelvault keys publishable list`)", required: true },
    json: { type: "boolean", description: "Output as JSON", default: false },
  },
  async run({ args }) {
    const apiKey = requireApiKey();
    let res: { data: { deleted: boolean } };
    try {
      res = await apiRequest<typeof res>({
        method: "DELETE",
        path: `/v1/publishable-keys/${encodeURIComponent(args.id)}`,
        auth: apiKey,
      });
    } catch (err) {
      explain(err);
    }

    if (args.json) jsonOut(res.data);
    else stderr(`Deleted publishable key ${args.id}.`);
  },
});

export default defineCommand({
  meta: {
    name: "publishable",
    description: "Manage publishable (browser, upload-only) keys: list, create, update, delete",
  },
  subCommands: { list, create, update, delete: del },
});
