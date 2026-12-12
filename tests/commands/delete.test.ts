import { afterEach, describe, expect, it, vi } from "vitest";
import deleteCommand from "../../src/commands/delete.js";

vi.mock("../../src/lib/config.js", () => ({
  requireApiKey: () => "pv_live_test",
  getApiUrl: () => "https://api.test.pixelvault.dev",
}));

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

function fakeApi(status = 200, body: unknown = { success: true }) {
  const calls: { url: string; method: string }[] = [];
  globalThis.fetch = vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(url), method: init.method ?? "GET" });
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  return { calls, stdout: () => out.mock.calls.map((c) => String(c[0])).join("") };
}

const run = (id: string) =>
  (deleteCommand as unknown as { run(ctx: { args: Record<string, unknown> }): Promise<void> }).run({ args: { id } });

describe("delete command", () => {
  it.each([
    ["img_abc123", "/v1/images/img_abc123"],
    ["vid_abc123", "/v1/videos/vid_abc123"],
    ["aud_abc123", "/v1/audio/aud_abc123"],
  ])("deletes %s through %s and prints nothing", async (id, path) => {
    const api = fakeApi();
    await run(id);
    expect(api.calls).toEqual([{ url: `https://api.test.pixelvault.dev${path}`, method: "DELETE" }]);
    expect(api.stdout()).toBe("");
  });

  it("surfaces the API's not-found error for a video", async () => {
    fakeApi(404, { error: { code: "video_not_found", message: "Video not found." } });
    await expect(run("vid_missing")).rejects.toThrow("Video not found.");
  });
});
