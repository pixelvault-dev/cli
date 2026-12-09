import { defineCommand } from "citty";
import { apiRequest } from "../lib/client.js";
import { readConfig, updateConfig } from "../lib/config.js";
import { prompt, promptPassword } from "../lib/prompt.js";
import { CliError } from "../lib/errors.js";
import { stderr } from "../lib/output.js";

interface LoginResponse {
  data: {
    token: string;
    account_id: string;
    email: string;
    email_verified: boolean;
  };
}

interface RotateKeyResponse {
  data: {
    key_id: string;
    api_key: string;
    project_id: string;
    environment: string;
  };
}

interface ProjectsResponse {
  data: Array<{ id: string; name: string }>;
}

interface DeviceCompleteResponse {
  data: {
    account_id: string;
    key_id: string;
    api_key: string;
    project_id: string;
    email: string;
    email_verified: boolean;
  };
}

// Dashboard label for keys minted by code sign-in, so the user can tell them
// apart from desktop/MCP keys and revoke them alone.
const KEY_LABEL = "PixelVault CLI";

export default defineCommand({
  meta: {
    name: "login",
    description:
      "Sign in, or create a free account if the email has none. Without --password, emails a 6-digit sign-in code (works for GitHub/Google sign-ups too)",
  },
  args: {
    email: {
      type: "string",
      description: "Email address",
    },
    password: {
      type: "string",
      description: "Password (omit to sign in with an emailed code instead)",
    },
    code: {
      type: "string",
      description: "The 6-digit sign-in code from the email (finishes a code sign-in started without --code)",
    },
  },
  async run({ args }) {
    const interactive = Boolean(process.stdin.isTTY);

    // Headless (agent) runs never block on a prompt: missing --email is an error.
    const email = args.email || (interactive ? await prompt("Email: ") : "");
    if (!email) {
      throw new CliError("Email is required. Pass --email <email>.", 1);
    }

    if (args.code) {
      await completeCodeLogin(email, args.code);
      return;
    }

    // Precedence: --password > interactive prompt (blank = emailed code) >
    // headless default (emailed code, the only sign-in an OAuth account has).
    const password =
      args.password ||
      (interactive
        ? await promptPassword("Password (leave blank to get a sign-in code by email): ")
        : "");

    if (password) {
      await passwordLogin(email, password);
      return;
    }

    stderr("Sending sign-in code...");
    await apiRequest<{ data: { sent: boolean } }>({
      method: "POST",
      path: "/v1/auth/device/start",
      body: { email, attribution: { source: "cli" } },
    });

    if (!interactive) {
      stderr(`Sign-in code sent to ${email} (valid 10 minutes).`);
      stderr("Ask the account owner for the 6-digit code, then run:");
      stderr(`  pixelvault login --email ${email} --code <code>`);
      return;
    }

    const code = await prompt(`Enter the 6-digit code sent to ${email}: `);
    if (!code) {
      throw new CliError(
        `No code entered. Finish later with: pixelvault login --email ${email} --code <code>`,
        1
      );
    }
    await completeCodeLogin(email, code);
  },
});

async function completeCodeLogin(email: string, code: string): Promise<void> {
  const res = await apiRequest<DeviceCompleteResponse>({
    method: "POST",
    path: "/v1/auth/device/complete",
    body: { email, code: code.trim(), label: KEY_LABEL },
  });

  updateConfig({
    api_key: res.data.api_key,
    default_project: res.data.project_id,
    email: res.data.email,
  });

  stderr(`Logged in. API key saved to ~/.pixelvault/config.json`);
  stderr(`Email: ${res.data.email}`);
  stderr(`Project: ${res.data.project_id}`);
}

async function passwordLogin(email: string, password: string): Promise<void> {
  stderr("Logging in...");

  // Step 1: Login to get JWT
  const loginRes = await apiRequest<LoginResponse>({
    method: "POST",
    path: "/v1/auth/login",
    body: { email, password },
  });

  const token = loginRes.data.token;

  // Step 2: Get projects to find default project ID
  let projectId: string | undefined;
  try {
    const projectsRes = await apiRequest<ProjectsResponse>({
      method: "GET",
      path: "/v1/projects",
      auth: token,
    });
    projectId = projectsRes.data[0]?.id;
  } catch {
    // Projects endpoint may not exist yet — continue without project ID
  }

  // Step 3: Rotate key to get a fresh API key
  if (projectId) {
    const rotateRes = await apiRequest<RotateKeyResponse>({
      method: "POST",
      path: "/v1/auth/rotate-key",
      auth: token,
      body: { project_id: projectId },
    });

    updateConfig({
      api_key: rotateRes.data.api_key,
      default_project: projectId,
      email: loginRes.data.email,
    });

    stderr(`Logged in. API key saved to ~/.pixelvault/config.json`);
    stderr(`Email: ${loginRes.data.email}`);
    stderr(`Project: ${projectId}`);
  } else {
    // Fallback: save JWT for manual key setup
    stderr(`Logged in as ${loginRes.data.email}.`);
    stderr(
      `Could not auto-configure API key. Set PIXELVAULT_API_KEY manually.`
    );
    // Any saved key/project may be from a previous account; drop the project
    // so whoami doesn't pair it with this email, and flag the key.
    updateConfig({ email: loginRes.data.email, default_project: undefined });
    if (readConfig().api_key) {
      stderr("Warning: the saved api_key may belong to a previous login. Replace it with `pixelvault config set api_key <key>`.");
    }
  }
}
