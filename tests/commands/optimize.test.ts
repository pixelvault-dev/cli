import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, symlinkSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCommand } from "citty";
import sharp from "sharp";
import { CliError } from "../../src/lib/errors.js";
import optimizeCmd, {
  collectItems,
  planOutput,
  assertSafePlans,
  writeAtomic,
  outputExt,
  parsePositiveInt,
  remoteOutputFormat,
  sniffFormat,
  type Mode,
} from "../../src/commands/optimize.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pv-optimize-"));
  process.exitCode = undefined;
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  process.exitCode = undefined;
  vi.restoreAllMocks();
});

const beside: Mode = { inPlace: false, writeBeside: true };

async function noisyJpeg(width = 900, height = 700): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 7 + ((i * 2654435761) >>> 24)) & 255;
  return sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 100 }).toBuffer();
}

/** Run the real command, capturing stdout/stderr. */
async function run(rawArgs: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const outSpy = vi.spyOn(process.stdout, "write").mockImplementation((c: any) => (out.push(String(c)), true));
  const errSpy = vi.spyOn(process.stderr, "write").mockImplementation((c: any) => (err.push(String(c)), true));
  let thrown: unknown;
  try {
    await runCommand(optimizeCmd, { rawArgs });
  } catch (e) {
    thrown = e;
  }
  outSpy.mockRestore();
  errSpy.mockRestore();
  return { out: out.join(""), err: err.join(""), thrown, exitCode: process.exitCode };
}

describe("collectItems", () => {
  beforeEach(() => {
    mkdirSync(join(dir, "shots", "nested"), { recursive: true });
    writeFileSync(join(dir, "a.png"), "x");
    writeFileSync(join(dir, "shots", "b.jpg"), "x");
    writeFileSync(join(dir, "shots", "nested", "c.webp"), "x");
    writeFileSync(join(dir, "shots", "notes.txt"), "x");
    writeFileSync(join(dir, "shots", ".hidden.png"), "x");
    writeFileSync(join(dir, "shots", "b.optimized.jpg"), "x");
  });

  it("returns plain files as given", () => {
    expect(collectItems([join(dir, "a.png")], false)).toEqual([{ file: join(dir, "a.png"), root: null }]);
  });
  it("refuses a directory without --recursive", () => {
    expect(() => collectItems([join(dir, "shots")], false)).toThrow(CliError);
  });
  it("walks recursively: supported types only, no dotfiles, no previous .optimized outputs", () => {
    const files = collectItems([join(dir, "shots")], true).map((i) => i.file);
    expect(files).toEqual([join(dir, "shots", "b.jpg"), join(dir, "shots", "nested", "c.webp")]);
  });
  it("does not follow symlinks (no cycles, no escaping the root)", () => {
    symlinkSync(join(dir, "shots"), join(dir, "shots", "loop"));
    mkdirSync(join(dir, "outside"));
    writeFileSync(join(dir, "outside", "secret.png"), "x");
    symlinkSync(join(dir, "outside"), join(dir, "shots", "link-out"));
    const files = collectItems([join(dir, "shots")], true).map((i) => i.file);
    expect(files).toEqual([join(dir, "shots", "b.jpg"), join(dir, "shots", "nested", "c.webp")]);
  });
  it("skips the --out-dir tree when it is nested inside the input", () => {
    mkdirSync(join(dir, "shots", "out"));
    writeFileSync(join(dir, "shots", "out", "old.png"), "x");
    const files = collectItems([join(dir, "shots")], true, join(dir, "shots", "out")).map((i) => i.file);
    expect(files).not.toContain(join(dir, "shots", "out", "old.png"));
  });
  it("errors clearly on a missing path", () => {
    expect(() => collectItems([join(dir, "nope.png")], false)).toThrow(/No such file/);
  });
});

