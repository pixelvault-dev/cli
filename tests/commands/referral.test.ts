import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../src/lib/config.js", () => ({
  requireApiKey: () => "pv_live_test",
  getApiUrl: () => "https://api.test.pixelvault.dev",
}));

const { default: referral, renderReferral } = await import("../../src/commands/referral.js");

const MB = 1024 * 1024;
const REFERRAL = {
  link: "https://pixelvault.dev/?ref=proj_abc123def456&utm_source=referral&utm_medium=link",
  reward_bytes: 100 * MB,
  max_bonus_bytes: 1024 * MB,
  bonus_storage_bytes: 200 * MB,
  referrals: { pending: 1, qualified: 2 },
  qualify_after_days: 7,
};

function mockFetch(status: number, body: unknown) {
  const f = vi.fn().mockResolvedValue({
    ok: status < 400,
    status,
    statusText: "x",
    headers: new Headers(),
    json: () => Promise.resolve(body),
  });
  globalThis.fetch = f as any;
  return f;
}

describe("referral command", () => {
  const originalFetch = globalThis.fetch;
  let out = "";

  beforeEach(() => {
    out = "";
    vi.spyOn(process.stdout, "write").mockImplementation((s: any) => {
      out += s;
      return true;
    });
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("prints the link, progress and how the reward works", async () => {
    const f = mockFetch(200, { data: REFERRAL });
    await referral.run!({ args: { json: false, link: false } } as any);
    expect(f.mock.calls[0][0]).toBe("https://api.test.pixelvault.dev/v1/referral");
    expect(out).toContain(`Link:      ${REFERRAL.link}`);
    expect(out).toContain("Referrals: 2 qualified, 1 pending");
    expect(out).toContain("Bonus:     200 MB of 1 GB extra storage earned");
    expect(out).toContain("account is 7 days old, you each get 100 MB of extra storage");
  });

  it("--link prints only the link, for scripts", async () => {
    mockFetch(200, { data: REFERRAL });
    await referral.run!({ args: { json: false, link: true } } as any);
    expect(out).toBe(`${REFERRAL.link}\n`);
  });

  it("--json prints the API data object", async () => {
    mockFetch(200, { data: REFERRAL });
    await referral.run!({ args: { json: true, link: false } } as any);
    expect(JSON.parse(out)).toEqual(REFERRAL);
  });

  it("says when the bonus cap is reached", () => {
    const lines = renderReferral({ ...REFERRAL, bonus_storage_bytes: 1024 * MB });
    expect(lines).toContain("Reward:    cap reached; new referrals no longer add storage");
  });

  it("rejects with the API message for a publishable key", async () => {
    mockFetch(403, {
      error: { code: "referral_forbidden", message: "The referral link requires a secret API key or a dashboard session." },
    });
    await expect(referral.run!({ args: { json: false, link: false } } as any)).rejects.toThrow(/secret API key/);
  });
});
