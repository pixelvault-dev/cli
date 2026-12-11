import { getApiUrl } from "./config.js";
import { CliError } from "./errors.js";

interface RequestOptions {
  method?: string;
  path: string;
  body?: unknown;
  headers?: Record<string, string>;
  formData?: FormData;
  rawBody?: BodyInit;
}

interface ApiError {
  error: { code: string; message: string; [field: string]: unknown };
}

// Identifies the CLI to the API so signups made through it can be attributed to
// this channel (server reads X-PixelVault-Client at register/device-login — see
// pixelvault docs/specs/lead-attribution.md). Keep the version in sync with
// package.json on release (tests/lib/version.test.ts fails if they drift).
export const VERSION = "0.41.0";
const CLIENT_ID = `pixelvault-cli/${VERSION}`;

// The top-level subcommand being run (`upload`, `optimize-video`, …), set by runCli
// before the command body runs. Sent as X-PixelVault-Command so the API can count
// CLI usage per command (its `client_command` event). Only the subcommand name:
// never arguments, file names, flags or values.
let currentCommand: string | undefined;

export function setCurrentCommand(name: string | undefined): void {
  currentCommand = name;
}

/** CliError carrying the API's machine-readable error details. */
export class ApiRequestError extends CliError {
  status: number;
  code?: string;
  retryAfter?: string;
  /** The API's full error object, including code-specific fields such as `used_seconds`. */
  details?: Record<string, unknown>;

  constructor(
    message: string,
    status: number,
    code?: string,
    retryAfter?: string,
    details?: Record<string, unknown>
  ) {
    super(message, 1);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
    this.details = details;
  }
}

export async function apiRequest<T>(
  options: RequestOptions & { auth?: string }
): Promise<T> {
  const res = await apiRawRequest(options);
  return (await res.json()) as T;
}

/**
 * Like apiRequest, but returns the successful Response unread, for endpoints that
 * answer with a non-JSON body (file bytes) and headers the caller needs. Errors
 * still become ApiRequestError from the API's JSON error body.
 */
export async function apiRawRequest(
  options: RequestOptions & { auth?: string }
): Promise<Response> {
  const baseUrl = getApiUrl();
  const url = `${baseUrl}${options.path}`;

  const headers: Record<string, string> = { ...options.headers };

  if (!headers["X-PixelVault-Client"]) {
    headers["X-PixelVault-Client"] = CLIENT_ID;
  }

  if (currentCommand && !headers["X-PixelVault-Command"]) {
    headers["X-PixelVault-Command"] = currentCommand;
  }

  if (options.auth) {
    headers["Authorization"] = `Bearer ${options.auth}`;
  }

  let fetchBody: BodyInit | undefined;

  if (options.formData) {
    fetchBody = options.formData;
  } else if (options.rawBody !== undefined) {
    fetchBody = options.rawBody;
  } else if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    fetchBody = JSON.stringify(options.body);
  }

  let res: Response;
  try {
    const init: RequestInit & { duplex?: "half" } = {
      method: options.method || "GET",
      headers,
      body: fetchBody,
    };
    if (fetchBody instanceof ReadableStream) init.duplex = "half";
    res = await fetch(url, init);
  } catch (err) {
    throw new CliError(
      `Network error: ${err instanceof Error ? err.message : "Failed to connect"}`,
      1
    );
  }

  if (!res.ok) {
    let errorBody: ApiError | undefined;
    try {
      errorBody = (await res.json()) as ApiError;
    } catch {
      // ignore parse failures
    }

    const message =
      errorBody?.error?.message || `HTTP ${res.status}: ${res.statusText}`;
    throw new ApiRequestError(
      message,
      res.status,
      errorBody?.error?.code,
      res.headers?.get?.("Retry-After") ?? undefined,
      errorBody?.error
    );
  }

  return res;
}
