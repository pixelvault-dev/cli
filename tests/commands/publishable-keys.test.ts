import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../src/lib/config.js", () => ({
  requireApiKey: () => "pv_live_test",
  getApiUrl: () => "https://api.test.pixelvault.dev",
}));

const { default: keys } = await import("../../src/commands/keys.js");
const { parseOrigins } = await import("../../src/commands/publishable-keys.js");

type Cmd = { run?: (ctx: { args: Record<string, unknown> }) => unknown; subCommands?: Record<string, unknown> };
const publishable = async (): Promise<Cmd> => {
  const entry = (keys as Cmd).subCommands!.publishable as () => Promise<Cmd>;
  return entry();
};
const sub = async (name: string) => (await publishable()).subCommands![name] as Cmd;

function mockFetch(status: number, body: unknown) {
  const f = vi.fn().mockResolvedValue({
    ok: status < 400,
    status,
    statusText: "x",
    headers: new Headers(),
    json: () => Promise.resolve(body),
  });
  globalThis.fetch = f as unknown as typeof fetch;
  return f;
}
const apiErr = (code: string, message = "msg") => ({ error: { code, message } });
const sent = (f: ReturnType<typeof vi.fn>) => {
  const [url, init] = f.mock.calls[0] as [string, RequestInit];
  return { url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : undefined };
};

describe("keys publishable", () => {
  const originalFetch = globalThis.fetch;
  let out = "";
  let err = "";

  beforeEach(() => {
    out = "";
    err = "";
    vi.spyOn(process.stdout, "write").mockImplementation((s: string | Uint8Array) => {
      out += String(s);
      return true;
    });
    vi.spyOn(process.stderr, "write").mockImplementation((s: string | Uint8Array) => {
      err += String(s);
      return true;
    });
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("parseOrigins splits, trims and dedupes, and refuses empty or oversized lists", () => {
    expect(parseOrigins(" https://a.com, https://a.com ,http://localhost:3000,")).toEqual([
      "https://a.com",
      "http://localhost:3000",
    ]);
    expect(parseOrigins(undefined)).toBeUndefined();
    expect(() => parseOrigins(" , ")).toThrow(/at least one origin/);
    expect(() => parseOrigins(Array.from({ length: 21 }, (_, i) => `https://a${i}.com`).join(","))).toThrow(/at most 20/);
  });

  it("create POSTs the origins and label, prints only the raw key on stdout", async () => {
    const f = mockFetch(201, {
      data: { id: "key_p1", publishable_key: "pv_pub_abc", allowed_origins: ["https://app.example.com"] },
    });
    await (await sub("create")).run!({ args: { origins: "https://app.example.com", label: "docs", json: false } });
    expect(sent(f)).toEqual({
      url: "https://api.test.pixelvault.dev/v1/publishable-keys",
      method: "POST",
      body: { allowed_origins: ["https://app.example.com"], label: "docs" },
    });
    expect(out.trim()).toBe("pv_pub_abc");
    expect(err).toMatch(/Shown once/);
  });

  it("list prints origins and recently blocked origins", async () => {
    mockFetch(200, {
      data: [{
        id: "key_p1",
        type: "publishable",
        label: null,
        key_prefix: "pv_pub_",
        allowed_origins: ["https://app.example.com"],
        blocked_origins: [{ origin: "https://staging.example.com", at: "2026-12-06T10:00:00Z" }],
        created_at: "2026-12-06T09:00:00Z",
        last_used_at: null,
      }],
    });
    await (await sub("list")).run!({ args: { json: false } });
    expect(out).toContain("key_p1  pv_pub_...  -  origins https://app.example.com  last used never");
    expect(out).toContain("blocked recently: https://staging.example.com");
  });

  it("update sends only what changed; --clear-label sends null", async () => {
    const f = mockFetch(200, { data: { id: "key_p1", label: null, allowed_origins: ["https://b.com"] } });
    await (await sub("update")).run!({ args: { id: "key_p1", origins: "https://b.com", "clear-label": true, json: false } });
    expect(sent(f)).toMatchObject({ method: "PATCH", body: { allowed_origins: ["https://b.com"], label: null } });
  });

  it("update with nothing to change fails before calling the API", async () => {
    const f = mockFetch(200, {});
    await expect((await sub("update")).run!({ args: { id: "key_p1", "clear-label": false, json: false } })).rejects.toThrow(
      /Provide --origins/
    );
    expect(f).not.toHaveBeenCalled();
  });

  it("maps a publishable key used for management and an unknown id to actionable errors", async () => {
    mockFetch(403, apiErr("publishable_key_management_forbidden"));
    await expect((await sub("list")).run!({ args: { json: false } })).rejects.toThrow(/needs a secret key/);
    mockFetch(404, apiErr("not_found"));
    await expect((await sub("delete")).run!({ args: { id: "key_x", json: false } })).rejects.toThrow(
      /keys publishable list/
    );
    mockFetch(409, apiErr("key_limit_reached"));
    await expect((await sub("create")).run!({ args: { origins: "https://a.com", json: false } })).rejects.toThrow(
      /Key limit reached/
    );
  });
});
