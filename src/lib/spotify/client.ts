/**
 * Spotify Web API fetch wrapper with rate limiting, pagination, and token renewal.
 *
 * This module is the `client.ts` node described in ARCHITECTURE.md §3, §6.3:
 * it provides a customized fetch wrapper `spotifyFetch<T>` implementing:
 *   - HTTP 429 catch & authoritative `Retry-After` header respect
 *   - Exponential backoff with random jitter when Retry-After is absent
 *   - Automatic retries up to `RateLimitPolicy.maxRetries`
 *   - HTTP 401 interception triggering token renewal (`/api/auth/refresh`)
 *   - Normalized `Result<T, AppError>` return envelopes with closed `AppErrorCode`s
 *   - Pagination and concurrency limiting helpers (`paginateSpotify`, `mapConcurrent`)
 */
import type { AppError, Paginated, RateLimitPolicy, Result } from "@/types";
import { createAppError } from "@/lib/spotify/auth";
import { DEFAULT_RATE_LIMIT_POLICY, SPOTIFY_API_BASE_URL } from "@/lib/spotify/config";

/* -------------------------------------------------------------------------- */
/*  Types & Options                                                            */
/* -------------------------------------------------------------------------- */

export interface SpotifyFetchOptions extends Omit<RequestInit, "signal"> {
  readonly accessToken?: string;
  readonly policy?: RateLimitPolicy;
  readonly refreshUrl?: string;
  readonly onTokenRefresh?: () => Promise<string | null | void> | string | null | void;
  readonly signal?: AbortSignal | null;
}

/* -------------------------------------------------------------------------- */
/*  Helper Functions                                                           */
/* -------------------------------------------------------------------------- */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function resolveSpotifyUrl(input: string | URL): string {
  if (typeof input !== "string") {
    return input.toString();
  }
  if (input.startsWith("http://") || input.startsWith("https://")) {
    return input;
  }
  const normalizedPath = input.startsWith("/") ? input : `/${input}`;
  return `${SPOTIFY_API_BASE_URL}${normalizedPath}`;
}

function buildRequestHeaders(customHeaders?: HeadersInit, accessToken?: string): Headers {
  const headers = new Headers(customHeaders);
  if (!headers.has("Accept")) {
    headers.set("Accept", "application/json");
  }
  if (accessToken !== undefined && accessToken.length > 0) {
    headers.set("Authorization", `Bearer ${accessToken}`);
  }
  return headers;
}

function parseRetryAfterSeconds(response: Response): number | null {
  const header = response.headers.get("retry-after");
  if (header === null) {
    return null;
  }
  const seconds = Number.parseInt(header, 10);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

function extractSpotifyErrorMessage(payload: unknown, fallback: string): string {
  if (isRecord(payload)) {
    if (isRecord(payload.error)) {
      const message = payload.error.message;
      if (typeof message === "string" && message.length > 0) {
        return message;
      }
    }
    const description = payload.error_description;
    if (typeof description === "string" && description.length > 0) {
      return description;
    }
    const error = payload.error;
    if (typeof error === "string" && error.length > 0) {
      return error;
    }
    const message = payload.message;
    if (typeof message === "string" && message.length > 0) {
      return message;
    }
  }
  return fallback;
}

function sleep(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error("Aborted"));
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      cleanup();
      reject(signal?.reason ?? new Error("Aborted"));
    };
    const cleanup = (): void => {
      if (signal) {
        signal.removeEventListener("abort", onAbort);
      }
    };
    if (signal) {
      signal.addEventListener("abort", onAbort);
    }
  });
}

/**
 * Calculates exponential backoff with random jitter for 429 rate limiting
 * when no authoritative `Retry-After` header is returned by Spotify.
 */
export function calculateBackoffMs(attempt: number, policy: RateLimitPolicy): number {
  const exponential = policy.baseBackoffMs * Math.pow(2, attempt);
  const capped = Math.min(exponential, policy.maxBackoffMs);
  const jitter = capped * policy.jitterRatio * Math.random();
  return Math.min(capped + jitter, policy.maxBackoffMs);
}

