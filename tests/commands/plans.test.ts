import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../src/lib/config.js", () => ({
  requireApiKey: () => {
    throw new Error("plans must not need a key");
  },
  getApiUrl: () => "https://api.test.pixelvault.dev",
}));

const { default: plans, renderPlans } = await import("../../src/commands/plans.js");

const month = (amount: number) => ({ amount, period: "month" });
const PLANS = {
  plans: [
    {
      id: "free",
      name: "Free",
      price: 0,
      pricing: { currency: "usd" },
      limits: { storage_bytes: 200 * 1024 ** 2, uploads_per_month: 500, bandwidth_bytes_per_month: 1024 ** 3, transforms_per_month: 1000 },
      allowances: {
        generation_credits: month(10),
        edit_credits: month(5),
        image_descriptions: { amount: 20, period: "lifetime" },
        video_optimization_seconds: month(120),
        media_enrichment_seconds: month(120),
      },
      features: {},
    },
    {
      id: "personal",
      name: "Personal",
      price: 5,
      pricing: {
        currency: "usd",
        monthly: { amount: 5, renews: true },
        pass_month: { amount: 6, renews: false, duration_days: 30 },
        pass_year: { amount: 48, renews: false, duration_days: 365 },
      },
      limits: { storage_bytes: 5 * 1024 ** 3, uploads_per_month: 5000, bandwidth_bytes_per_month: 25 * 1024 ** 3, transforms_per_month: 2500 },
      allowances: { video_optimization_seconds: month(600), media_enrichment_seconds: month(120) },
      features: {},
    },
  ],
  topup_packs: [],
};

describe("plans command", () => {
  const originalFetch = globalThis.fetch;
  let out = "";
  let f: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    out = "";
    vi.spyOn(process.stdout, "write").mockImplementation((s: any) => {
      out += s;
      return true;
    });
    f = vi.fn().mockResolvedValue({ ok: true, status: 200, headers: new Headers(), json: () => Promise.resolve({ data: PLANS }) });
    globalThis.fetch = f as any;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("fetches /v1/plans without an Authorization header", async () => {
    await (plans as any).run({ args: { json: false } });
    expect(f.mock.calls[0][0]).toBe("https://api.test.pixelvault.dev/v1/plans");
    expect(f.mock.calls[0][1].headers.Authorization).toBeUndefined();
    expect(out).toContain("Personal (personal): $5/mo, $6 30-day pass, $48 1-year pass");
  });

  it("--json prints the API data object", async () => {
    await (plans as any).run({ args: { json: true } });
    expect(JSON.parse(out)).toEqual(PLANS);
  });

  it("renders quotas, transforms and video minutes per plan", () => {
    const text = renderPlans(PLANS as any).join("\n");
    expect(text).toContain("Free (free): free");
    expect(text).toContain("Storage 200 MB · Uploads 500/mo · Bandwidth 1 GB/mo");
    expect(text).toContain("Transforms 2,500/mo · Video optimization 10 min/mo · Transcription 2 min/mo");
    expect(text).toContain("AI credits: images 10/mo · edits 5/mo · descriptions 20 total");
    expect(text).toContain("AI credits: images none · edits none");
  });
});