describe("planOutput", () => {
  it("writes name.optimized.ext beside the input by default", () => {
    expect(planOutput({ file: "/p/a.png", root: null }, "webp", beside).optimized).toBe("/p/a.optimized.webp");
  });
  it("mirrors subfolders under --out-dir and plans a copy of the original", () => {
    const plan = planOutput({ file: "/p/shots/nested/c.png", root: "/p/shots" }, "webp", { outDir: "/out", inPlace: false, writeBeside: true });
    expect(plan.optimized).toBe("/out/nested/c.webp");
    expect(plan.kept).toBe("/out/nested/c.png");
  });
  it("--in-place targets the exact original path (.jpeg stays .jpeg)", () => {
    expect(planOutput({ file: "/p/photo.jpeg", root: null }, "keep", { inPlace: true, writeBeside: true }).optimized).toBe("/p/photo.jpeg");
  });
  it("writes nothing locally when hosting without --out-dir/--in-place", () => {
    expect(planOutput({ file: "/p/a.png", root: null }, "keep", { inPlace: false, writeBeside: false }).optimized).toBeNull();
  });
  it("keep preserves the input's extension spelling", () => {
    expect(outputExt({ file: "/p/PHOTO.JPG", root: null }, "keep")).toBe("JPG");
    expect(outputExt({ file: "/p/a.png", root: null }, "jpg")).toBe("jpg");
  });
});

describe("assertSafePlans", () => {
  const plans = (files: string[], format: any, mode: Mode) => files.map((f) => planOutput({ file: f, root: null }, format, mode));

  it("rejects two inputs that map to one output (a.png + a.jpg -> webp)", () => {
    expect(() => assertSafePlans(plans(["/p/a.png", "/p/a.jpg"], "webp", beside), beside)).toThrow(/would both be written/);
  });
  it("rejects inputs from different dirs colliding under --out-dir", () => {
    const m: Mode = { outDir: "/out", inPlace: false, writeBeside: true };
    expect(() => assertSafePlans(plans(["/a/x.png", "/b/x.png"], "keep", m), m)).toThrow(/would both be written/);
  });
  it("rejects an output that would overwrite its own input (--out-dir == input dir)", () => {
    const m: Mode = { outDir: "/p", inPlace: false, writeBeside: true };
    expect(() => assertSafePlans(plans(["/p/a.png"], "keep", m), m)).toThrow(/overwrite the original/);
  });
  it("rejects an output that is another input", () => {
    // a.png -> a.optimized.png, which is also being passed in as an input
    expect(() => assertSafePlans(plans(["/p/a.png", "/p/a.optimized.png"], "keep", beside), beside)).toThrow(/also an input/);
  });
  it("allows --in-place on distinct files", () => {
    const m: Mode = { inPlace: true, writeBeside: true };
    writeFileSync(join(dir, "a.jpeg"), "x");
    writeFileSync(join(dir, "a.jpg"), "x");
    expect(() => assertSafePlans(plans([join(dir, "a.jpeg"), join(dir, "a.jpg")], "keep", m), m)).not.toThrow();
  });
  it("refuses --in-place on a symlink", () => {
    writeFileSync(join(dir, "real.png"), "x");
    symlinkSync(join(dir, "real.png"), join(dir, "link.png"));
    const m: Mode = { inPlace: true, writeBeside: true };
    expect(() => assertSafePlans([planOutput({ file: join(dir, "link.png"), root: null }, "keep", m)], m)).toThrow(/symlink/);
  });
  it("refuses to write through a symlink destination", () => {
    writeFileSync(join(dir, "a.png"), "x");
    writeFileSync(join(dir, "target.png"), "x");
    symlinkSync(join(dir, "target.png"), join(dir, "a.optimized.png"));
    expect(() => assertSafePlans([planOutput({ file: join(dir, "a.png"), root: null }, "keep", beside)], beside)).toThrow(/symlink/);
  });
});

describe("writeAtomic", () => {
  it("writes the file and leaves no temp file behind", () => {
    const target = join(dir, "sub", "out.bin");
    writeAtomic(target, Buffer.from("hello"));
    expect(readFileSync(target, "utf8")).toBe("hello");
    expect(readdirSync(join(dir, "sub"))).toEqual(["out.bin"]);
  });
  it("leaves the original untouched when the write fails", () => {
    const target = join(dir, "orig.bin");
    writeFileSync(target, "ORIGINAL");
    // a directory where the temp file must go forces the write to fail
    mkdirSync(join(dir, `.orig.bin.${process.pid}.tmp`));
    expect(() => writeAtomic(target, Buffer.from("new"))).toThrow();
    expect(readFileSync(target, "utf8")).toBe("ORIGINAL");
  });
});