function getAuthRefreshUrl(customUrl?: string): string {
  if (customUrl !== undefined && customUrl.length > 0) {
    return customUrl;
  }
  if (typeof window !== "undefined") {
    return "/api/auth/refresh";
  }
  const redirectUri = process.env.SPOTIFY_REDIRECT_URI;
  if (typeof redirectUri === "string" && redirectUri.length > 0) {
    try {
      const parsed = new URL(redirectUri);
      return `${parsed.origin}/api/auth/refresh`;
    } catch {
      // ignore malformed URL
    }
  }
  return "http://127.0.0.1:3000/api/auth/refresh";
}

function extractCookieHeader(headers?: HeadersInit): string | null {
  if (!headers) {
    return null;
  }
  if (headers instanceof Headers) {
    return headers.get("cookie") ?? headers.get("Cookie");
  }
  if (Array.isArray(headers)) {
    for (const [key, value] of headers) {
      if (key.toLowerCase() === "cookie") {
        return value;
      }
    }
    return null;
  }
  if (typeof headers === "object") {
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() === "cookie" && typeof value === "string") {
        return value;
      }
    }
  }
  return null;
}

async function triggerTokenRenewal(
  refreshUrl: string | undefined,
  headers?: HeadersInit,
): Promise<Result<string | null, AppError>> {
  const url = getAuthRefreshUrl(refreshUrl);
  const cookieHeader = extractCookieHeader(headers);
  const requestHeaders = new Headers();
  requestHeaders.set("Accept", "application/json");
  if (cookieHeader !== null) {
    requestHeaders.set("Cookie", cookieHeader);
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      headers: requestHeaders,
      credentials: "include",
      cache: "no-store",
    });
  } catch (cause: unknown) {
    return {
      ok: false,
      error: createAppError("Network failure during automatic token renewal.", "auth/token-refresh-failed", {
        cause,
        retryable: false,
      }),
    };
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const message = extractSpotifyErrorMessage(payload, `Token renewal failed with HTTP ${response.status}`);
    return {
      ok: false,
      error: createAppError(message, "auth/token-refresh-failed", {
        cause: payload,
        httpStatus: response.status,
        retryable: false,
      }),
    };
  }

  if (isRecord(payload)) {
    if (typeof payload.accessToken === "string" && payload.accessToken.length > 0) {
      return { ok: true, value: payload.accessToken };
    }
    if (typeof payload.access_token === "string" && payload.access_token.length > 0) {
      return { ok: true, value: payload.access_token };
    }
    if (isRecord(payload.value)) {
      if (typeof payload.value.accessToken === "string" && payload.value.accessToken.length > 0) {
        return { ok: true, value: payload.value.accessToken };
      }
      if (typeof payload.value.access_token === "string" && payload.value.access_token.length > 0) {
        return { ok: true, value: payload.value.access_token };
      }
    }
  }

  return { ok: true, value: null };
}

/* -------------------------------------------------------------------------- */
/*  Core Fetch Wrapper                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Customized fetch wrapper for the Spotify Web API.
 * Implements 429 rate-limit backoff (honoring `Retry-After` or exponential backoff
 * with jitter), 401 token renewal interception, and normalized Result envelopes.
 */
