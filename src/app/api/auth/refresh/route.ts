/**
 * `GET /api/auth/refresh`
 *
 * Verifies the signed token session cookie and refreshes the Spotify access
 * token only when expired (or about to expire). Returns a normalized Result
 * envelope so callers can explicitly branch on auth validity.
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
import type { AppError, Result, SpotifyAuthTokens, SpotifyScope } from "@/types";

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

interface RefreshStatus {
  readonly isAuthenticated: boolean;
  readonly refreshed: boolean;
  readonly accessTokenExpiresAt: number | null;
}

interface RefreshRouteConfig {
  readonly cookieSecret: string;
}

function readRefreshConfig(): RefreshRouteConfig | null {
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

function successResponse(status: RefreshStatus): NextResponse {
  return NextResponse.json({ ok: true, value: status } as Result<RefreshStatus, AppError>, { status: 200 });
}

function unauthorized(error: AppError, requestUrl: URL): NextResponse {
  const response = appErrorResponse(error, 401);
  clearSessionCookie(response, requestUrl);
  return response;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const config = readRefreshConfig();
  if (config === null) {
    return appErrorResponse(
      createAppError("Missing cookie-signing secret for auth refresh route.", "unknown", {
        httpStatus: 500,
      }),
      500,
    );
  }

  const requestUrl = request.nextUrl;

  const signedTokens = request.cookies.get(SESSION_TOKENS_COOKIE)?.value ?? null;
  if (signedTokens === null) {
    return unauthorized(
      createAppError("No active auth session was found.", "auth/unauthorized", {
        httpStatus: 401,
      }),
      requestUrl,
    );
  }

  const verifiedCookie = await verifyCookieValue(signedTokens, config.cookieSecret);
  if (verifiedCookie === null) {
    return unauthorized(
      createAppError("Auth session cookie failed integrity verification.", "auth/unauthorized", {
        httpStatus: 401,
      }),
      requestUrl,
    );
  }

  const parsedTokens = parseTokensFromCookie(verifiedCookie);
  if (!parsedTokens.ok) {
    return unauthorized(parsedTokens.error, requestUrl);
  }

  const currentTokens = parsedTokens.value;
  if (!isExpired(currentTokens.expiresAt)) {
    return successResponse({
      isAuthenticated: true,
      refreshed: false,
      accessTokenExpiresAt: currentTokens.expiresAt,
    });
  }

  const refreshed = await refreshTokens(currentTokens.refreshToken);
  if (!refreshed.ok) {
    if (refreshed.error.code === "auth/unauthorized") {
      return unauthorized(refreshed.error, requestUrl);
    }

    const status = refreshed.error.httpStatus ?? 502;
    return appErrorResponse(refreshed.error, status);
  }

  const nextTokens: SpotifyAuthTokens = {
    ...currentTokens,
    accessToken: refreshed.value.accessToken,
    tokenType: refreshed.value.tokenType,
    expiresAt: refreshed.value.expiresAt,
    refreshToken: refreshed.value.refreshToken ?? currentTokens.refreshToken,
    scopes: refreshed.value.scopes ?? currentTokens.scopes,
  };

  const signedSession = await signCookieValue(JSON.stringify(nextTokens), config.cookieSecret);
  const response = successResponse({
    isAuthenticated: true,
    refreshed: true,
    accessTokenExpiresAt: nextTokens.expiresAt,
  });

  response.cookies.set(
    SESSION_TOKENS_COOKIE,
    signedSession,
    buildAuthCookieOptions(SESSION_COOKIE_MAX_AGE_SECONDS, requestUrl),
  );

  return response;
}
