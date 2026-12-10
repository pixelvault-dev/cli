import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/lib/config.js", () => ({
  requireApiKey: () => "pv_live_test",
  getApiUrl: () => "https://api.test.pixelvault.dev",
}));

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

const video = {
  id: "vid_1",
  kind: "video",
  url: "https://img.pixelvault.dev/proj_1/vid_1.mp4",
  poster_url: "https://img.pixelvault.dev/proj_1/vid_1.poster.jpg",
  visibility: "public",
  social_compatible: true,
  compatibility_warnings: [],
};

function fakeApi(body: unknown, status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return Response.json(body, { status });
  }) as unknown as typeof fetch;
  const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  return {
    calls,
    stdout: () => out.mock.calls.map((call) => String(call[0])).join(""),
  };
}

async function run(args: Record<string, unknown> = {}) {
  const { default: command } = await import("../../src/commands/generate-poster.js");
  const runnable = command as unknown as {
    run(context: { args: Record<string, unknown> }): Promise<void>;
  };
  await runnable.run({ args: { id: "vid_1", json: false, ...args } });
}

describe("generate-poster command", () => {
  it("POSTs the poster endpoint and prints only the poster URL", async () => {
    const api = fakeApi({ data: video });

    await run();

    expect(api.calls[0].url).toBe("https://api.test.pixelvault.dev/v1/videos/vid_1/poster");
    expect(api.calls[0].init.method).toBe("POST");
    expect(api.stdout()).toBe("https://img.pixelvault.dev/proj_1/vid_1.poster.jpg\n");
  });

  it("prints the video data object with --json", async () => {
    const api = fakeApi({ data: video });

    await run({ json: true });

    expect(JSON.parse(api.stdout())).toEqual(video);
  });

  it("explains a used-up allowance with used/limit seconds and the reset", async () => {
    fakeApi({
      error: {
        code: "optimization_limit_reached",
        message: "Limit reached",
        used_seconds: 120,
        limit_seconds: 120,
      },
    }, 402);

    const error = await run().catch((caught: Error) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("120 of 120 seconds used");
    expect((error as Error).message).toContain("1st of the month (UTC)");
    expect((error as Error).message).toContain("pixelvault usage");
  });

  it("passes other API errors through", async () => {
    fakeApi({ error: { code: "video_not_found", message: "Video not found." } }, 404);

    await expect(run()).rejects.toMatchObject({
      message: "Video not found.",
      status: 404,
      code: "video_not_found",
    });
  });
});
