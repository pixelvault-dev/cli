import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

// Mock config
vi.mock("../../src/lib/config.js", () => ({
  requireApiKey: () => "pv_live_test",
  getApiUrl: () => "https://api.test.pixelvault.dev",
}));

const testDir = join(tmpdir(), `pixelvault-upload-test-${Date.now()}`);

describe("upload command", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    mkdirSync(testDir, { recursive: true });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    rmSync(testDir, { recursive: true, force: true });
  });

  it("uploads a file and gets back a URL", async () => {
    // Create a test file
    const testFile = join(testDir, "test.png");
    writeFileSync(testFile, Buffer.from("fake-png-data"));

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            id: "img_abc123",
            url: "https://img.pixelvault.dev/proj_123/img_abc123.png",
            mime_type: "image/png",
            size: 14,
            filename: "test.png",
            folder: null,
            created_at: "2026-03-16T00:00:00Z",
          },
        }),
    });

    // Import the upload module and test its core logic
    const { apiRequest } = await import("../../src/lib/client.js");

    const res = await apiRequest<{
      data: { url: string; id: string };
    }>({
      method: "POST",
      path: "/v1/images",
      auth: "pv_live_test",
      formData: new FormData(),
    });

    expect(res.data.url).toBe(
      "https://img.pixelvault.dev/proj_123/img_abc123.png"
    );
    expect(res.data.id).toBe("img_abc123");
  });

  it("uploads every positional file, not just the first", async () => {
    const paths = ["a.jpg", "b.jpg", "c.jpg"].map((name) => {
      const p = join(testDir, name);
      writeFileSync(p, Buffer.from(name));
      return p;
    });

    const fetchMock = vi.fn().mockImplementation(async (_url, init) => {
      const file = (init.body as FormData).get("file") as File;
      return {
        ok: true,
        json: () =>
          Promise.resolve({ data: { id: file.name, url: `https://img.test/${file.name}` } }),
      };
    });
    globalThis.fetch = fetchMock;
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);

    const { runCommand } = await import("citty");
    const { default: upload } = await import("../../src/commands/upload.js");
    await runCommand(upload, { rawArgs: [...paths, "--folder", "test"] });
    const printed = out.mock.calls.map((c) => String(c[0]).trim());
    out.mockRestore();

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(printed).toEqual([
      "https://img.test/a.jpg",
      "https://img.test/b.jpg",
      "https://img.test/c.jpg",
    ]);
  });

  it("imports a public MP4 URL through the video endpoint", async () => {
    const sourceUrl = "https://media.example.com/demo.mp4?token=secret";
    const fetchMock = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      expect(init?.headers).toMatchObject({ "Content-Type": "application/json" });
      expect(JSON.parse(String(init?.body))).toEqual({ url: sourceUrl, visibility: "public" });
      return Response.json({
        data: {
          id: "vid_test",
          kind: "video",
          url: "https://img.test/vid_test.mp4",
          visibility: "public",
          mime_type: "video/mp4",
          size: 16,
          filename: "demo.mp4",
          created_at: "2026-11-15T00:00:00.000Z",
          social_compatible: false,
          compatibility_warnings: [
            { code: "not_fast_start", message: "Move the moov atom before media data." },
          ],
        },
      }, { status: 201 });
    });
    globalThis.fetch = fetchMock as typeof fetch;
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    const { runCommand } = await import("citty");
    const { default: upload } = await import("../../src/commands/upload.js");
    await runCommand(upload, { rawArgs: [sourceUrl] });
    const printed = out.mock.calls.map((call) => String(call[0]).trim());
    out.mockRestore();
    const errors = err.mock.calls.map((call) => String(call[0]).trim());
    err.mockRestore();

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(printed).toEqual(["https://img.test/vid_test.mp4"]);
    expect(errors).toEqual([
      "Video compatibility warning: Move the moov atom before media data.",
    ]);
  });

  it("sends MOV files and --normalize GIFs to the video endpoint, and says what was converted", async () => {
    const mov = join(testDir, "IMG_0042.MOV");
    const gif = join(testDir, "loop.gif");
    writeFileSync(mov, Buffer.from("fake-mov-bytes"));
    writeFileSync(gif, Buffer.from("GIF89a-fake"));
    const requests: { url: string; headers: Record<string, string> }[] = [];
    globalThis.fetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      requests.push({ url: String(url), headers });
      const from = headers["Content-Type"] === "image/gif" ? "gif" : "mov";
      return Response.json({
        data: {
          id: `vid_${from}`,
          kind: "video",
          url: `https://img.test/vid_${from}.mp4`,
          visibility: "public",
          social_compatible: true,
          compatibility_warnings: [],
          normalization: { status: "converted", from, seconds: 7 },
        },
      }, { status: 201 });
    }) as typeof fetch;
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    const { runCommand } = await import("citty");
    const { default: upload } = await import("../../src/commands/upload.js");
    await runCommand(upload, { rawArgs: [mov, gif, "--normalize"] });
    const printed = out.mock.calls.map((call) => String(call[0]).trim());
    const errors = err.mock.calls.map((call) => String(call[0]).trim());
    out.mockRestore();
    err.mockRestore();

    expect(requests.map(({ url, headers }) => [url, headers["Content-Type"], headers["X-PixelVault-Normalize"]])).toEqual([
      ["https://api.test.pixelvault.dev/v1/videos", "video/quicktime", "true"],
      ["https://api.test.pixelvault.dev/v1/videos", "image/gif", "true"],
    ]);
    expect(printed).toEqual(["https://img.test/vid_mov.mp4", "https://img.test/vid_gif.mp4"]);
    expect(errors).toContain("Converted MOV to an H.264/AAC MP4 (7s of video-optimization allowance).");
  });

  it("says on stderr when a video was stored without a poster; --json keeps the poster object", async () => {
    const mp4 = join(testDir, "clip.mp4");
    writeFileSync(mp4, Buffer.from("fake-mp4-bytes"));
    const poster = {
      status: "skipped",
      error: { code: "optimization_limit_reached", message: "Limit reached", used_seconds: 600, limit_seconds: 600 },
    };
    globalThis.fetch = vi.fn(async () => Response.json({
      data: {
        id: "vid_1",
        kind: "video",
        url: "https://img.test/vid_1.mp4",
        visibility: "public",
        social_compatible: true,
        compatibility_warnings: [],
        poster,
      },
    }, { status: 201 })) as typeof fetch;
    const { runCommand } = await import("citty");
    const { default: upload } = await import("../../src/commands/upload.js");

    for (const json of [false, true]) {
      const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
      const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
      await runCommand(upload, { rawArgs: json ? [mp4, "--json"] : [mp4] });
      const printed = out.mock.calls.map((call) => String(call[0])).join("");
      const errors = err.mock.calls.map((call) => String(call[0]).trim());
      out.mockRestore();
      err.mockRestore();
      expect(errors).toContain(
        "No poster frame: this month's video-optimization allowance is used up (see pixelvault usage). The video was uploaded; add a poster later with pixelvault generate-poster vid_1.",
      );
      if (json) expect(JSON.parse(printed).poster).toEqual(poster);
      else expect(printed.trim()).toBe("https://img.test/vid_1.mp4");
    }
  });

  it("keeps a GIF an image upload without --normalize, and refuses --normalize for images", async () => {
    const { localVideoContentType } = await import("../../src/lib/video-upload.js");
    expect(localVideoContentType("loop.gif")).toBeNull();
    expect(localVideoContentType("clip.webm")).toBe("video/webm");

    const png = join(testDir, "shot.png");
    writeFileSync(png, Buffer.from("png"));
    const exit = vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as typeof process.exit);
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const { runCommand } = await import("citty");
    const { default: upload } = await import("../../src/commands/upload.js");
    await expect(runCommand(upload, { rawArgs: [png, "--normalize"] })).rejects.toThrow("exit 1");
    expect(err.mock.calls.map((call) => String(call[0]).trim())).toContain(
      "--normalize only applies to video uploads (MP4, MOV, WebM or GIF files, or video URLs).",
    );
    exit.mockRestore();
    err.mockRestore();
  });

  it("--social uploads, waits, and prints the social-ready URL", async () => {
    const sourceUrl = "https://media.example.com/hevc-demo.mp4";
    const socialUrl = "https://img.test/vid_social.social.mp4";
    const fetchMock = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      expect(JSON.parse(String(init?.body))).toEqual({
        url: sourceUrl,
        visibility: "public",
        social_ready: true,
      });
      return Response.json({
        data: {
          id: "vid_social",
          kind: "video",
          url: "https://img.test/vid_social.mp4",
          original_url: "https://img.test/vid_social.mp4",
          social_ready_url: socialUrl,
          visibility: "public",
          mime_type: "video/mp4",
          size: 16,
          filename: "hevc-demo.mp4",
          created_at: "2026-11-15T00:00:00.000Z",
          width: 1920,
          height: 1080,
          duration_seconds: 12,
          video_codec: "hevc",
          audio_codec: "aac",
          has_audio: true,
          fast_start: false,
          social_compatible: false,
          compatibility_warnings: [
            { code: "video_codec_not_h264", message: "Use H.264 video." },
          ],
          social_optimization: {
            preset: "social",
            status: "complete",
            source: "derived",
            url: socialUrl,
          },
        },
      }, { status: 201 });
    });
    globalThis.fetch = fetchMock as typeof fetch;
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    const { runCommand } = await import("citty");
    const { default: upload } = await import("../../src/commands/upload.js");
    await runCommand(upload, { rawArgs: [sourceUrl, "--social"] });
    const printed = out.mock.calls.map((call) => String(call[0]).trim());
    out.mockRestore();
    const errors = err.mock.calls.map((call) => String(call[0]).trim());
    err.mockRestore();

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(printed).toEqual([socialUrl]);
    expect(errors).toEqual([]);
  });

  it("keeps going past a failed file and exits non-zero", async () => {
    const good = ["a.jpg", "c.jpg"].map((name) => {
      const p = join(testDir, name);
      writeFileSync(p, Buffer.from(name));
      return p;
    });
    const missing = join(testDir, "missing.jpg");

    const fetchMock = vi.fn().mockImplementation(async (_url, init) => {
      const file = (init.body as FormData).get("file") as File;
      return {
        ok: true,
        json: () =>
          Promise.resolve({ data: { id: file.name, url: `https://img.test/${file.name}` } }),
      };
    });
    globalThis.fetch = fetchMock;
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);

    const { runCommand } = await import("citty");
    const { default: upload } = await import("../../src/commands/upload.js");
    await runCommand(upload, { rawArgs: [good[0], missing, good[1]] });
    const printed = out.mock.calls.map((c) => String(c[0]).trim());
    out.mockRestore();
    err.mockRestore();
    const exitCodes = exit.mock.calls.map((c) => c[0]);
    exit.mockRestore();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(printed).toEqual(["https://img.test/a.jpg", "https://img.test/c.jpg"]);
    expect(exitCodes).toEqual([1]);
  });

  it("--optimized prints optimized_url, falling back to url when absent", async () => {
    const names = ["a.png", "b.svg"];
    const paths = names.map((name) => {
      const p = join(testDir, name);
      writeFileSync(p, Buffer.from(name));
      return p;
    });
    globalThis.fetch = vi.fn().mockImplementation(async (_url, init) => {
      const file = (init.body as FormData).get("file") as File;
      const base = `https://img.test/${file.name}`;
      return {
        ok: true,
        json: () =>
          Promise.resolve({
            data: {
              id: file.name,
              url: base,
              ...(file.name.endsWith(".png") ? { optimized_url: `${base}?fmt=auto&q=85` } : {}),
            },
          }),
      };
    });
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);

    const { runCommand } = await import("citty");
    const { default: upload } = await import("../../src/commands/upload.js");
    await runCommand(upload, { rawArgs: [...paths, "--optimized"] });
    const printed = out.mock.calls.map((c) => String(c[0]).trim());
    out.mockRestore();

    expect(printed).toEqual([
      "https://img.test/a.png?fmt=auto&q=85",
      "https://img.test/b.svg",
    ]);
  });
  it("--branded prints the custom-domain URL and falls back to the canonical URL", async () => {
    const names = ["custom.png", "canonical.png"];
    const paths = names.map((name) => {
      const path = join(testDir, name);
      writeFileSync(path, Buffer.from(name));
      return path;
    });
    globalThis.fetch = vi.fn().mockImplementation(async (_url, init) => {
      const file = (init.body as FormData).get("file") as File;
      const canonical = `https://img.test/proj_1/${file.name}`;
      return {
        ok: true,
        json: () => Promise.resolve({
          data: {
            id: file.name,
            url: canonical,
            ...(file.name === "custom.png"
              ? { branded_url: `https://media.example.com/${file.name}` }
              : {}),
          },
        }),
      };
    });
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);

    const { runCommand } = await import("citty");
    const { default: upload } = await import("../../src/commands/upload.js");
    await runCommand(upload, { rawArgs: [...paths, "--branded"] });
    const printed = out.mock.calls.map((call) => String(call[0]).trim());
    out.mockRestore();

    expect(printed).toEqual([
      "https://media.example.com/custom.png",
      "https://img.test/proj_1/canonical.png",
    ]);
  });

  it("--markdown prints one snippet per file: images and MP4 posters link to the share page", async () => {
    const image = join(testDir, "shot.png");
    const doc = join(testDir, "spec.pdf");
    writeFileSync(image, Buffer.from("png"));
    writeFileSync(doc, Buffer.from("pdf"));
    const page = (path: string) =>
      `https://pixelvault.dev/i/${path}?utm_source=share&utm_medium=markdown&utm_campaign=cli`;
    globalThis.fetch = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      if (init?.body instanceof FormData) {
        const file = init.body.get("file") as File;
        const isPng = file.name === "shot.png";
        return Response.json({
          data: {
            id: isPng ? "img_1" : "doc_1",
            url: `https://img.pixelvault.dev/prj_a/${isPng ? "img_1.png" : "doc_1.pdf"}`,
            mime_type: isPng ? "image/png" : "application/pdf",
            size: 3,
            filename: file.name,
            created_at: "2026-11-15T00:00:00.000Z",
          },
        }, { status: 201 });
      }
      return Response.json({
        data: {
          id: "vid_b",
          kind: "video",
          url: "https://img.pixelvault.dev/prj_a/vid_b.mp4",
          original_url: "https://img.pixelvault.dev/prj_a/vid_b.mp4",
          poster_url: "https://img.pixelvault.dev/prj_a/vid_b_poster.jpg",
          visibility: "public",
          mime_type: "video/mp4",
          size: 16,
          filename: "demo.mp4",
          created_at: "2026-11-15T00:00:00.000Z",
          social_compatible: true,
          compatibility_warnings: [],
        },
      }, { status: 201 });
    }) as typeof fetch;
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);

    const { runCommand } = await import("citty");
    const { default: upload } = await import("../../src/commands/upload.js");
    await runCommand(upload, { rawArgs: [image, doc, "https://media.example.com/demo.mp4", "--markdown"] });
    const printed = out.mock.calls.map((call) => String(call[0])).join("");
    out.mockRestore();

    expect(printed).toBe(
      `[![shot.png](<https://img.pixelvault.dev/prj_a/img_1.png>)](<${page("prj_a/img_1.png")}>)\n` +
      "[spec.pdf](<https://img.pixelvault.dev/prj_a/doc_1.pdf>)\n" +
      `[![demo.mp4](<https://img.pixelvault.dev/prj_a/vid_b_poster.jpg>)](<${page("prj_a/vid_b.mp4")}>)\n` +
      `▶ [Play demo.mp4](<${page("prj_a/vid_b.mp4")}>) · [MP4](<https://img.pixelvault.dev/prj_a/vid_b.mp4>)\n`,
    );
  });

  it("--markdown and --json are mutually exclusive", async () => {
    const { default: upload } = await import("../../src/commands/upload.js");
    await expect(
      upload.run!({ args: { _: ["a.png"], files: "a.png", markdown: true, json: true } } as never),
    ).rejects.toThrow("pick one");
  });

});
