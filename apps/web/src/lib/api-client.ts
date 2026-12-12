import { type ApiError, ApiFailureSchema, ApiSuccessEnvelopeSchema } from "@testpulse/shared";
import type { z } from "zod";
import { startServerWaking } from "./server-waking";

/** Error thrown for non-success API envelopes, carrying the shared error code and request ID. */
export class ApiClientError extends Error {
  readonly status: number;
  readonly error: ApiError;

  constructor(status: number, error: ApiError) {
    super(error.message);
    this.name = "ApiClientError";
    this.status = status;
    this.error = error;
  }
}

export interface ApiClientOptions {
  /** Base URL. Empty string = same origin (`/api/...` proxied by Next.js in the free profile). */
  baseUrl?: string;
  fetch?: typeof fetch;
  /** How long a GET waits for a sleeping API, and how it waits (tests use a fake clock). */
  wake?: WakeOptions;
}

export interface WakeOptions {
  /** Total time to keep retrying a cold start. Defaults to 75 s: the free API takes about a minute to start. */
  budgetMs?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => number;
}

/** Gateway answers a sleeping or starting API gives before the app itself can reply. */
const WAKE_STATUSES = new Set([502, 503, 504]);
const WAKE_BUDGET_MS = 75_000;
const MAX_WAKE_DELAY_MS = 5_000;

function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new DOMException("The operation was aborted.", "AbortError");
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError(signal));
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError(signal as AbortSignal));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

const isAbort = (error: unknown) => error instanceof Error && error.name === "AbortError";

export interface RequestOptions<T extends z.ZodType> {
  path: string;
  schema: T;
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
  parseEnvelope?: boolean;
  /** Opt-in for documented endpoints whose success body is not wrapped. */
  rawSuccess?: boolean;
}

/**
 * Typed API client used by every React Query hook (frontend skill §1). Sends cookies, parses the
 * shared envelope with Zod, and throws `ApiClientError` for failures. Session refresh on 401 is
 * added in P03-S01.
 *
 * A GET that meets a sleeping API (a 502, 503 or 504 without an API error body or with Retry-After, or no connection
 * at all) is retried
 * with backoff for up to the wake budget while the app shows "Waking up the server…". Writes are never retried, so a
 * request that may have reached the API is never sent twice.
 */
export function createApiClient({ baseUrl = "", fetch: fetchImpl = fetch, wake = {} }: ApiClientOptions = {}) {
  const { budgetMs = WAKE_BUDGET_MS, sleep = defaultSleep, now = Date.now } = wake;
  return async function request<T extends z.ZodType>({
    path,
    schema,
    method = "GET",
    body,
    signal,
    parseEnvelope = false,
    rawSuccess = false,
  }: RequestOptions<T>): Promise<z.infer<T>> {
    const send = () =>
      fetchImpl(`${baseUrl}${path}`, {
        method,
        credentials: "include",
        headers:
          body === undefined
            ? { accept: "application/json" }
            : { "content-type": "application/json", accept: "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        ...(signal ? { signal } : {}),
      });

    const started = now();
    let attempt = 0;
    let stopWaking: (() => void) | undefined;
    // Waits before the next try, or returns false when a sleeping API has used up the wake budget.
    const waitForWake = async () => {
      if (method !== "GET" || signal?.aborted) return false;
      const delay = Math.min(1_000 * 2 ** attempt, MAX_WAKE_DELAY_MS);
      if (now() - started + delay > budgetMs) return false;
      stopWaking ??= startServerWaking();
      attempt++;
      await sleep(delay, signal);
      return true;
    };

    let response: Response;
    let json: unknown;
    try {
      for (;;) {
        try {
          response = await send();
        } catch (error) {
          if (!isAbort(error) && (await waitForWake())) continue;
          throw error;
        }
        if (response.status === 204) break;
        json = await response.json().catch(() => undefined);
        // A gateway page (no API error body) or an explicit Retry-After means the API is not up yet.
        const coldStart =
          WAKE_STATUSES.has(response.status) &&
          (response.headers.has("retry-after") || !ApiFailureSchema.safeParse(json).success);
        if (coldStart && (await waitForWake())) continue;
        break;
      }
    } finally {
      stopWaking?.();
    }

    if (response.status === 204) {
      const empty = schema.safeParse(undefined);
      if (empty.success) return empty.data;
      throw new ApiClientError(response.status, {
        code: "INTERNAL",
        message: `Unexpected empty response from ${method} ${path} (HTTP 204)`,
      });
    }

    const failure = ApiFailureSchema.safeParse(json);
    if (failure.success) {
      throw new ApiClientError(response.status, failure.data.error);
    }
    const envelope = ApiSuccessEnvelopeSchema.safeParse(json);
    const payload = rawSuccess
      ? response.ok
        ? schema.safeParse(json)
        : undefined
      : envelope.success
        ? schema.safeParse(parseEnvelope ? json : envelope.data.data)
        : undefined;
    if (!payload?.success) {
      throw new ApiClientError(response.status, {
        code: "INTERNAL",
        message: `Unexpected response from ${method} ${path} (HTTP ${response.status})`,
      });
    }
    return payload.data;
  };
}
