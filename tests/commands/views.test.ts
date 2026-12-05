import { describe, it, expect, vi, afterEach } from "vitest";
import views, { renderViews } from "../../src/commands/views.js";

vi.mock("../../src/lib/config.js", () => ({
  requireApiKey: () => "pv_live_test",
  getApiUrl: () => "https://api.test.pixelvault.dev",
}));

const REPORT = {
  days: 30,
  since: "2026-11-06",
  until: "2026-12-05T21:00:00.000Z",
  total: 7900,
  previous_total: 5900,
  daily: [{ date: "2026-12-05", sites: 300, direct: 50 }],
  sites: [
    { host: "github.com", views: 3790 },
    { host: "news.ycombinator.com", views: 1200 },
  ],
  sites_count: 14,
  other_sites: 410,
  direct: 2500,
  countries: [
    { country: "US", views: 4000 },
    { country: "DE", views: 900 },
  ],
  files: [
    { id: "img_aaaa1111", views: 3000, top_site: "github.com", filename: "hero.png", mime_type: "image/png", url: "https://img/x.png", thumbnail_url: null },
    { id: "img_gone0000", views: 50, top_site: null, filename: null, mime_type: null, url: null, thumbnail_url: null },
  ],
  per_file_since: "2026-12-05",
};

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

function fakeApi(status: number, body: unknown) {
  const calls: string[] = [];
  globalThis.fetch = vi.fn(async (url: string) => {
    calls.push(String(url));
    return { ok: status < 400, status, statusText: "x", headers: new Headers(), json: async () => body };
  }) as unknown as typeof fetch;
  const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  return { calls, stdout: () => out.mock.calls.map((c) => String(c[0])).join("") };
}

// citty types `run` against the declared args; the tests pass plain values.
type Run = (ctx: { args: Record<string, unknown> }) => Promise<void>;
const run = (args: Record<string, unknown>) => (views.run as unknown as Run)({ args: { days: "30", json: false, ...args } });

describe("renderViews", () => {
  it("leads with the approximate total and the change against the period before", () => {
    expect(renderViews(REPORT)[0]).toBe("Your files: about 7,900 views in the last 30 days, since 2026-11-06 (+34% vs the 5,900 before)");
  });

  it("lists sites with other and direct, countries, and most viewed files (deleted ones marked)", () => {
    const text = renderViews(REPORT).join("\n");
    expect(text).toMatch(/github\.com\s+3,790/);
    expect(text).toMatch(/other\s+410/);
    expect(text).toMatch(/direct\s+2,500/);
    expect(text).toContain("Countries: US 4,000, DE 900");
    expect(text).toMatch(/3,000 {2}img_aaaa1111 {2}hero\.png {2}\(top: github\.com\)/);
    expect(text).toMatch(/50 {2}img_gone0000 {2}\(deleted\)/);
  });

  it("has no comparison for 90 days and stops after the total when nothing was viewed", () => {
    const lines = renderViews({ ...REPORT, days: 90, total: 0, previous_total: null, files: [] });
    expect(lines).toEqual(["Your files: about 0 views in the last 90 days, since 2026-11-06"]);
  });

  it("names the file and warns when the period starts before per-file counts exist", () => {
    const { files: _files, ...rest } = REPORT;
    const lines = renderViews({
      ...rest,
      file: { id: "img_aaaa1111", filename: "hero.png", mime_type: "image/png", url: null, thumbnail_url: null },
    });
    expect(lines[0]).toMatch(/^hero\.png: about 7,900 views/);
    expect(lines[1]).toBe("Per-file counts start on 2026-12-05.");
  });
});

describe("views command", () => {
  it("asks GET /v1/images/views for the period and file", async () => {
    const api = fakeApi(200, { data: REPORT });
    await run({ days: "7", file: "img_aaaa1111" });
    expect(api.calls[0]).toBe("https://api.test.pixelvault.dev/v1/images/views?days=7&file=img_aaaa1111");
    expect(api.stdout()).toContain("about 7,900 views");
  });

  it("--json prints the report object", async () => {
    const api = fakeApi(200, { data: REPORT });
    await run({ json: true });
    expect(JSON.parse(api.stdout())).toEqual(REPORT);
  });

  it("rejects other periods before calling the API", async () => {
    const api = fakeApi(200, { data: REPORT });
    await expect(run({ days: "14" })).rejects.toThrow("--days must be 7, 30 or 90.");
    expect(api.calls).toHaveLength(0);
  });

  it("surfaces the 90-day paywall", async () => {
    fakeApi(402, { error: { code: "views_history_requires_paid_plan", message: "The free plan shows the last 30 days of views." } });
    await expect(run({ days: "90" })).rejects.toThrow(/last 30 days/);
  });
});
