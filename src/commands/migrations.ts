import { defineCommand } from "citty";
import { apiRequest } from "../lib/client.js";
import { requireApiKey } from "../lib/config.js";
import { CliError } from "../lib/errors.js";
import { jsonOut, stderr } from "../lib/output.js";

interface MigrationJob {
  id: string;
  status: string;
  [key: string]: unknown;
}

const jsonArg = { type: "boolean", description: "Output the full server data as JSON", default: false } as const;
const idArg = { type: "positional", description: "Migration job ID", required: true } as const;

function auth(): string {
  const key = requireApiKey();
  if (!/^pv_(live|test)_/.test(key)) {
    throw new CliError("Migrations require a secret PixelVault API key (pv_live_ or pv_test_).");
  }
  return key;
}

function jobPath(id: string): string {
  if (!id.trim()) throw new CliError("A migration job ID is required.");
  return `/v1/migrations/${encodeURIComponent(id)}`;
}

function checkArgs(args: { _: string[] }, positional: string | null, flags: string[] = []): void {
  if (args._.length !== (positional ? 1 : 0)) {
    throw new CliError("Unexpected positional arguments. Use --help for this command's syntax.");
  }
  const allowed = ["_", "json", ...(positional ? [positional] : []), ...flags];
  for (const key of Object.keys(args)) {
    if (!allowed.includes(key)) throw new CliError(`Unknown option --${key}. Use --help for this command's syntax.`);
  }
}

function scope(value: string, allowed: readonly string[]): string {
  if (!allowed.includes(value)) throw new CliError(`--scope must be ${allowed.join(" or ")}.`);
  return value;
}

function sourceUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new CliError("The source must be a public HTTPS URL.");
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    throw new CliError("The source must be a public HTTPS URL without embedded credentials.");
  }
  return value;
}

function assetIds(value: string | undefined): string[] {
  if (typeof value !== "string") throw new CliError("--asset-ids must explicitly list 1–200 comma-separated asset IDs.");
  const ids = value.split(",").map((id) => id.trim());
  if (ids.length > 200 || ids.some((id) => !id) || new Set(ids).size !== ids.length) {
    throw new CliError("--asset-ids must contain 1–200 distinct, nonempty asset IDs. No automatic all-selection is supported.");
  }
  return ids;
}

function jobOutput(job: MigrationJob): void {
  jsonOut(job);
  // Quote opaque server IDs so the suggested command remains safe to paste.
  const quotedId = `'${job.id.replaceAll("'", "'\\''")}'`;
  stderr(`Migration ${job.id}: ${job.status}. Inspect results: pixelvault migrations get ${quotedId}`);
  if (job.settling === true) {
    stderr("An in-flight operation is still settling. Keep reading the job until settling=false, even after cancellation; do not retry or treat results as final yet.");
  } else if (job.status === "ready") {
    stderr("Review the assets, then import explicit IDs with --asset-ids and --confirm-rights.");
  } else if (job.status === "completed") {
    stderr(`Completed does not mean every selected asset succeeded. Review asset errors; get replacements with pixelvault migrations prompt ${quotedId}`);
  }
}

const scan = defineCommand({
  meta: { name: "scan", description: "Scan a website for assets without importing them (asynchronous)" },
  args: {
    url: { type: "positional", description: "Public HTTPS website URL", required: true },
    scope: { type: "string", description: "page or site", default: "page" },
    json: jsonArg,
  },
  async run({ args }) {
    checkArgs(args, "url", ["scope"]);
    const body = { url: sourceUrl(args.url), scope: scope(args.scope, ["page", "site"]) };
    const response = await apiRequest<{ data: MigrationJob }>({
      method: "POST", path: "/v1/migrations", auth: auth(), body,
    });
    jobOutput(response.data);
  },
});

