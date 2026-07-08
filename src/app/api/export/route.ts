/**
 * `POST /api/export`
 *
 * Route handler for exporting approved playlist categories to Spotify as real playlists.
 *
 * This module implements ARCHITECTURE.md §3, §6.4:
 *   - Accepts an array of approved `PlaylistCategory` objects (or `{ categories: PlaylistCategory[] }`).
 *   - Iterates over categories concurrently under `RateLimitPolicy.maxConcurrentRequests` bounds.
 *   - Batches track additions into chunks of ≤ 100 items per request via `exportPlaylistCategory`.
 *   - Catches individual chunk or playlist creation failures and reports partial failure
 *     status per category using AppErrorCode `spotify/export-failed` so users can selectively retry.
 */
import { NextResponse, type NextRequest } from "next/server";
import {
  buildAuthCookieOptions,
  createAppError,
  refreshTokens,
  SESSION_COOKIE_MAX_AGE_SECONDS,
  SESSION_TOKENS_COOKIE,
  signCookieValue,
  verifyCookieValue,
} from "@/lib/spotify/auth";
import { mapConcurrent, spotifyFetch } from "@/lib/spotify/client";
import { DEFAULT_RATE_LIMIT_POLICY, SPOTIFY_API_BASE_URL } from "@/lib/spotify/config";
import { normalizeSpotifyUserProfile } from "@/lib/spotify/normalize";
import { exportPlaylistCategory } from "@/lib/spotify/playlists";
import type {
  AppError,
  CategoryExportResult,
  PlaylistCategory,
  Result,
  SpotifyAuthTokens,
  SpotifyScope,
  SpotifyUserId,
} from "@/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TOKEN_EXPIRY_SKEW_MS = 30_000;

const KNOWN_SPOTIFY_SCOPES: ReadonlySet<SpotifyScope> = new Set<SpotifyScope>([
  "user-library-read",
  "user-read-private",
  "user-read-email",
  "playlist-read-private",
  "playlist-read-collaborative",
  "playlist-modify-private",
  "playlist-modify-public",
]);

interface RouteConfig {
  readonly cookieSecret: string;
}

interface AuthResolution {
  readonly tokens: SpotifyAuthTokens;
  readonly didRefresh: boolean;
}

function readRouteConfig(): RouteConfig | null {
  const cookieSecret = process.env.SPOTIFY_CLIENT_SECRET;
  if (!cookieSecret) {
    return null;
  }
  return { cookieSecret };
}

function appErrorResponse(error: AppError, status: number): NextResponse {
  return NextResponse.json({ ok: false, error }, { status });
}

function clearSessionCookie(response: NextResponse, requestUrl: URL): void {
  response.cookies.set(SESSION_TOKENS_COOKIE, "", buildAuthCookieOptions(0, requestUrl));
}

function isKnownSpotifyScope(value: unknown): value is SpotifyScope {
  return typeof value === "string" && KNOWN_SPOTIFY_SCOPES.has(value as SpotifyScope);
}

function isSpotifyAuthTokens(value: unknown): value is SpotifyAuthTokens {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.accessToken === "string" &&
    candidate.accessToken.length > 0 &&
    typeof candidate.refreshToken === "string" &&
    candidate.refreshToken.length > 0 &&
    candidate.tokenType === "Bearer" &&
    typeof candidate.expiresAt === "number" &&
    Number.isFinite(candidate.expiresAt) &&
    Array.isArray(candidate.scopes) &&
    candidate.scopes.every(isKnownSpotifyScope)
  );
}

function parseTokensFromCookie(rawCookieValue: string): Result<SpotifyAuthTokens, AppError> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawCookieValue) as unknown;
  } catch (cause: unknown) {
    return {
      ok: false,
      error: createAppError("Session token cookie is not valid JSON.", "auth/unauthorized", {
        cause,
        httpStatus: 401,
      }),
    };
  }

  if (!isSpotifyAuthTokens(parsed)) {
    return {
      ok: false,
      error: createAppError("Session token cookie has an invalid shape.", "auth/unauthorized", {
        cause: parsed,
        httpStatus: 401,
      }),
    };
  }

  return { ok: true, value: parsed };
}

function isExpired(expiresAt: number): boolean {
  return expiresAt <= Date.now() + TOKEN_EXPIRY_SKEW_MS;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPlaylistCategory(value: unknown): value is PlaylistCategory {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.id === "string" &&
    value.id.length > 0 &&
    typeof value.name === "string" &&
    value.name.length > 0 &&
    Array.isArray(value.trackIds)
  );
}