describe("parsePositiveInt", () => {
  it("accepts whole numbers and unset", () => {
    expect(parsePositiveInt("--max-width", "1600")).toBe(1600);
    expect(parsePositiveInt("--max-width", undefined)).toBeUndefined();
  });
  it("rejects zero, negatives and fractions", () => {
    for (const bad of ["0", "-5", "1.5", "abc"]) expect(() => parsePositiveInt("--max-width", bad)).toThrow(CliError);
  });
});

// End to end through the real command and real sharp.
describe("optimize command (integration)", () => {
  it("optimizes beside the original, never touches it, and a second run is a no-op", async () => {
    const orig = await noisyJpeg();
    writeFileSync(join(dir, "photo.jpg"), orig);

    const first = await run([join(dir, "photo.jpg")]);
    expect(first.thrown).toBeUndefined();
    expect(first.exitCode).toBeUndefined();
    expect(first.out.trim()).toBe(join(dir, "photo.optimized.jpg"));
    expect(readFileSync(join(dir, "photo.jpg")).equals(orig)).toBe(true);
    expect(readFileSync(join(dir, "photo.optimized.jpg")).length).toBeLessThan(orig.length);

    // Re-running over the directory ignores its own output and skips the already-optimized original
    // only if nothing changed; the optimized file itself is never re-collected.
    const again = await run([join(dir), "-r"]);
    expect(readdirSync(dir).sort()).toEqual(["photo.jpg", "photo.optimized.jpg"]);
    expect(again.err).not.toMatch(/optimized\.optimized/);
  });

  it("--in-place overwrites atomically and keeps the file name (.jpeg stays .jpeg)", async () => {
    const orig = await noisyJpeg();
    writeFileSync(join(dir, "photo.jpeg"), orig);
    const res = await run([join(dir, "photo.jpeg"), "--in-place"]);
    expect(res.exitCode).toBeUndefined();
    expect(readdirSync(dir)).toEqual(["photo.jpeg"]);
    expect(readFileSync(join(dir, "photo.jpeg")).length).toBeLessThan(orig.length);
  });

  it("--out-dir mirrors folders and copies already-optimal files so the tree is complete", async () => {
    mkdirSync(join(dir, "in", "nested"), { recursive: true });
    writeFileSync(join(dir, "in", "big.jpg"), await noisyJpeg());
    const tiny = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#f00" } }).png().toBuffer();
    writeFileSync(join(dir, "in", "nested", "tiny.png"), tiny);

    const res = await run([join(dir, "in"), "-r", "--out-dir", join(dir, "out")]);
    expect(res.exitCode).toBeUndefined();
    expect(existsSync(join(dir, "out", "big.jpg"))).toBe(true);
    expect(readFileSync(join(dir, "out", "nested", "tiny.png")).equals(tiny)).toBe(true); // copied as-is
  });

  it("refuses colliding outputs before writing anything", async () => {
    writeFileSync(join(dir, "a.jpg"), await noisyJpeg());
    writeFileSync(join(dir, "a.jpeg"), await noisyJpeg());
    const res = await run([join(dir, "a.jpg"), join(dir, "a.jpeg"), "--format", "webp"]);
    expect(String(res.thrown)).toMatch(/would both be written/);
    expect(readdirSync(dir).sort()).toEqual(["a.jpeg", "a.jpg"]);
  });

  it("a corrupt file is a failure (exit code 1), not a silent skip", async () => {
    writeFileSync(join(dir, "bad.png"), "<html>not an image</html>");
    const res = await run([join(dir, "bad.png")]);
    expect(res.exitCode).toBe(1);
    expect(res.err).toMatch(/not a readable image/);
  });

  it("--json always emits an array", async () => {
    writeFileSync(join(dir, "a.jpg"), await noisyJpeg());
    const res = await run([join(dir, "a.jpg"), "--json", "--dry-run"]);
    const parsed = JSON.parse(res.out);
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed[0].status).toBe("optimized");
    expect(readdirSync(dir)).toEqual(["a.jpg"]); // dry run wrote nothing
  });
});

