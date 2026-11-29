import { describe, it, expect, vi, beforeEach } from "vitest";

const apiRequest = vi.fn();
const updateConfig = vi.fn();
const prompt = vi.fn();
const promptPassword = vi.fn();
const stderrLines: string[] = [];

vi.mock("../../src/lib/client.js", () => ({
  apiRequest: (...args: unknown[]) => apiRequest(...args),
}));
vi.mock("../../src/lib/config.js", () => ({
  updateConfig: (...args: unknown[]) => updateConfig(...args),
  readConfig: () => ({}),
}));
vi.mock("../../src/lib/output.js", () => ({
  stderr: (line: string) => stderrLines.push(line),
}));
vi.mock("../../src/lib/prompt.js", () => ({
  prompt: (...args: unknown[]) => prompt(...args),
  promptPassword: (...args: unknown[]) => promptPassword(...args),
}));

import login from "../../src/commands/login.js";

type RunContext = Parameters<NonNullable<typeof login.run>>[0];
// citty's context type wants parsed-arg shapes; tests pass raw args (cast is test-only).
const run = (args: Record<string, unknown>) =>
  login.run?.({ args, rawArgs: [], cmd: login } as unknown as RunContext);

const completeResponse = {
  data: {
    account_id: "acct_1",
    key_id: "key_1",
    api_key: "pv_live_code",
    project_id: "proj_1",
    email: "owner@example.com",
    email_verified: true,
  },
};

function setTTY(value: boolean) {
  Object.defineProperty(process.stdin, "isTTY", { value, configurable: true });
}

function paths() {
  return apiRequest.mock.calls.map((call) => call[0].path);
}

describe("login command", () => {
  beforeEach(() => {
    apiRequest.mockReset();
    updateConfig.mockReset();
    prompt.mockReset();
    promptPassword.mockReset();
    stderrLines.length = 0;
  });

  it("headless without --password sends a code and tells the agent how to finish, saving nothing", async () => {
    setTTY(false);
    apiRequest.mockResolvedValue({ data: { sent: true } });

    await run({ email: "owner@example.com" });

    expect(apiRequest).toHaveBeenCalledTimes(1);
    expect(apiRequest.mock.calls[0][0]).toMatchObject({
      method: "POST",
      path: "/v1/auth/device/start",
      body: { email: "owner@example.com", attribution: { source: "cli" } },
    });
    expect(updateConfig).not.toHaveBeenCalled();
    expect(stderrLines.join("\n")).toContain("pixelvault login --email owner@example.com --code <code>");
  });

  it("--code finishes the sign-in without requesting a new code and saves the minted key", async () => {
    setTTY(false);
    apiRequest.mockResolvedValue(completeResponse);

    await run({ email: "owner@example.com", code: " 123456 " });

    expect(paths()).toEqual(["/v1/auth/device/complete"]);
    expect(apiRequest.mock.calls[0][0].body).toEqual({
      email: "owner@example.com",
      code: "123456",
      label: "PixelVault CLI",
    });
    expect(updateConfig).toHaveBeenCalledWith({
      api_key: "pv_live_code",
      default_project: "proj_1",
      email: "owner@example.com",
    });
  });

  it("interactive blank password sends a code, prompts for it, and saves the key", async () => {
    setTTY(true);
    promptPassword.mockResolvedValue("");
    prompt.mockResolvedValue("654321");
    apiRequest.mockResolvedValueOnce({ data: { sent: true } }).mockResolvedValueOnce(completeResponse);

    await run({ email: "owner@example.com" });

    expect(paths()).toEqual(["/v1/auth/device/start", "/v1/auth/device/complete"]);
    expect(apiRequest.mock.calls[1][0].body.code).toBe("654321");
    expect(updateConfig).toHaveBeenCalledWith(expect.objectContaining({ api_key: "pv_live_code" }));
  });

  it("--password keeps the password flow and never sends a code", async () => {
    setTTY(false);
    apiRequest
      .mockResolvedValueOnce({ data: { token: "jwt", account_id: "acct_1", email: "owner@example.com", email_verified: true } })
      .mockResolvedValueOnce({ data: [{ id: "proj_1", name: "Default" }] })
      .mockResolvedValueOnce({ data: { key_id: "key_2", api_key: "pv_live_pw", project_id: "proj_1", environment: "live" } });

    await run({ email: "owner@example.com", password: "longenough1" });

    expect(paths()).toEqual(["/v1/auth/login", "/v1/projects", "/v1/auth/rotate-key"]);
    expect(updateConfig).toHaveBeenCalledWith(expect.objectContaining({ api_key: "pv_live_pw" }));
  });

  it("headless without --email fails instead of hanging on a prompt", async () => {
    setTTY(false);
    await expect(run({})).rejects.toThrow("Email is required");
    expect(apiRequest).not.toHaveBeenCalled();
    expect(prompt).not.toHaveBeenCalled();
  });
});
