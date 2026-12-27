import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCommand } from "citty";

vi.mock("../../src/lib/config.js", () => ({
  requireApiKey: () => "pv_live_test",
  getApiUrl: () => "https://api.test.pixelvault.dev",
}));

const { default: audio } = await import("../../src/commands/audio.js");
/** Through citty, so flag parsing (aliases, --no-clean, unquoted prompts) is tested too. */
const run = (...rawArgs: string[]) => runCommand(audio, { rawArgs: ["generate", ...rawArgs] });

const sound = (n: number, extra = {}) => ({
  id: `aud_${n}`,
  kind: "audio",
  url: `https://img.test/aud_${n}.wav`,
  visibility: "public",
  filename: `sword-hit_0${n}.wav`,
  ...extra,
});
const generation = { model: "stable-audio-3-sfx", credits_charged: 20, credits_remaining: 280, free_pack: false };
const pack = (requested: number, items: object[]) => ({
  kind: "audio_pack",
  collection_id: "col_1",
  variations_requested: requested,
  variations_returned: items.length,
  items,
  generation,
});

describe("audio generate", () => {
  let out = "";
  let err = "";
  let dir = "";
  let bodies: Record<string, unknown>[] = [];

  /** The API answers `data`; the CDN answers each file's URL, or 500 for the ones in `broken`. */
  function serve(data: object, broken: string[] = []) {
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url !== "https://api.test.pixelvault.dev/v1/audio/generate") {
        return broken.includes(url) ? new Response("no", { status: 500 }) : new Response(`bytes of ${url}`);
      }
      bodies.push(JSON.parse(String(init?.body)));
      return Response.json({ data }, { status: 201 });
    });
  }

  beforeEach(async () => {
    out = "";
    err = "";
    bodies = [];
    dir = await mkdtemp(join(tmpdir(), "pv-cli-gen-"));
    vi.spyOn(process.stdout, "write").mockImplementation((value) => ((out += value), true));
    vi.spyOn(process.stderr, "write").mockImplementation((value) => ((err += value), true));
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  it("sends only what was asked and prints the URL", async () => {
    serve({ ...sound(1), generation });
    await run("door", "creaking", "open");
    expect(bodies).toEqual([{ prompt: "door creaking open" }]);
    expect(out).toBe("https://img.test/aud_1.wav\n");
    expect(err).toContain("20 credits used, 280 left");
  });

  it("maps every option to its API field", async () => {
    serve({ ...sound(1, { visibility: "private" }), generation });
    await run("rain", "--loop", "-d", "12.5", "--image", "img_abc", "--no-style", "--private", "--link-expires", "2h", "--delete-after", "1d", "--folder", "sfx", "--meta", "cue=rain");
    expect(bodies[0]).toEqual({
      prompt: "rain", loop: true, duration_seconds: 12.5, source_image_id: "img_abc", apply_style: false,
      visibility: "private", sign_expires_in: 7200, expires_in: 86400, folder: "sfx", metadata: { cue: "rain" },
    });
    await run("--image", "https://x.test/a.png", "--no-clean", "-f", "wav", "-m", "stable-audio-3-sfx", "--private");
    expect(bodies[1]).toEqual({
      source_image_url: "https://x.test/a.png", clean: false, format: "wav", model: "stable-audio-3-sfx", visibility: "private",
    });
  });

  it("saves a pack without overwriting a file, and says when it is short", async () => {
    serve(pack(8, [sound(1), sound(2)]));
    await writeFile(join(dir, "sword-hit_01.wav"), "mine");
    await run("sword hit", "-n", "8", "-o", dir);
    expect(bodies[0]).toEqual({ prompt: "sword hit", variations: 8 });
    expect(out).toBe(`${join(dir, "sword-hit_01-aud_1.wav")}\n${join(dir, "sword-hit_02.wav")}\n`);
    expect(await readFile(join(dir, "sword-hit_01.wav"), "utf8")).toBe("mine");
    expect(await readFile(join(dir, "sword-hit_02.wav"), "utf8")).toBe("bytes of https://img.test/aud_2.wav");
    expect(err).toContain("made 2 separate sounds, not 8");
  });

  it("keeps a server-sent filename inside the folder", async () => {
    serve({ ...sound(1, { filename: "../../evil.wav" }), generation });
    await run("x", "-o", dir);
    expect(await readdir(dir)).toEqual(["evil.wav"]);
  });

  it("when a download fails, keeps the rest, gives the URL and exits with an error", async () => {
    serve(pack(2, [sound(1), sound(2)]), ["https://img.test/aud_1.wav"]);
    await expect(run("hit", "-n", "2", "-o", dir, "--json")).rejects.toThrow("don't generate them again");
    expect(err).toContain("It is hosted at https://img.test/aud_1.wav");
    expect(JSON.parse(out).items.map((item: { path: string | null }) => item.path)).toEqual([null, join(dir, "sword-hit_02.wav")]);
  });

  it("spends nothing on input it can refuse itself", async () => {
    serve({ ...sound(1), generation });
    await expect(run()).rejects.toThrow("Give a prompt");
    await expect(run("--image", "shot.png")).rejects.toThrow("pixelvault upload shot.png");
    await expect(run("x", "-n", "many")).rejects.toThrow("--variations must be a number");
    await expect(run("x", "--link-expires", "1h")).rejects.toThrow("--private");
    await writeFile(join(dir, "taken"), "");
    await expect(run("x", "-o", join(dir, "taken", "sfx"))).rejects.toThrow();
    expect(bodies).toEqual([]);
  });

  it("never reports a public file as private", async () => {
    serve({ ...sound(1), generation });
    await expect(run("x", "--private")).rejects.toThrow("did not confirm it is private");
    expect(out).toBe("");
  });
});
