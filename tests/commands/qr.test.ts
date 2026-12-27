import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

vi.mock("../../src/lib/config.js", () => ({
  requireApiKey: () => "pv_live_test",
  getApiUrl: () => "https://api.test.pixelvault.dev",
}));

// Imported after vi.mock so the command picks up the mocked config.
const { default: qr, parseQrSvg, renderQr } = await import("../../src/commands/qr.js");
type Cmd = { run?: (ctx: { args: Record<string, unknown> }) => unknown };
const run = (args: Record<string, unknown>) =>
  (qr as Cmd).run?.({ args: { share: false, json: false, ...args } });

const API = "https://api.test.pixelvault.dev";
const FILE_URL = "https://img.pixelvault.dev/proj_1/img_1.png";
// A 3×3 grid in a 5-module viewBox: dark at (1,1), (3,1) and (2,3).
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 5 5" shape-rendering="crispEdges"><rect width="5" height="5" fill="#ffffff"/><path d="M1 1h1v1h-1zM3 1h1v1h-1zM2 3h1v1h-1z" fill="#000000"/></svg>';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

function mockFetch(make: () => Response) {
  const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(make()));
  globalThis.fetch = fetchMock as typeof fetch;
  return fetchMock;
}

function raw(body: BodyInit, type: string, headers: Record<string, string> = {}) {
  return mockFetch(
    () =>
      new Response(body, {
        status: 200,
        headers: { "Content-Type": type, "X-PixelVault-QR-URL": FILE_URL, ...headers },
      }),
  );
}

