/**
 * `GET /api/library` and `POST /api/library`
 *
 * Route handler exposing the Spotify Liked Songs library scraper and audio-feature
 * hydrator (`src/lib/spotify/library.ts`) to the frontend client.
 *
 * - `GET`: Scrapes the user's Liked Songs library across all paginated pages.
 *   If query parameter `?hydrate=true` (or `?features=true`) is passed, it also
 *   batches queries to `/audio-features` and merges sonic profile data into the tracks.
 * - `POST`: Accepts `{ tracks: SpotifyTrack[] }` to hydrate audio features on
 *   demand for an already-cached list of tracks (used by sonic-profile clustering).
 *
 * Automatically verifies session cookies and refreshes expired access tokens.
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
import { fetchUserLibrary, hydrateAudioFeatures } from "@/lib/spotify/library";
import type { AppError, Result, SpotifyAuthTokens, SpotifyScope, SpotifyTrack } from "@/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TOKEN_EXPIRY_SKEW_MS = 30_000;

const KNOWN_SPOTIFY_SCOPES: ReadonlySet<SpotifyScope> = new Set<SpotifyScope>([
  "user-library-read",
  "user-read-private",
  "user-read-email",
  "playlist-read-private",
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
 * `GET /api/library`
 *
 * Scrapes all liked songs. Pass `?hydrate=true` or `?features=true` to also
 * hydrate audio features in the same request.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const config = readRouteConfig();
  if (config === null) {
    return appErrorResponse(
      createAppError("Missing cookie-signing secret for library route.", "unknown", {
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
  const searchParams = request.nextUrl.searchParams;
  const shouldHydrate = searchParams.get("hydrate") === "true" || searchParams.get("features") === "true";

  const libraryResult = await fetchUserLibrary(tokens.accessToken);
  if (!libraryResult.ok) {
    const status = libraryResult.error.httpStatus ?? 502;
    console.error(
      "[api/library] Library fetch failed:",
      libraryResult.error.message,
      libraryResult.error.cause !== null ? libraryResult.error.cause : "(no cause)",
    );
    return appErrorResponse(libraryResult.error, status);
  }

  const { tracks: scrapedTracks, spotifyReportedTotal, pagesFetched } = libraryResult.value;
  const skippedCount = Math.max(0, spotifyReportedTotal - scrapedTracks.length);

  // Server-side sync summary for developer diagnostics
  console.log(
    `[api/library] Sync complete: ${scrapedTracks.length} / ${spotifyReportedTotal} tracks normalized ` +
    `(${skippedCount} skipped, ${pagesFetched} pages fetched, hydrate=${shouldHydrate})`,
  );

  let finalTracks: readonly SpotifyTrack[] = scrapedTracks;
  let didHydrate = false;
  if (shouldHydrate) {
    const hydratedResult = await hydrateAudioFeatures(finalTracks, tokens.accessToken);
    if (!hydratedResult.ok) {
      if (hydratedResult.error.httpStatus === 403) {
        console.warn(
          "[api/library] Audio-feature hydration unavailable; continuing with minimal metadata:",
          hydratedResult.error.message,
        );
      } else {
        const status = hydratedResult.error.httpStatus ?? 502;
        return appErrorResponse(hydratedResult.error, status);
      }
    } else {
      finalTracks = hydratedResult.value;
      didHydrate = true;
    }
  }

  const response = NextResponse.json(
    {
      ok: true,
      value: finalTracks,
      syncMeta: {
        spotifyReportedTotal,
        normalizedCount: scrapedTracks.length,
        skippedCount,
        pagesFetched,
        hydrated: didHydrate,
      },
    },
    { status: 200 },
  );
  if (didRefresh) {
    await attachRefreshedCookie(response, tokens, config, request.nextUrl);
  }

  return response;
}

/**
 * `POST /api/library`
 *
 * Hydrates audio features for an incoming list of tracks `{ tracks: SpotifyTrack[] }`.
 * If no tracks are provided, falls back to scraping + hydrating the full library.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const config = readRouteConfig();
  if (config === null) {
    return appErrorResponse(
      createAppError("Missing cookie-signing secret for library route.", "unknown", {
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

  let tracksToHydrate: readonly SpotifyTrack[] | null = null;
  if (isRecord(body) && Array.isArray(body.tracks)) {
    tracksToHydrate = body.tracks as readonly SpotifyTrack[];
  }

  if (tracksToHydrate === null) {
    const libraryResult = await fetchUserLibrary(tokens.accessToken);
    if (!libraryResult.ok) {
      const status = libraryResult.error.httpStatus ?? 502;
      return appErrorResponse(libraryResult.error, status);
    }
    tracksToHydrate = libraryResult.value.tracks;
  }

  const hydratedResult = await hydrateAudioFeatures(tracksToHydrate, tokens.accessToken);
  if (!hydratedResult.ok) {
    const status = hydratedResult.error.httpStatus ?? 502;
    return appErrorResponse(hydratedResult.error, status);
  }

  const response = NextResponse.json({ ok: true, value: hydratedResult.value } as Result<readonly SpotifyTrack[], AppError>, { status: 200 });
  if (didRefresh) {
    await attachRefreshedCookie(response, tokens, config, request.nextUrl);
  }

  return response;
}
