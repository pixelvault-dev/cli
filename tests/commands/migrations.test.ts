import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCommand } from "citty";
import type { ApiRequestError } from "../../src/lib/client.js";
import { requireApiKey } from "../../src/lib/config.js";
import migrations from "../../src/commands/migrations.js";

vi.mock("../../src/lib/config.js", () => ({
  requireApiKey: vi.fn(() => "pv_live_test"),
  getApiUrl: () => "https://api.test.pixelvault.dev",
}));

const asset = {
  id: "asset_one", source_url: "https://old.example/a.png",
  source_urls: ["https://old.example/a.png", "https://old.example/alias.png"],
  filename: "a.png", provider: "other", pages: ["https://example.com"],
  size_bytes: 42, status: "imported", selected: true, error: null,
  url: "https://img.pixelvault.dev/proj_one/img_one.png", image_id: "img_one",
};
const failed = { ...asset, id: "asset_two", status: "failed", error: "Source returned HTTP 403", url: null, image_id: null };
const job = { id: "mig_one", project_id: "proj_one", website_url: "https://example.com", status: "completed", assets: [asset, failed] };
const handoff = {
  job_id: job.id, project_id: job.project_id, website_url: job.website_url,
  job_status: job.status, scope: "all", asset_id: null, generated_at: "2026-12-09T12:00:00Z",
  counts: { imported: 1, unresolved: 1 },
  replacements: [{ asset_id: asset.id, filename: asset.filename, image_id: asset.image_id, url: asset.url, source_urls: asset.source_urls, pages: asset.pages }],
  unresolved: [{ asset_id: failed.id, filename: failed.filename, status: failed.status, source_urls: failed.source_urls, pages: failed.pages, error: failed.error, selected: true }],
  warnings: ["One selected asset failed."], prompt: "# Server-authored handoff\n\nReplace only verified URLs.\nKeep this exact trailing space: ",
};
const run = (...rawArgs: string[]) => runCommand(migrations, { rawArgs });

function respond(data: unknown, status = 200) {
  return vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ data }), { status }));
}