function apiError(status: number, code: string, message: string) {
  return mockFetch(
    () =>
      new Response(JSON.stringify({ error: { code, message } }), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
  );
}

const calledUrl = (fetchMock: Mock) => fetchMock.mock.calls[0][0] as string;

describe("qr command", () => {
  const originalFetch = globalThis.fetch;
  const originalIsTTY = process.stdout.isTTY;
  let out = "";
  let err = "";
  let dir = "";

  beforeEach(() => {
    out = "";
    err = "";
    dir = mkdtempSync(join(tmpdir(), "pv-qr-"));
    process.stdout.isTTY = false;
    vi.spyOn(process.stdout, "write").mockImplementation((value) => {
      out += value;
      return true;
    });
    vi.spyOn(process.stderr, "write").mockImplementation((value) => {
      err += value;
      return true;
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    process.stdout.isTTY = originalIsTTY;
    rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("routes by id prefix and prints only the URL when stdout is not a terminal", async () => {
    let fetchMock = raw(SVG, "image/svg+xml");
    await run({ id: "img_1" });
    expect(calledUrl(fetchMock)).toBe(`${API}/v1/images/img_1/qr?format=svg`);
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer pv_live_test");
    expect(out).toBe(`${FILE_URL}\n`);
    expect(err).toContain("pixelvault qr img_1 -o qr.png");

    fetchMock = raw(SVG, "image/svg+xml");
    await run({ id: "vid_1", share: true });
    expect(calledUrl(fetchMock)).toBe(`${API}/v1/videos/vid_1/qr?format=svg&target=share`);
    expect(err).toContain("pixelvault qr vid_1 --share -o qr.png");

    fetchMock = raw(SVG, "image/svg+xml");
    await run({ id: "aud_1" });
    expect(calledUrl(fetchMock)).toBe(`${API}/v1/audio/aud_1/qr?format=svg`);
  });

  it("draws the code in the terminal when stdout is a TTY", async () => {
    process.stdout.isTTY = true;
    raw(SVG, "image/svg+xml");
    await run({ id: "img_1" });
    expect(out.startsWith(`${FILE_URL}\n`)).toBe(true);
    expect(out).toContain(renderQr(parseQrSvg(SVG)!));
    expect(err).toContain("Scan it from the screen");
  });

  it("saves a PNG with -o, sending size and target", async () => {
    const fetchMock = raw(PNG, "image/png");
    const output = join(dir, "qr.png");
    await run({ id: "img_1", output, size: "2048", share: true });
    expect(calledUrl(fetchMock)).toBe(`${API}/v1/images/img_1/qr?format=png&target=share&size=2048`);
    expect(new Uint8Array(readFileSync(output))).toEqual(PNG);
    expect(out).toBe(`${FILE_URL}\n`);
    expect(err).toContain(`Saved ${output} (opens ${FILE_URL})`);
  });

  it("saves an SVG by extension and drops --size, which only applies to PNG", async () => {
    const fetchMock = raw(SVG, "image/svg+xml");
    const output = join(dir, "code.SVG");
    await run({ id: "img_1", output, size: "512" });
    expect(calledUrl(fetchMock)).toBe(`${API}/v1/images/img_1/qr?format=svg`);
    expect(readFileSync(output, "utf8")).toBe(SVG);
    expect(err).toContain("--size applies to PNG only");
  });

  it("uses --format for an output without a known extension, defaulting to PNG", async () => {
    let fetchMock = raw(SVG, "image/svg+xml");
    await run({ id: "img_1", output: join(dir, "code"), format: "svg" });
    expect(calledUrl(fetchMock)).toBe(`${API}/v1/images/img_1/qr?format=svg`);

    fetchMock = raw(PNG, "image/png");
    await run({ id: "img_1", output: join(dir, "code.out") });
    expect(calledUrl(fetchMock)).toBe(`${API}/v1/images/img_1/qr?format=png`);
  });

  it("rejects bad flag combinations before calling the API", async () => {
    const fetchMock = raw(PNG, "image/png");
    await expect(run({ id: "img_1", output: join(dir, "qr.png"), format: "svg" })).rejects.toThrow(
      "is a .png file but --format is svg",
    );
    await expect(run({ id: "img_1", format: "png" })).rejects.toThrow("add -o qr.png");
    await expect(run({ id: "img_1", output: join(dir, "qr"), format: "jpg" })).rejects.toThrow('Invalid --format "jpg"');
    for (const size of ["127", "4097", "1e3", "abc"]) {
      await expect(run({ id: "img_1", output: join(dir, "qr.png"), size })).rejects.toThrow("from 128 to 4096");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("prints the API data with --json, and writes the file from it with -o", async () => {
    const data = {
      id: "img_1",
      kind: "image",
      target: "file",
      url: FILE_URL,
      expires_at: null,
      size: 1024,
      svg: SVG,
      png_base64: Buffer.from(PNG).toString("base64"),
    };
    let fetchMock = mockFetch(() => Response.json({ data }));
    await run({ id: "img_1", json: true });
    expect(calledUrl(fetchMock)).toBe(`${API}/v1/images/img_1/qr?format=json`);
    expect(JSON.parse(out)).toEqual(data);

    out = "";
    fetchMock = mockFetch(() => Response.json({ data }));
    const output = join(dir, "qr.png");
    await run({ id: "img_1", json: true, output, size: "256" });
    expect(calledUrl(fetchMock)).toBe(`${API}/v1/images/img_1/qr?format=json&size=256`);
    expect(new Uint8Array(readFileSync(output))).toEqual(PNG);
    expect(JSON.parse(out)).toEqual({ ...data, output });
  });

  it("warns that a temporary file's code stops working when it expires", async () => {
    raw(PNG, "image/png", { "X-PixelVault-Expires-At": "2026-12-12T10:00:00Z" });
    await run({ id: "img_1", output: join(dir, "qr.png") });
    expect(err).toContain("expires at 2026-12-12T10:00:00Z, and the QR code stops working then");

    err = "";
    mockFetch(() =>
      Response.json({
        data: { id: "aud_1", kind: "audio", target: "file", url: FILE_URL, expires_at: "2026-12-13T00:00:00Z", size: 1024, svg: SVG, png_base64: "" },
      }),
    );
    await run({ id: "aud_1", json: true });
    expect(err).toContain("expires at 2026-12-13T00:00:00Z");
  });

  it("explains API errors with the next CLI step", async () => {
    apiError(409, "qr_private_media", "This file is private.");
    await expect(run({ id: "img_1" })).rejects.toThrow(
      "This file is private. Make it public (`pixelvault visibility img_1 public`)",
    );
    apiError(409, "qr_private_media", "This file is private.");
    await expect(run({ id: "vid_1" })).rejects.toThrow("`pixelvault share-link create vid_1`");
    apiError(400, "qr_share_page_unavailable", "PDFs have no share page.");
    await expect(run({ id: "img_pdf", share: true })).rejects.toThrow("Drop --share");
    apiError(404, "video_not_found", "Video not found.");
    await expect(run({ id: "vid_missing" })).rejects.toMatchObject({
      message: "Video not found.",
      status: 404,
      code: "video_not_found",
    });
  });

  describe("parseQrSvg / renderQr", () => {
    it("reads the module grid and draws two rows per line in black on white", () => {
      const grid = parseQrSvg(SVG)!;
      expect(grid.length).toBe(5);
      expect(grid[1][1] && grid[1][3] && grid[3][2]).toBe(true);
      expect(grid.flat().filter(Boolean).length).toBe(3);
      const lines = renderQr(grid).split("\n");
      expect(lines).toHaveLength(3);
      // eslint-disable-next-line no-control-regex
      const plain = lines.map((line) => line.replace(/\x1b\[[0-9;]*m/g, ""));
      expect(plain).toEqual([" ▄ ▄ ", "  ▄  ", "     "]);
      expect(renderQr([[true, false, true], [true, false, false], [false, false, false]])).toContain("█ ▀");
      expect(lines[0].startsWith("\x1b[30;107m")).toBe(true);
    });

    it("returns null for markup in any other form", () => {
      expect(parseQrSvg(SVG.replace("M1 1h1v1h-1z", "M1 1h2v1h-2z"))).toBeNull();
      expect(parseQrSvg(SVG.replace('viewBox="0 0 5 5"', 'viewBox="0 0 5 6"'))).toBeNull();
      expect(parseQrSvg(SVG.replace("M3 1h1v1h-1z", "M5 1h1v1h-1z"))).toBeNull();
      expect(parseQrSvg("<svg></svg>")).toBeNull();
    });
  });
});
