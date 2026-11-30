import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import save, { MAX_INLINE_BYTES } from "../../src/commands/save.js";
import { VERSION } from "../../src/lib/client.js";

vi.mock("../../src/lib/config.js", () => ({
  requireApiKey: () => "pv_live_test",
  getApiUrl: () => "https://api.test.pixelvault.dev",
}));

const IMAGE = {
  id: "img_1",
  kind: "image",
  url: "https://img.pixelvault.dev/proj_1/img_1.webp",
  visibility: "public",
  mime_type: "image/webp",
  size: 198_694,
  filename: "out-0.webp",
  source_host: "replicate.delivery",
};
const VIDEO = {
  id: "vid_1",
  kind: "video",
  url: "https://img.pixelvault.dev/proj_1/vid_1.mp4",
  poster_url: "https://img.pixelvault.dev/proj_1/vid_1.poster.jpg",
  visibility: "public",
  mime_type: "video/mp4",
  size: 480_870,
  filename: "clip.mp4",
};

function mockFetch(status: number, body: unknown) {
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
  globalThis.fetch = fetchMock as typeof fetch;
  return fetchMock;
}

const run = (args: Record<string, unknown>, sources: string[]) =>
  save.run!({ args: { _: sources, sources: sources[0], json: false, markdown: false, private: false, describe: false, social: false, ...args } } as never);

describe("save command", () => {
  const originalFetch = globalThis.fetch;
  let out = "";
  let err = "";

  beforeEach(() => {
    out = "";
    err = "";
    vi.spyOn(process.stdout, "write").mockImplementation((value) => { out += value; return true; });
    vi.spyOn(process.stderr, "write").mockImplementation((value) => { err += value; return true; });
    vi.spyOn(process, "exit").mockImplementation(((code?: number) => { throw new Error(`exit ${code}`); }) as never);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("sends a link to POST /v1/media with the API's field names and prints only the URL", async () => {
    const fetchMock = mockFetch(201, { data: IMAGE });
    await run({ "delete-after": "7d", meta: "model=flux", "idempotency-key": "run-1" }, ["https://replicate.delivery/xezq/abc/out-0.webp"]);

    expect(out).toBe(`${IMAGE.url}\n`);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.test.pixelvault.dev/v1/media");
    expect(init.headers).toMatchObject({ "Idempotency-Key": "run-1", "X-PixelVault-Client": `pixelvault-cli/${VERSION}` });
    expect(JSON.parse(init.body as string)).toEqual({
      url: "https://replicate.delivery/xezq/abc/out-0.webp",
      visibility: "public",
      expires_in: 604_800,
      metadata: { model: "flux" },
    });
  });

  it("sends a local file as base64 data named after the file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pv-cli-save-"));
    const path = join(dir, "speech.mp3");
    await writeFile(path, Buffer.from("ID3\u0004mp3"));
    const fetchMock = mockFetch(201, { data: { ...IMAGE, kind: "audio" } });
    try {
      await run({}, [path]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string);
    expect(body).toMatchObject({ data: Buffer.from("ID3\u0004mp3").toString("base64"), filename: "speech.mp3" });
    expect(body.url).toBeUndefined();
  });

  it("prints Markdown that GitHub can render: images and video posters link to the share page", async () => {
    mockFetch(201, { data: IMAGE });
    await run({ markdown: true }, ["https://replicate.delivery/xezq/abc/out-0.webp"]);
    mockFetch(201, { data: VIDEO });
    await run({ markdown: true }, ["https://v3.fal.media/files/abc/clip.mp4"]);
    const page = (path: string) =>
      `https://pixelvault.dev/i/${path}?utm_source=share&utm_medium=markdown&utm_campaign=cli`;
    expect(out).toBe(
      `[![out-0.webp](<${IMAGE.url}>)](<${page("proj_1/img_1.webp")}>)\n` +
      `[![clip.mp4](<${VIDEO.poster_url}>)](<${page("proj_1/vid_1.mp4")}>)\n` +
      `▶ [Play clip.mp4](<${page("proj_1/vid_1.mp4")}>) · [MP4](<${VIDEO.url}>)\n`,
    );
  });

  it("refuses to print a URL the API did not confirm as private", async () => {
    mockFetch(201, { data: IMAGE });
    await expect(run({ private: true }, ["https://replicate.delivery/xezq/abc/out-0.webp"])).rejects.toThrow("exit 1");
    expect(out).toBe("");
    expect(err).toContain("did not confirm private");
  });

  it("reports an unsupported format from the API and exits non-zero", async () => {
    mockFetch(415, { error: { code: "unsupported_media_type", message: "PixelVault does not host this format. It is WebM video." } });
    await expect(run({}, ["https://fal.media/files/x/clip.webm"])).rejects.toThrow("exit 1");
    expect(err).toContain("It is WebM video");
  });

  it("rejects a local file over the inline limit before calling the API", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pv-cli-save-"));
    const path = join(dir, "big.wav");
    await writeFile(path, "");
    await truncate(path, MAX_INLINE_BYTES + 1);
    const fetchMock = mockFetch(201, { data: IMAGE });
    try {
      await expect(run({}, [path])).rejects.toThrow("exit 1");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(err).toContain("pixelvault audio upload");
  });

  it("validates flag combinations up front", async () => {
    const fetchMock = mockFetch(201, { data: IMAGE });
    await expect(run({ "link-expires": "1h" }, ["https://a.example/x.png"])).rejects.toThrow("--link-expires only applies with --private");
    await expect(run({ filename: "a.png" }, ["https://a.example/x.png", "https://a.example/y.png"])).rejects.toThrow("--filename");
    await expect(run({ "idempotency-key": "k" }, ["https://a.example/x.png", "https://a.example/y.png"])).rejects.toThrow("--idempotency-key");
    await expect(run({ markdown: true, json: true }, ["https://a.example/x.png"])).rejects.toThrow("pick one");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