export async function spotifyFetch<T>(
  url: string | URL,
  options: SpotifyFetchOptions = {},
): Promise<Result<T, AppError>> {
  const targetUrl = resolveSpotifyUrl(url);
  const policy = options.policy ?? DEFAULT_RATE_LIMIT_POLICY;
  const currentHeaders = buildRequestHeaders(options.headers, options.accessToken);

  let attempt = 0;
  let hasRefreshedToken = false;

  while (true) {
    let response: Response;
    console.log(`[spotifyFetch] attempt=${attempt} url=${targetUrl} hasRefreshedToken=${hasRefreshedToken}`);
    try {
      response = await fetch(targetUrl, {
        ...options,
        headers: currentHeaders,
        signal: options.signal,
      });
    } catch (cause: unknown) {
      console.error(`[spotifyFetch] Network error for ${targetUrl}:`, cause);
      return {
        ok: false,
        error: createAppError("Network failure during Spotify API request.", "spotify/request-failed", {
          cause,
          retryable: true,
        }),
      };
    }
    console.log(`[spotifyFetch] Response status=${response.status} for ${targetUrl}`);

    if (response.status === 429) {
      const retryAfterSeconds = parseRetryAfterSeconds(response);

      if (attempt >= policy.maxRetries) {
        let payload: unknown;
        try {
          payload = await response.json();
        } catch {
          payload = null;
        }
        const message = extractSpotifyErrorMessage(
          payload,
          "Exceeded maximum retries for Spotify rate limiting.",
        );
        return {
          ok: false,
          error: createAppError(message, "spotify/rate-limited", {
            cause: payload,
            httpStatus: 429,
            retryAfterSeconds,
            retryable: true,
          }),
        };
      }

      const waitMs =
        retryAfterSeconds !== null
          ? retryAfterSeconds * 1000
          : calculateBackoffMs(attempt, policy);

      console.log(`[spotifyFetch] 429 rate limit hit. retryAfterSeconds=${retryAfterSeconds}, waitMs=${waitMs}, maxBackoffMs=${policy.maxBackoffMs}`);

      if (waitMs > policy.maxBackoffMs) {
        let payload: unknown;
        try {
          payload = await response.json();
        } catch {
          payload = null;
        }
        const message = retryAfterSeconds !== null
          ? `Spotify rate limit exceeded. Please try again after ${retryAfterSeconds} seconds.`
          : "Spotify rate limit exceeded and required wait time exceeds maximum allowed backoff.";
        console.error(`[spotifyFetch] Bailing out of 429: ${message}`);
        return {
          ok: false,
          error: createAppError(message, "spotify/rate-limited", {
            cause: payload,
            httpStatus: 429,
            retryAfterSeconds,
            retryable: true,
          }),
        };
      }

      try {
        await sleep(waitMs, options.signal);
      } catch (cause: unknown) {
        return {
          ok: false,
          error: createAppError("Spotify rate-limit backoff sleep was aborted.", "spotify/request-failed", {
            cause,
            httpStatus: 429,
            retryable: false,
          }),
        };
      }

      attempt += 1;
      continue;
    }

    if (response.status === 401) {
      console.log(`[spotifyFetch] Got 401 for ${targetUrl}. hasRefreshedToken=${hasRefreshedToken}`);
      if (hasRefreshedToken) {
        let payload: unknown;
        try {
          payload = await response.json();
        } catch {
          payload = null;
        }
        const message = extractSpotifyErrorMessage(
          payload,
          "Spotify request unauthorized after token renewal attempt.",
        );
        console.error(`[spotifyFetch] 401 after refresh, giving up: ${message}`);
        return {
          ok: false,
          error: createAppError(message, "auth/unauthorized", {
            cause: payload,
            httpStatus: 401,
            retryable: false,
          }),
        };
      }

      hasRefreshedToken = true;

      if (options.onTokenRefresh !== undefined) {
        console.log("[spotifyFetch] Using custom onTokenRefresh callback...");
        try {
          const newToken = await options.onTokenRefresh();
          if (typeof newToken === "string" && newToken.length > 0) {
            currentHeaders.set("Authorization", `Bearer ${newToken}`);
          }
        } catch (cause: unknown) {
          return {
            ok: false,
            error: createAppError("Custom token refresh callback failed.", "auth/token-refresh-failed", {
              cause,
              httpStatus: 401,
              retryable: false,
            }),
          };
        }
      } else {
        console.log("[spotifyFetch] Calling triggerTokenRenewal (server-side self-request)...");
        const renewalResult = await triggerTokenRenewal(options.refreshUrl, options.headers);
        console.log("[spotifyFetch] triggerTokenRenewal result ok:", renewalResult.ok);
        if (!renewalResult.ok) {
          if (renewalResult.error.code === "auth/unauthorized") {
            return {
              ok: false,
              error: renewalResult.error,
            };
          }
          return {
            ok: false,
            error: createAppError(renewalResult.error.message, "auth/token-refresh-failed", {
              cause: renewalResult.error.cause ?? renewalResult.error,
              httpStatus: renewalResult.error.httpStatus ?? 401,
              retryable: false,
            }),
          };
        }
        if (typeof renewalResult.value === "string" && renewalResult.value.length > 0) {
          currentHeaders.set("Authorization", `Bearer ${renewalResult.value}`);
        }
      }

      continue;
    }

    if (response.ok) {
      if (response.status === 204) {
        return { ok: true, value: undefined as unknown as T };
      }
      const text = await response.text();
      if (text.length === 0) {
        return { ok: true, value: undefined as unknown as T };
      }
      try {
        const parsed: unknown = JSON.parse(text);
        return { ok: true, value: parsed as T };
      } catch (cause: unknown) {
        return {
          ok: false,
          error: createAppError("Failed to parse Spotify API JSON response body.", "spotify/request-failed", {
            cause,
            httpStatus: response.status,
            retryable: false,
          }),
        };
      }
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    const message = extractSpotifyErrorMessage(
      payload,
      `Spotify API request failed with HTTP ${response.status}`,
    );
    if (response.status === 403 || response.status === 401 || response.status >= 400) {
      console.error(`[spotifyFetch] API Error ${response.status} (${message}) for ${targetUrl}:`, JSON.stringify(payload));
    }
    return {
      ok: false,
      error: createAppError(message, "spotify/request-failed", {
        cause: payload,
        httpStatus: response.status,
        retryAfterSeconds: null,
        retryable: response.status >= 500,
      }),
    };
  }
}

/* -------------------------------------------------------------------------- */
/*  Pagination & Concurrency Helpers                                           */
/* -------------------------------------------------------------------------- */

/**
 * Paginates through a Spotify collection endpoint returning `Paginated<T>`.
 * Loops until `next` is null, accumulating items and invoking an optional progress callback.
 */
export async function paginateSpotify<T>(
  url: string | URL,
  options: SpotifyFetchOptions = {},
  onPage?: (page: Paginated<T>, accumulatedCount: number) => void | Promise<void>,
): Promise<Result<readonly T[], AppError>> {
  const accumulated: T[] = [];
  let currentUrl: string | null = typeof url === "string" ? url : url.toString();

  while (currentUrl !== null) {
    const pageResult: Result<Paginated<T>, AppError> = await spotifyFetch<Paginated<T>>(currentUrl, options);
    if (!pageResult.ok) {
      if (
        pageResult.error.code === "auth/unauthorized" ||
        pageResult.error.code === "spotify/rate-limited" ||
        pageResult.error.code === "auth/token-refresh-failed"
      ) {
        return pageResult;
      }
      return {
        ok: false,
        error: createAppError(
          `Spotify pagination failed: ${pageResult.error.message}`,
          "spotify/pagination-failed",
          {
            cause: pageResult.error.cause ?? pageResult.error,
            httpStatus: pageResult.error.httpStatus,
            retryAfterSeconds: pageResult.error.retryAfterSeconds,
            retryable: pageResult.error.retryable,
          },
        ),
      };
    }

    const page: Paginated<T> = pageResult.value;
    for (let index = 0; index < page.items.length; index += 1) {
      const item = page.items[index];
      if (item !== undefined) {
        accumulated.push(item);
      }
    }

    if (onPage !== undefined) {
      try {
        await onPage(page, accumulated.length);
      } catch (cause: unknown) {
        return {
          ok: false,
          error: createAppError("Pagination callback threw an exception.", "spotify/pagination-failed", {
            cause,
            retryable: false,
          }),
        };
      }
    }

    currentUrl = page.next;
  }

  return { ok: true, value: accumulated };
}

/**
 * Executes async tasks with bounded concurrency (e.g. up to `RateLimitPolicy.maxConcurrentRequests`).
 * Stops early if any task returns an error.
 */
export async function mapConcurrent<T, R>(
  items: readonly T[],
  maxConcurrent: number,
  worker: (item: T, index: number) => Promise<Result<R, AppError>>,
): Promise<Result<readonly R[], AppError>> {
  if (items.length === 0) {
    return { ok: true, value: [] };
  }
  const limit = Math.max(1, Math.floor(maxConcurrent));
  const results: R[] = new Array<R>(items.length);
  let nextIndex = 0;
  let firstError: AppError | null = null;

  const runWorker = async (): Promise<void> => {
    while (nextIndex < items.length && firstError === null) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      const item = items[currentIndex];
      if (item === undefined) {
        continue;
      }
      const result = await worker(item, currentIndex);
      if (!result.ok) {
        if (firstError === null) {
          firstError = result.error;
        }
        return;
      }
      results[currentIndex] = result.value;
    }
  };

  const workerPromises: Promise<void>[] = [];
  const concurrency = Math.min(limit, items.length);
  for (let index = 0; index < concurrency; index += 1) {
    workerPromises.push(runWorker());
  }

  await Promise.all(workerPromises);

  if (firstError !== null) {
    return { ok: false, error: firstError };
  }

  return { ok: true, value: results };
}