async function resolveAuth(
  request: NextRequest,
  config: RouteConfig,
): Promise<Result<AuthResolution, AppError>> {
  const signedTokens = request.cookies.get(SESSION_TOKENS_COOKIE)?.value ?? null;
  if (signedTokens === null) {
    return {
      ok: false,
      error: createAppError("No active auth session was found.", "auth/unauthorized", {
        httpStatus: 401,
      }),
    };
  }

  const verifiedCookie = await verifyCookieValue(signedTokens, config.cookieSecret);
  if (verifiedCookie === null) {
    return {
      ok: false,
      error: createAppError("Auth session cookie failed integrity verification.", "auth/unauthorized", {
        httpStatus: 401,
      }),
    };
  }

  const parsedTokens = parseTokensFromCookie(verifiedCookie);
  if (!parsedTokens.ok) {
    return parsedTokens;
  }

  const currentTokens = parsedTokens.value;
  if (!isExpired(currentTokens.expiresAt)) {
    return { ok: true, value: { tokens: currentTokens, didRefresh: false } };
  }

  const refreshed = await refreshTokens(currentTokens.refreshToken);
  if (!refreshed.ok) {
    return refreshed;
  }

  const nextTokens: SpotifyAuthTokens = {
    ...currentTokens,
    accessToken: refreshed.value.accessToken,
    tokenType: refreshed.value.tokenType,
    expiresAt: refreshed.value.expiresAt,
    refreshToken: refreshed.value.refreshToken ?? currentTokens.refreshToken,
    scopes: refreshed.value.scopes ?? currentTokens.scopes,
  };

  return { ok: true, value: { tokens: nextTokens, didRefresh: true } };
}

async function attachRefreshedCookie(
  response: NextResponse,
  tokens: SpotifyAuthTokens,
  config: RouteConfig,
  requestUrl: URL,
): Promise<void> {
  const signedSession = await signCookieValue(JSON.stringify(tokens), config.cookieSecret);
  response.cookies.set(
    SESSION_TOKENS_COOKIE,
    signedSession,
    buildAuthCookieOptions(SESSION_COOKIE_MAX_AGE_SECONDS, requestUrl),
  );
}

/**
 * `POST /api/export`
 *
 * Accepts an array of approved `PlaylistCategory` objects and exports them to Spotify.
 * Reports partial failure status per category using `spotify/export-failed`.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const config = readRouteConfig();
  if (config === null) {
    return appErrorResponse(
      createAppError("Missing cookie-signing secret for export route.", "unknown", {
        httpStatus: 500,
      }),
      500,
    );
  }

  const authResult = await resolveAuth(request, config);
  if (!authResult.ok) {
    const status = authResult.error.httpStatus ?? 401;
    const response = appErrorResponse(authResult.error, status);
    if (status === 401) {
      clearSessionCookie(response, request.nextUrl);
    }
    return response;
  }

  const { tokens, didRefresh } = authResult.value;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    body = null;
  }

  let categories: readonly PlaylistCategory[] | null = null;
  let customUserId: SpotifyUserId | null = null;

  if (Array.isArray(body)) {
    categories = body as readonly PlaylistCategory[];
  } else if (isRecord(body)) {
    if (Array.isArray(body.categories)) {
      categories = body.categories as readonly PlaylistCategory[];
    }
    if (typeof body.userId === "string" && body.userId.length > 0) {
      customUserId = body.userId as SpotifyUserId;
    }
  }

  if (categories === null || !Array.isArray(categories) || !categories.every(isPlaylistCategory)) {
    return appErrorResponse(
      createAppError("Invalid request body: expected an array of PlaylistCategory objects.", "ai/invalid-response", {
        httpStatus: 400,
      }),
      400,
    );
  }

  let userId: SpotifyUserId;
  if (customUserId !== null) {
    userId = customUserId;
  } else {
    const profileResponse = await spotifyFetch<unknown>(`${SPOTIFY_API_BASE_URL}/me`, {
      accessToken: tokens.accessToken,
    });
    if (!profileResponse.ok) {
      const status = profileResponse.error.httpStatus ?? 502;
      return appErrorResponse(profileResponse.error, status);
    }
    const profileResult = normalizeSpotifyUserProfile(profileResponse.value);
    if (!profileResult.ok) {
      return appErrorResponse(profileResult.error, 502);
    }
    userId = profileResult.value.id;
  }

  const worker = async (
    category: PlaylistCategory,
  ): Promise<Result<CategoryExportResult, AppError>> => {
    const exportResult = await exportPlaylistCategory(
      userId,
      category,
      tokens.accessToken,
    );

    if (exportResult.ok) {
      const successItem: CategoryExportResult = {
        categoryId: category.id,
        category: exportResult.value,
        ok: true,
        exportedPlaylistId: exportResult.value.exportedPlaylistId,
        error: null,
      };
      return { ok: true, value: successItem };
    }

    const error = exportResult.error;
    const exportError =
      error.code === "spotify/export-failed"
        ? error
        : createAppError(
            `Failed to export playlist category '${category.name}': ${error.message}`,
            "spotify/export-failed",
            {
              cause: error.cause ?? error,
              httpStatus: error.httpStatus,
              retryAfterSeconds: error.retryAfterSeconds,
              retryable: error.retryable,
            },
          );

    const failureItem: CategoryExportResult = {
      categoryId: category.id,
      category: category,
      ok: false,
      exportedPlaylistId: null,
      error: exportError,
    };
    return { ok: true, value: failureItem };
  };

  const resultsEnvelope = await mapConcurrent(
    categories,
    DEFAULT_RATE_LIMIT_POLICY.maxConcurrentRequests,
    worker,
  );

  if (!resultsEnvelope.ok) {
    return appErrorResponse(resultsEnvelope.error, 500);
  }

  const exportResults = resultsEnvelope.value;
  const response = NextResponse.json(
    { ok: true, value: exportResults } as Result<readonly CategoryExportResult[], AppError>,
    { status: 200 },
  );

  if (didRefresh) {
    await attachRefreshedCookie(response, tokens, config, request.nextUrl);
  }

  return response;
}
