import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { VideoData, VideoEnrichmentStatus } from "../../src/lib/video-upload.js";

vi.mock("../../src/lib/config.js", () => ({
  requireApiKey: () => "pv_live_test",
  getApiUrl: () => "https://api.test.pixelvault.dev",
}));

const originalFetch = globalThis.fetch;
const temporaryDirectories: string[] = [];

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

const MARKDOWN = "# bug.mp4\n\n## Transcript\n\n[0:02] The button does nothing.\n";
const DIGEST = {
  id: "vid_1",
  markdown: MARKDOWN,
  duration_seconds: 12,
  language: "en",
  transcript_segments: 1,
  storyboard_sheets: 1,
};

interface FakeResponse {
  status?: number;
  body: unknown;
}

function fakeApi(responses: FakeResponse[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    const response = responses.shift();
    if (!response) throw new Error("Unexpected API request");
    return new Response(JSON.stringify(response.body), {
      status: response.status ?? 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  return {
    calls,
    stdout: () => out.mock.calls.map((call) => String(call[0])).join(""),
    stderr: () => err.mock.calls.map((call) => String(call[0])).join(""),
  };
}

type Runnable = { run(context: { args: Record<string, unknown> }): Promise<void> };

async function runDigest(args: Record<string, unknown>) {
  const { default: command } = await import("../../src/commands/digest.js");
  await (command as unknown as Runnable).run({ args: { id: "vid_1", json: false, ...args } });
}

async function runEnrich(args: Record<string, unknown>) {
  const { default: command } = await import("../../src/commands/enrich-video.js");
  await (command as unknown as Runnable).run({
    args: { source: "vid_1", private: false, wait: true, timeout: "600", json: false, digest: false, ...args },
  });
}

function video(status: VideoEnrichmentStatus): VideoData {
  return {
    id: "vid_1",
    kind: "video",
    url: "https://img.pixelvault.dev/proj_1/vid_1.mp4",
    original_url: "https://img.pixelvault.dev/proj_1/vid_1.mp4",
    visibility: "public",
    mime_type: "video/mp4",
    size: 1_000,
    filename: "bug.mp4",
    created_at: "2026-12-11T10:00:00.000Z",
    width: 640,
    height: 360,
    duration_seconds: 12,
    video_codec: "h264",
    audio_codec: "aac",
    has_audio: true,
    fast_start: true,
    social_compatible: true,
    compatibility_warnings: [],
    social_optimization: { preset: "social", status: "not_requested" },
    enrichment: { job_id: "ven_1", status },
  };
}

describe("digest command", () => {
  it("prints the digest Markdown from GET /v1/videos/{id}/digest", async () => {
    const api = fakeApi([{ body: { data: DIGEST } }]);
    await runDigest({});
    expect(api.calls[0].url).toBe("https://api.test.pixelvault.dev/v1/videos/vid_1/digest");
    expect(api.calls[0].init.method ?? "GET").toBe("GET");
    expect(api.stdout()).toContain("[0:02] The button does nothing.");
  });

  it("saves the Markdown with -o and returns the API JSON with --json", async () => {
    const directory = mkdtempSync(join(tmpdir(), "pixelvault-digest-"));
    temporaryDirectories.push(directory);
    const file = join(directory, "bug.md");
    const api = fakeApi([{ body: { data: DIGEST } }]);
    await runDigest({ output: file, json: true });
    expect(readFileSync(file, "utf8")).toBe(MARKDOWN);
    expect(JSON.parse(api.stdout())).toMatchObject({ id: "vid_1", transcript_segments: 1, output: file });
  });

  it("turns enrichment_not_ready into the command that fixes it", async () => {
    fakeApi([{ status: 409, body: { error: { code: "enrichment_not_ready", message: "This video has no completed enrichment." } } }]);
    await expect(runDigest({})).rejects.toThrow("pixelvault enrich-video vid_1 --digest");
  });

  it("rejects anything but a video ID before calling the API", async () => {
    const api = fakeApi([]);
    await expect(runDigest({ id: "img_1" })).rejects.toThrow("vid_");
    expect(api.calls).toHaveLength(0);
  });
});

describe("enrich-video --digest", () => {
  it("prints the digest instead of artifact URLs once the job is complete", async () => {
    const api = fakeApi([{ body: { data: video("complete") } }, { body: { data: DIGEST } }]);
    await runEnrich({ digest: true });
    expect(api.calls[1].url).toBe("https://api.test.pixelvault.dev/v1/videos/vid_1/digest");
    expect(api.stdout()).toBe(`${MARKDOWN}\n`);
  });

  it("includes the digest in --json output", async () => {
    const api = fakeApi([{ body: { data: video("complete") } }, { body: { data: DIGEST } }]);
    await runEnrich({ digest: true, json: true });
    expect(JSON.parse(api.stdout())).toMatchObject({ state: "complete", digest: { markdown: MARKDOWN } });
  });

  it("skips the digest when the job failed and still exits with the failure", async () => {
    const failed = video("failed");
    failed.enrichment.error = { code: "enrichment_failed", message: "Transcription failed." };
    const api = fakeApi([{ body: { data: failed } }]);
    await expect(runEnrich({ digest: true })).rejects.toThrow("Transcription failed.");
    expect(api.calls).toHaveLength(1);
  });

  it("refuses --digest with --no-wait", async () => {
    const api = fakeApi([]);
    await expect(runEnrich({ digest: true, wait: false })).rejects.toThrow("--no-wait");
    expect(api.calls).toHaveLength(0);
  });
});