const list = defineCommand({
  meta: { name: "list", description: "List migration jobs for the authenticated project" },
  args: { json: jsonArg },
  async run({ args }) {
    checkArgs(args, null);
    const response = await apiRequest<{ data: { jobs: MigrationJob[] } }>({ path: "/v1/migrations", auth: auth() });
    jsonOut(response.data);
  },
});

const get = defineCommand({
  meta: { name: "get", description: "Read job status, discovered assets, selections and full errors without importing" },
  args: { id: idArg, json: jsonArg },
  async run({ args }) {
    checkArgs(args, "id");
    const response = await apiRequest<{ data: MigrationJob }>({ path: jobPath(args.id), auth: auth() });
    jobOutput(response.data);
  },
});

const importAssets = defineCommand({
  meta: { name: "import", description: "Import only explicitly selected assets after confirming your rights (asynchronous)" },
  args: {
    id: idArg,
    "asset-ids": { type: "string", description: "Comma-separated explicit asset IDs (1–200)" },
    "confirm-rights": { type: "boolean", description: "Confirm you have the rights to import these assets", default: false },
    json: jsonArg,
  },
  async run({ args, rawArgs }) {
    checkArgs(args, "id", ["asset-ids", "confirm-rights"]);
    if (args["confirm-rights"] !== true || !rawArgs.includes("--confirm-rights")) {
      throw new CliError("Import requires the literal --confirm-rights flag to confirm you have the rights to these assets.");
    }
    const body = { asset_ids: assetIds(args["asset-ids"]), confirm_rights: true };
    const response = await apiRequest<{ data: MigrationJob }>({
      method: "POST", path: `${jobPath(args.id)}/import`, auth: auth(), body,
    });
    jobOutput(response.data);
  },
});

function jobAction(action: "cancel" | "retry", description: string) {
  return defineCommand({
    meta: { name: action, description },
    args: { id: idArg, json: jsonArg },
    async run({ args }) {
      checkArgs(args, "id");
      const response = await apiRequest<{ data: MigrationJob }>({
        method: "POST", path: `${jobPath(args.id)}/${action}`, auth: auth(),
      });
      jobOutput(response.data);
    },
  });
}

const mapping = defineCommand({
  meta: { name: "mapping", description: "Read all successful source URL aliases and their hosted replacements" },
  args: { id: idArg, json: jsonArg },
  async run({ args }) {
    checkArgs(args, "id");
    const response = await apiRequest<{ data: unknown }>({ path: `${jobPath(args.id)}/mapping`, auth: auth() });
    jsonOut(response.data);
  },
});

const prompt = defineCommand({
  meta: { name: "prompt", description: "Read the server-generated migration handoff prompt; does not import, retry or deploy" },
  args: {
    id: idArg,
    scope: { type: "string", description: "all, imported or unresolved", default: "all" },
    "asset-id": { type: "string", description: "Limit the handoff to one asset ID" },
    json: jsonArg,
  },
  async run({ args }) {
    checkArgs(args, "id", ["scope", "asset-id"]);
    const query = new URLSearchParams({ scope: scope(args.scope, ["all", "imported", "unresolved"]) });
    if (args["asset-id"] !== undefined) {
      if (typeof args["asset-id"] !== "string" || !args["asset-id"].trim()) {
        throw new CliError("--asset-id must specify one nonempty asset ID.");
      }
      query.set("asset_id", args["asset-id"]);
    }
    const response = await apiRequest<{ data: { prompt: string } }>({
      path: `${jobPath(args.id)}/prompt?${query}`, auth: auth(),
    });
    if (args.json) jsonOut(response.data);
    else process.stdout.write(response.data.prompt);
  },
});

export default defineCommand({
  meta: { name: "migrations", description: "Scan, review and selectively import website assets; generate a migration handoff" },
  subCommands: {
    scan, list, get, import: importAssets,
    cancel: jobAction("cancel", "Cancel a migration job without deleting successful imports"),
    retry: jobAction("retry", "Retry failed or unfinished selections, preserving successes (asynchronous)"),
    mapping, prompt,
  },
});
