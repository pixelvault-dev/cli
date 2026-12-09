import { describe, it, expect, vi, beforeEach } from "vitest";

// Capture the outbound request so we can assert whether `password` is sent.
const apiRequest = vi.fn();
const updateConfig = vi.fn();

vi.mock("../../src/lib/client.js", async (importActual) => ({
  ApiRequestError: (await importActual<typeof ClientModule>()).ApiRequestError,
  apiRequest: (...args: unknown[]) => apiRequest(...args),
}));
vi.mock("../../src/lib/config.js", () => ({
  updateConfig: (...args: unknown[]) => updateConfig(...args),
}));
vi.mock("../../src/lib/output.js", () => ({ stderr: () => {} }));
vi.mock("../../src/lib/prompt.js", () => ({
  prompt: vi.fn(),
  promptPassword: vi.fn(),
}));

import type * as ClientModule from "../../src/lib/client.js";
import register from "../../src/commands/register.js";
import { ApiRequestError } from "../../src/lib/client.js";

function canned(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      account_id: "acct_1",
      email: "a@b.com",
      email_verified: false,
      password_set: false,
      plan: "free",
      default_project: {
        id: "proj_1",
        name: "Default",
        api_keys: { live: "pv_live_x" },
      },
      ...overrides,
    },
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = (args: Record<string, unknown>) =>
  (register as any).run({ args, rawArgs: [], cmd: register });

function sentBody() {
  return apiRequest.mock.calls[0][0].body;
}

describe("register command — password handling", () => {
  beforeEach(() => {
    apiRequest.mockReset().mockResolvedValue(canned());
    updateConfig.mockReset();
    // Simulate a headless (agent) run.
    Object.defineProperty(process.stdin, "isTTY", {
      value: false,
      configurable: true,
    });
  });

  it("omits password with --passwordless", async () => {
    await run({ email: "a@b.com", passwordless: true });
    expect(sentBody()).toEqual({
      email: "a@b.com",
      attribution: { source: "cli" },
    });
  });

  it("includes password when provided", async () => {
    apiRequest.mockResolvedValue(canned({ password_set: true }));
    await run({ email: "a@b.com", password: "longenough1" });
    expect(sentBody()).toEqual({
      email: "a@b.com",
      password: "longenough1",
      attribution: { source: "cli" },
    });
  });

  it("defaults to passwordless in a non-TTY run with no password flags", async () => {
    await run({ email: "a@b.com" });
    expect(sentBody()).toEqual({
      email: "a@b.com",
      attribution: { source: "cli" },
    });
  });

  it("saves the returned API key to config", async () => {
    await run({ email: "a@b.com", passwordless: true });
    expect(updateConfig).toHaveBeenCalledWith(
      expect.objectContaining({ api_key: "pv_live_x", default_project: "proj_1" })
    );
  });
});

describe("register command — existing account", () => {
  it("points to code sign-in instead of saving anything when the email is taken", async () => {
    apiRequest
      .mockReset()
      .mockRejectedValue(new ApiRequestError("An account with this email already exists.", 409, "email_taken"));
    updateConfig.mockReset();
    await expect(run({ email: "owner@example.com", passwordless: true })).rejects.toThrow(
      "pixelvault login --email owner@example.com"
    );
    expect(updateConfig).not.toHaveBeenCalled();
  });
});

describe("register command — signup brake", () => {
  it("points to code sign-in when the network already created an account this hour", async () => {
    apiRequest
      .mockReset()
      .mockRejectedValue(
        new ApiRequestError("A passwordless account was already created from this network in the last hour.", 429, "agent_signup_limit")
      );
    updateConfig.mockReset();
    await expect(run({ email: "new@example.com", passwordless: true })).rejects.toThrow(
      "pixelvault login --email new@example.com"
    );
    expect(updateConfig).not.toHaveBeenCalled();
  });

  it("also says when register can be retried, from Retry-After", async () => {
    apiRequest
      .mockReset()
      .mockRejectedValue(
        new ApiRequestError("A passwordless account was already created from this network in the last hour.", 429, "agent_signup_limit", "1800")
      );
    await expect(run({ email: "new@example.com", passwordless: true })).rejects.toThrow(
      "retry `register` in 1800 seconds"
    );
  });
});