// Exercise citty's real argument parser: boolean strings and repeated flags must
// not accidentally become consent or silently change the import selection.
describe("migrations commands", () => {
  let out = "";
  let err = "";
  beforeEach(() => {
    out = "";
    err = "";
    vi.mocked(requireApiKey).mockReturnValue("pv_live_test");
    vi.spyOn(process.stdout, "write").mockImplementation((value) => { out += value; return true; });
    vi.spyOn(process.stderr, "write").mockImplementation((value) => { err += value; return true; });
  });
  afterEach(() => vi.restoreAllMocks());

  it.each([[], ["--scope", "site", "--json"]])("scans once and returns the pending identity with a next command: %j", async (...flags) => {
    const pending = { ...job, status: "scanning", assets: [] };
    const request = respond(pending, 202);
    await run("scan", job.website_url, ...flags);
    expect(JSON.parse(out)).toEqual(pending);
    expect(err).toContain("scanning");
    expect(err).toContain("pixelvault migrations get 'mig_one'");
    expect(request).toHaveBeenCalledExactlyOnceWith("https://api.test.pixelvault.dev/v1/migrations", expect.objectContaining({
      method: "POST", body: JSON.stringify({ url: job.website_url, scope: flags.length ? "site" : "page" }),
      headers: expect.objectContaining({ Authorization: "Bearer pv_live_test" }),
    }));
  });

  it.each([
    ["scan", "http://example.com"], ["scan", "not-a-url"],
    ["scan", "https://user:password@example.com"], ["scan", "file:///tmp/photo"],
    ["scan", "https://example.com", "--scope", "all"],
    ["scan", "https://example.com", "--scope", "page", "--scope", "site"],
    ["prompt", "mig_one", "--scope", "page"],
    ["prompt", "mig_one", "--asset-id", ""],
    ["prompt", "mig_one", "--asset-id", "one", "--asset-id", "two"],
    ["import", "mig_one", "--asset-ids", "asset_one"],
    ["import", "mig_one", "--asset-ids", "asset_one", "--no-confirm-rights"],
    ["import", "mig_one", "--asset-ids", "asset_one", "--confirm-rights=false"],
    ["import", "mig_one", "--asset-ids", "asset_one", "--confirm-rights", "false"],
    ["import", "mig_one", "--asset-ids", "asset_one", "--confirm-rights=true"],
    ["import", "mig_one", "--asset-ids", "asset_one", "--confirm-rights", "--no-confirm-rights"],
    ["import", "mig_one", "--confirm-rights"],
    ["import", "mig_one", "--asset-ids", "", "--confirm-rights"],
    ["import", "mig_one", "--asset-ids", "one,,two", "--confirm-rights"],
    ["import", "mig_one", "--asset-ids", "one,one", "--confirm-rights"],
    ["import", "mig_one", "--asset-ids", "one", "--asset-ids", "two", "--confirm-rights"],
    ["import", "mig_one", "--all", "--confirm-rights"],
    ["import", "mig_one", "--asset-ids", Array.from({ length: 201 }, (_, i) => `asset_${i}`).join(","), "--confirm-rights"],
    ["retry", "mig_one", "--asset-ids", "asset_two"],
    ["retry", "mig_one", "--url", "https://another.example"],
    ["cancel", "mig_one", "extra"], ["get", " "],
  ])("rejects invalid input without making any request: %j", async (...args) => {
    const request = respond(job);
    await expect(run(...args)).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
    expect(out).toBe("");
  });

  it.each([
    ["scan", "https://example.com"], ["list"], ["get", "mig_one"],
    ["import", "mig_one", "--asset-ids", "asset_one", "--confirm-rights"],
    ["cancel", "mig_one"], ["retry", "mig_one"], ["mapping", "mig_one"], ["prompt", "mig_one"],
  ])("requires authentication for %j", async (...args) => {
    const request = respond(job);
    vi.mocked(requireApiKey).mockImplementationOnce(() => { throw new Error("Not authenticated. Run `pixelvault login`."); });
    await expect(run(...args)).rejects.toThrow("Not authenticated");
    expect(request).not.toHaveBeenCalled();
  });

  it("rejects publishable credentials before requesting project data", async () => {
    vi.mocked(requireApiKey).mockReturnValueOnce("pv_pub_test");
    const request = respond(job);
    await expect(run("list")).rejects.toThrow("secret PixelVault API key");
    expect(request).not.toHaveBeenCalled();
  });

  it("imports exactly the explicit IDs with literal consent and does not poll", async () => {
    const pending = { ...job, status: "importing" };
    const request = respond(pending, 202);
    await run("import", "mig_one", "--asset-ids", "asset_one, asset_two", "--confirm-rights", "--json");
    expect(request).toHaveBeenCalledExactlyOnceWith("https://api.test.pixelvault.dev/v1/migrations/mig_one/import", expect.objectContaining({
      method: "POST", body: JSON.stringify({ asset_ids: ["asset_one", "asset_two"], confirm_rights: true }),
    }));
    expect(JSON.parse(out)).toEqual(pending);
    expect(err).toContain("importing");
    expect(err).toContain("pixelvault migrations get");
  });

  it("accepts the 200-asset boundary using a test secret key", async () => {
    vi.mocked(requireApiKey).mockReturnValueOnce("pv_test_example");
    const ids = Array.from({ length: 200 }, (_, i) => `asset_${i}`);
    const request = respond({ ...job, status: "importing" }, 202);
    await run("import", "mig_one", "--asset-ids", ids.join(","), "--confirm-rights");
    expect(JSON.parse(request.mock.calls[0][1]!.body as string)).toEqual({ asset_ids: ids, confirm_rights: true });
    expect(request.mock.calls[0][1]!.headers).toMatchObject({ Authorization: "Bearer pv_test_example" });
  });

  it("lists complete job data without truncating errors", async () => {
    const request = respond({ jobs: [job] });
    await run("list", "--json");
    expect(JSON.parse(out)).toEqual({ jobs: [job] });
    expect(request).toHaveBeenCalledExactlyOnceWith("https://api.test.pixelvault.dev/v1/migrations", expect.objectContaining({ method: "GET" }));
  });

  it.each([false, true])("gets all results and failures without importing (JSON flag %s)", async (json) => {
    const request = respond(job);
    await run("get", job.id, ...(json ? ["--json"] : []));
    expect(JSON.parse(out)).toEqual(job);
    expect(err).toContain("Completed does not mean every selected asset succeeded");
    expect(request).toHaveBeenCalledExactlyOnceWith("https://api.test.pixelvault.dev/v1/migrations/mig_one", expect.objectContaining({ method: "GET", body: undefined }));
  });

  it.each(["cancel", "retry"])("%s sends only one action with no new selection or import", async (action) => {
    const state = { ...job, status: action === "cancel" ? "cancelled" : "importing" };
    const request = respond(state);
    await run(action, job.id, "--json");
    expect(request).toHaveBeenCalledExactlyOnceWith(`https://api.test.pixelvault.dev/v1/migrations/mig_one/${action}`, expect.objectContaining({ method: "POST", body: undefined }));
    expect(JSON.parse(out)).toEqual(state);
    expect(err).toContain(state.status);
    expect(err).toContain("pixelvault migrations get");
  });

  it("keeps cancellation settlement visible without issuing another mutation", async () => {
    const state = { ...job, status: "cancelled", settling: true };
    const request = respond(state);
    await run("cancel", job.id);
    expect(JSON.parse(out)).toEqual(state);
    expect(err).toContain("until settling=false");
    expect(err).toContain("do not retry");
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("returns every successful mapping alias unchanged", async () => {
    const mapping = { job_id: job.id, project_id: job.project_id, website_url: job.website_url, items: asset.source_urls.map((source_url) => ({ source_url, url: asset.url, id: asset.image_id, filename: asset.filename })) };
    const request = respond(mapping);
    await run("mapping", job.id);
    expect(JSON.parse(out)).toEqual(mapping);
    expect(request).toHaveBeenCalledExactlyOnceWith("https://api.test.pixelvault.dev/v1/migrations/mig_one/mapping", expect.objectContaining({ method: "GET" }));
  });

  it.each(["get", "import", "cancel", "retry", "mapping", "prompt"])("encodes the entire opaque job ID for %s", async (command) => {
    const request = respond(command === "prompt" ? handoff : job);
    await run(command, "mig/one?x=#' two", ...(command === "import" ? ["--asset-ids", "asset_one", "--confirm-rights"] : []));
    const suffix = command === "get" ? "" : command === "prompt" ? "/prompt?scope=all" : `/${command}`;
    expect(request.mock.calls[0][0]).toBe(`https://api.test.pixelvault.dev/v1/migrations/${encodeURIComponent("mig/one?x=#' two")}${suffix}`);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("prints only the server prompt verbatim, without a new trailing newline", async () => {
    const request = respond(handoff);
    await run("prompt", job.id);
    expect(out).toBe(handoff.prompt);
    expect(err).toBe("");
    expect(request).toHaveBeenCalledExactlyOnceWith("https://api.test.pixelvault.dev/v1/migrations/mig_one/prompt?scope=all", expect.objectContaining({ method: "GET", body: undefined }));
  });

  it.each(["all", "imported", "unresolved"])("returns structured prompt details with scope %s and an encoded asset filter", async (scope) => {
    const data = { ...handoff, scope, asset_id: "asset/one?x=& two" };
    const request = respond(data);
    await run("prompt", job.id, "--scope", scope, "--asset-id", data.asset_id, "--json");
    expect(JSON.parse(out)).toEqual(data);
    expect(err).toBe("");
    const url = new URL(request.mock.calls[0][0] as string);
    expect(url.searchParams.get("scope")).toBe(scope);
    expect(url.searchParams.getAll("asset_id")).toEqual([data.asset_id]);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["get", 404, "migration_not_found"], ["prompt", 400, "invalid_migration"],
    ["mapping", 403, "forbidden"], ["retry", 409, "invalid_migration"],
  ])("preserves API errors for %s without printing successful output or retrying", async (command, status, code) => {
    const request = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ error: { code, message: "Detailed server failure" } }), { status, headers: { "Retry-After": "12" } }));
    await expect(run(command, job.id, "--json")).rejects.toMatchObject({ name: "ApiError", message: "Detailed server failure", status, code, retryAfter: "12" } satisfies Partial<ApiRequestError>);
    expect(out).toBe("");
    expect(err).toBe("");
    expect(request).toHaveBeenCalledTimes(1);
  });
});