describe("optimize command (remote mode)", () => {
  const originalFetch = globalThis.fetch;
  const origKey = process.env.PIXELVAULT_API_KEY;
  const origUrl = process.env.PIXELVAULT_API_URL;

  beforeEach(() => {
    process.env.PIXELVAULT_API_KEY = "pv_live_test";
    process.env.PIXELVAULT_API_URL = "https://api.test.pixelvault.dev";
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (origKey === undefined) delete process.env.PIXELVAULT_API_KEY;
    else process.env.PIXELVAULT_API_KEY = origKey;
    if (origUrl === undefined) delete process.env.PIXELVAULT_API_URL;
    else process.env.PIXELVAULT_API_URL = origUrl;
  });

  it("img_* ID auto-enters remote mode, posts JSON { id }, and prints optimized_url", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            id: "img_abc123",
            original_url: "https://img.pixelvault.dev/proj_1/img_abc123.png",
            optimized_url: "https://img.pixelvault.dev/proj_1/img_abc123.png?fmt=webp&q=75&metadata=none",
            original_bytes: 100_000,
            optimized_bytes: 25_000,
            savings_bytes: 75_000,
            savings_percent: 75,
            content_type: "image/webp",
            already_optimal: false,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );
    globalThis.fetch = fetchMock as typeof fetch;

    const res = await run(["img_abc123"]);
    expect(res.thrown).toBeUndefined();
    expect(res.exitCode).toBeUndefined();
    expect(res.out.trim()).toBe("https://img.pixelvault.dev/proj_1/img_abc123.png?fmt=webp&q=75&metadata=none");

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.test.pixelvault.dev/v1/images/optimize");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ id: "img_abc123" });
  });

  it("https:// URL auto-enters remote mode and posts JSON { url }", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            id: "img_url1",
            original_url: "https://img.pixelvault.dev/proj_1/img_url1.png",
            optimized_url: "https://img.pixelvault.dev/proj_1/img_url1.png?fmt=webp&q=75&metadata=none",
            original_bytes: 40_000,
            optimized_bytes: 10_000,
            savings_bytes: 30_000,
            savings_percent: 75,
            content_type: "image/webp",
            already_optimal: false,
          },
        }),
        { status: 201, headers: { "Content-Type": "application/json" } }
      )
    );
    globalThis.fetch = fetchMock as typeof fetch;

    const res = await run(["https://example.com/hero.png", "--format", "webp", "--quality", "85"]);
    expect(res.thrown).toBeUndefined();
    expect(res.out.trim()).toBe("https://img.pixelvault.dev/proj_1/img_url1.png?fmt=webp&q=75&metadata=none");

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({
      url: "https://example.com/hero.png",
      dedupe: true,
      format: "webp",
      quality: 85,
    });
  });

  it("local file with --remote sends raw image/* bytes and query params", async () => {
    const src = join(dir, "hero.png");
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    writeFileSync(src, pngBytes);

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            id: "img_up1",
            original_url: "https://img.pixelvault.dev/proj_1/img_up1.png",
            optimized_url: "https://img.pixelvault.dev/proj_1/img_up1.png?w=1200&fmt=avif&q=75&segment=foreground&metadata=none",
            original_bytes: 8,
            optimized_bytes: 4,
            savings_bytes: 4,
            savings_percent: 50,
            content_type: "image/avif",
            already_optimal: false,
          },
        }),
        { status: 201, headers: { "Content-Type": "application/json" } }
      )
    );
    globalThis.fetch = fetchMock as typeof fetch;

    const res = await run([src, "--remote", "--format", "avif", "--quality", "75", "--max-width", "1200", "--remove-bg"]);
    expect(res.thrown).toBeUndefined();
    expect(res.out.trim()).toBe(
      "https://img.pixelvault.dev/proj_1/img_up1.png?w=1200&fmt=avif&q=75&segment=foreground&metadata=none"
    );

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const parsedUrl = new URL(url);
    expect(parsedUrl.pathname).toBe("/v1/images/optimize");
    expect(parsedUrl.searchParams.get("format")).toBe("avif");
    expect(parsedUrl.searchParams.get("quality")).toBe("75");
    expect(parsedUrl.searchParams.get("width")).toBe("1200");
    expect(parsedUrl.searchParams.get("segment")).toBe("foreground");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("image/png");
    expect((init.headers as Record<string, string>)["X-PixelVault-Filename"]).toBe("hero.png");
    expect(Buffer.from(init.body as Uint8Array).equals(pngBytes)).toBe(true);
  });

  it("local file with --remote -o writes binary bytes and reads X-PixelVault-* headers", async () => {
    const src = join(dir, "in.jpg");
    const outPath = join(dir, "out", "optimized.webp");
    writeFileSync(src, Buffer.from([0xff, 0xd8, 0xff]));
    const outPayload = Buffer.from("RIFFWEBP");

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(outPayload, {
        status: 200,
        headers: {
          "Content-Type": "image/webp",
          "X-PixelVault-Image-Id": "img_bin1",
          "X-PixelVault-Original-Bytes": "1000",
          "X-PixelVault-Optimized-Bytes": String(outPayload.length),
          "X-PixelVault-Savings-Percent": "82.4",
          "X-PixelVault-Url": "https://img.pixelvault.dev/proj_1/img_bin1.png?fmt=webp&q=75&metadata=none",
          "X-PixelVault-Already-Optimal": "false",
        },
      })
    );
    globalThis.fetch = fetchMock as typeof fetch;

    const res = await run([src, "--remote", "-o", outPath, "--json"]);
    expect(res.thrown).toBeUndefined();
    expect(readFileSync(outPath).equals(outPayload)).toBe(true);

    const parsed = JSON.parse(res.out);
    expect(parsed).toEqual([
      {
        input: src,
        output: outPath,
        status: "optimized",
        input_bytes: 1000,
        output_bytes: outPayload.length,
        saved_percent: 82,
        url: "https://img.pixelvault.dev/proj_1/img_bin1.png?fmt=webp&q=75&metadata=none",
        id: "img_bin1",
        already_optimal: false,
      },
    ]);

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>)["Accept"]).toBe("image/*");
  });

  /** Fetch mock answering like the API; returns the calls it got. */
  function mockApi(data: Record<string, unknown> = {}, bytes?: Uint8Array) {
    const fetchMock = vi.fn().mockImplementation(async () =>
      bytes
        ? new Response(bytes, { status: 200, headers: { "Content-Type": "image/webp" } })
        : new Response(
            JSON.stringify({
              data: {
                id: "img_1",
                original_url: "https://img.pixelvault.dev/p/img_1.png",
                optimized_url: "https://img.pixelvault.dev/p/img_1.png?fmt=webp",
                original_bytes: 100,
                optimized_bytes: 50,
                savings_bytes: 50,
                savings_percent: 50,
                content_type: "image/webp",
                already_optimal: false,
                ...data,
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
    );
    globalThis.fetch = fetchMock as typeof fetch;
    return fetchMock;
  }

  it("never uploads a local file listed beside a hosted ID unless --remote is given", async () => {
    const src = join(dir, "private.png");
    writeFileSync(src, "x");
    const fetchMock = mockApi();
    const res = await run(["img_abc", src]);
    expect(String(res.thrown)).toMatch(/private\.png is a local file.*--remote/);
    expect(fetchMock).not.toHaveBeenCalled();

    const allowed = await run(["img_abc", src, "--remote"]);
    expect(allowed.thrown).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("uploads files whose names don't fit in a header, and asks to reuse an identical image", async () => {
    const name = "Screenshot 5.32.01\u202fPM 100%.png";
    writeFileSync(join(dir, name), "x");
    const fetchMock = mockApi();
    const res = await run([join(dir, name), "--remote"]);
    expect(res.err).not.toMatch(/Failed/);
    const headers = new Headers((fetchMock.mock.calls[0]![1] as RequestInit).headers); // throws if not Latin-1
    expect(decodeURIComponent(headers.get("X-PixelVault-Filename")!)).toBe(name);
    expect(headers.get("X-PixelVault-Dedupe")).toBe("true");
  });

  it("prints the canonical URL and reports the custom-domain one in --json", async () => {
    mockApi({ branded_url: "https://media.example.com/img_1.png?fmt=webp" });
    expect((await run(["img_1"])).out.trim()).toBe("https://img.pixelvault.dev/p/img_1.png?fmt=webp");
    expect(JSON.parse((await run(["img_1", "--json"])).out)[0].branded_url).toBe(
      "https://media.example.com/img_1.png?fmt=webp"
    );
  });

  it("-o requests the format its extension names", async () => {
    const fetchMock = mockApi({}, new Uint8Array([1]));
    await run(["img_1", "-o", join(dir, "out.jpeg")]);
    expect(JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string)).toEqual({ id: "img_1", format: "jpg" });

    expect(remoteOutputFormat("a.png", undefined)).toBe("png");
    expect(remoteOutputFormat("a.JPEG", "jpg")).toBe("jpg");
    expect(remoteOutputFormat("a.svg", undefined)).toBeUndefined();
    expect(remoteOutputFormat("noext", "avif")).toBe("avif");
    expect(() => remoteOutputFormat("a.png", "webp")).toThrow(/pick one/);
    expect(() => remoteOutputFormat("a.webp", "auto")).toThrow(/pick one/);
  });

  it("-o doesn't save the original's bytes under another format's extension", async () => {
    const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#f00" } }).png().toBuffer();
    mockApi({}, png); // the CDN labels these image/webp too
    const res = await run(["img_1", "-o", join(dir, "out.webp")]);
    expect(res.exitCode).toBe(1);
    expect(res.err).toMatch(/returned the original png.*\.png output file/);
    expect(existsSync(join(dir, "out.webp"))).toBe(false);

    process.exitCode = undefined;
    expect((await run(["img_1", "-o", join(dir, "out.png")])).exitCode).toBeUndefined();
    expect(readFileSync(join(dir, "out.png")).equals(png)).toBe(true);
  });

  it("recognizes every format the API returns", async () => {
    const img = sharp({ create: { width: 16, height: 16, channels: 3, background: "#f00" } });
    expect(sniffFormat(await img.clone().png().toBuffer())).toBe("png");
    expect(sniffFormat(await img.clone().jpeg().toBuffer())).toBe("jpg");
    expect(sniffFormat(await img.clone().webp().toBuffer())).toBe("webp");
    expect(sniffFormat(await img.clone().avif().toBuffer())).toBe("avif");
    expect(sniffFormat(await img.clone().gif().toBuffer())).toBe("gif");
    expect(sniffFormat(Buffer.from("<svg/>"))).toBeUndefined();
  });

  it("-o refuses to overwrite the input or write an empty file", async () => {
    const src = join(dir, "a.png");
    writeFileSync(src, "ORIGINAL");
    const fetchMock = mockApi({}, new Uint8Array());
    const same = await run([src, "--remote", "-o", src]);
    expect(String(same.thrown)).toMatch(/is the input file/);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(readFileSync(src, "utf8")).toBe("ORIGINAL");

    const empty = await run([src, "--remote", "-o", join(dir, "b.png")]);
    expect(empty.exitCode).toBe(1);
    expect(existsSync(join(dir, "b.png"))).toBe(false);
  });

  it("validates remote and local flag combinations cleanly", async () => {
    const dryRunRes = await run(["img_abc", "--dry-run"]);
    expect(String(dryRunRes.thrown)).toMatch(/--dry-run cannot be used in remote mode/);

    const localRemoveBg = await run([join(dir, "a.png"), "--remove-bg"]);
    expect(String(localRemoveBg.thrown)).toMatch(/require --remote/);

    const multiOutput = await run(["img_a", "img_b", "-o", join(dir, "out.webp")]);
    expect(String(multiOutput.thrown)).toMatch(/single input/);

    const badQuality = await run(["img_a", "--quality", "80"]);
    expect(String(badQuality.thrown)).toMatch(/auto, 60, 75, 85/);
  });
});
