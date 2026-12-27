import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCli as entrypoint } from "../src/lib/run.js";

vi.mock("../src/lib/run.js", () => ({ runCli: vi.fn() }));
vi.mock("../src/lib/config.js", () => ({
  requireApiKey: () => "pv_live_test",
  getApiUrl: () => "https://api.test.pixelvault.dev",
}));

// Capture the real root command definition without executing process.argv.
await import("../src/index.js");
const main = vi.mocked(entrypoint).mock.calls[0][0];
const { runCli } = await vi.importActual<{ runCli: typeof entrypoint }>("../src/lib/run.js");

describe("registered migration commands through runCli", () => {
  let out = "";
  let err = "";
  beforeEach(() => {
    out = "";
    err = "";
    vi.spyOn(process.stdout, "write").mockImplementation((value) => { out += value; return true; });
    vi.spyOn(process.stderr, "write").mockImplementation((value) => { err += value; return true; });
  });
  afterEach(() => vi.restoreAllMocks());

  it("routes migrations prompt through the root CLI and tags requests without leaking arguments", async () => {
    const request = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ data: { prompt: "Use the server handoff exactly." } })));
    const exit = vi.fn();
    await runCli(main, ["migrations", "prompt", "mig_private", "--scope", "imported"], exit);
    expect(out).toBe("Use the server handoff exactly.");
    expect(err).toBe("");
    expect(exit).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledExactlyOnceWith("https://api.test.pixelvault.dev/v1/migrations/mig_private/prompt?scope=imported", expect.objectContaining({
      headers: expect.objectContaining({ "X-PixelVault-Command": "migrations", Authorization: "Bearer pv_live_test" }),
    }));
  });

  it("rejects false consent through the root CLI without any mutation", async () => {
    const request = vi.spyOn(globalThis, "fetch");
    const exit = vi.fn();
    await runCli(main, ["migrations", "import", "mig_one", "--asset-ids", "asset_one", "--confirm-rights=false"], exit);
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(err).toContain("literal --confirm-rights");
    expect(out).toBe("");
    expect(request).not.toHaveBeenCalled();
  });

  it("prints API failures once on stderr without replaying the action", async () => {
    const request = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ error: { code: "invalid_migration", message: "Migration cannot be retried while scanning." } }), { status: 409 }));
    const exit = vi.fn();
    await runCli(main, ["migrations", "retry", "mig_one", "--json"], exit);
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(err).toBe("Error: Migration cannot be retried while scanning.\n");
    expect(out).toBe("");
    expect(request).toHaveBeenCalledTimes(1);
  });
});
