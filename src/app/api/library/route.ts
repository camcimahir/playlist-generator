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
import {
  fetchAvailableSources,
  fetchLibrarySources,
  hydrateAudioFeatures,
} from "@/lib/spotify/library";
import type { AppError, Result, SpotifyAuthTokens, SpotifyScope, SpotifyTrack } from "@/types";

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

  const isModeSources =
    searchParams.get("mode") === "sources" ||
    searchParams.get("sources") === "true" ||
    searchParams.get("mode") === "playlists";

  if (isModeSources) {
    const sourcesResult = await fetchAvailableSources(tokens.accessToken);
    if (!sourcesResult.ok) {
      const status = sourcesResult.error.httpStatus ?? 502;
      return appErrorResponse(sourcesResult.error, status);
    }
    const response = NextResponse.json({ ok: true, value: sourcesResult.value }, { status: 200 });
    if (didRefresh) {
      await attachRefreshedCookie(response, tokens, config, request.nextUrl);
    }
    return response;
  }

  const shouldHydrate = searchParams.get("hydrate") === "true" || searchParams.get("features") === "true";

  const rawSourceIds = searchParams.get("sourceIds") ?? searchParams.get("selectedSourceIds");
  const selectedSourceIds: readonly string[] =
    rawSourceIds !== null && rawSourceIds.trim().length > 0
      ? rawSourceIds.split(",").map((id) => id.trim()).filter((id) => id.length > 0)
      : ["liked-songs"];

  const libraryResult = await fetchLibrarySources(tokens.accessToken, selectedSourceIds);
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
    `[api/library] Sync complete (${selectedSourceIds.join(",")}): ${scrapedTracks.length} / ${spotifyReportedTotal} tracks normalized ` +
    `(${skippedCount} skipped, ${pagesFetched} pages fetched, hydrate=${shouldHydrate})`,
  );

  let finalTracks: readonly SpotifyTrack[] = scrapedTracks;
  let didHydrate = false;
  let sonicProfileDisabled = false;
  if (shouldHydrate) {
    const hydratedResult = await hydrateAudioFeatures(finalTracks, tokens.accessToken);
    if (!hydratedResult.ok) {
      if (hydratedResult.error.httpStatus === 403) {
        console.warn(
          "[api/library] Audio-feature hydration unavailable; continuing with minimal metadata:",
          hydratedResult.error.message,
        );
        sonicProfileDisabled = true;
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
        sonicProfileDisabled,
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
 * Hydrates audio features for an incoming list of tracks `{ tracks: SpotifyTrack[] }`
 * OR executes Mode 1 (fetch sources) / Mode 2 (sync selected sources) if specified in body.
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

  if (
    isRecord(body) &&
    (body.mode === "sources" || body.sources === true || body.mode === "playlists")
  ) {
    const sourcesResult = await fetchAvailableSources(tokens.accessToken);
    if (!sourcesResult.ok) {
      const status = sourcesResult.error.httpStatus ?? 502;
      return appErrorResponse(sourcesResult.error, status);
    }
    const response = NextResponse.json({ ok: true, value: sourcesResult.value }, { status: 200 });
    if (didRefresh) {
      await attachRefreshedCookie(response, tokens, config, request.nextUrl);
    }
    return response;
  }

  let selectedSourceIds: readonly string[] | null = null;
  if (isRecord(body)) {
    if (Array.isArray(body.selectedSourceIds)) {
      selectedSourceIds = body.selectedSourceIds.filter(
        (id): id is string => typeof id === "string" && id.trim().length > 0,
      );
    } else if (Array.isArray(body.sourceIds)) {
      selectedSourceIds = body.sourceIds.filter(
        (id): id is string => typeof id === "string" && id.trim().length > 0,
      );
    }
  }

  let tracksToHydrate: readonly SpotifyTrack[] | null = null;
  if (isRecord(body) && Array.isArray(body.tracks)) {
    tracksToHydrate = body.tracks as readonly SpotifyTrack[];
  }

  const shouldHydrate =
    (isRecord(body) && (body.hydrate === true || body.features === true)) ||
    request.nextUrl.searchParams.get("hydrate") === "true" ||
    request.nextUrl.searchParams.get("features") === "true";

  const wantsStream =
    request.nextUrl.searchParams.get("stream") === "1" ||
    (request.headers.get("accept") ?? "").includes("application/x-ndjson");

  if (tracksToHydrate === null || selectedSourceIds !== null) {
    const sourceIdsToSync = selectedSourceIds !== null && selectedSourceIds.length > 0 ? selectedSourceIds : ["liked-songs"];

    // Streaming mode (opt-in): emits NDJSON progress lines after every fetched
    // page, then a final `{"type":"result",...}` line. Lets the dashboard show
    // a live percentage during long multi-source syncs.
    if (wantsStream) {
      const encoder = new TextEncoder();
      const accessToken = tokens.accessToken;
      const stream = new ReadableStream<Uint8Array>({
        start(controller): void {
          const writeLine = (payload: unknown): void => {
            controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
          };

          void (async (): Promise<void> => {
            try {
              const libraryResult = await fetchLibrarySources(
                accessToken,
                sourceIdsToSync,
                (tracksLoaded, totalTracks) => {
                  writeLine({
                    type: "progress",
                    stage: "fetching-library",
                    tracksLoaded,
                    totalTracks,
                  });
                },
              );

              if (!libraryResult.ok) {
                writeLine({ type: "result", ok: false, error: libraryResult.error });
                return;
              }

              const { tracks: scrapedTracks, spotifyReportedTotal, pagesFetched } = libraryResult.value;
              const skippedCount = Math.max(0, spotifyReportedTotal - scrapedTracks.length);

              let finalTracks: readonly SpotifyTrack[] = scrapedTracks;
              let didHydrate = false;
              let sonicProfileDisabled = false;
              if (shouldHydrate) {
                writeLine({
                  type: "progress",
                  stage: "hydrating-features",
                  tracksLoaded: scrapedTracks.length,
                  totalTracks: scrapedTracks.length,
                });
                const hydratedResult = await hydrateAudioFeatures(finalTracks, accessToken);
                if (!hydratedResult.ok) {
                  if (hydratedResult.error.httpStatus === 403) {
                    console.warn(
                      "[api/library] Audio-feature hydration unavailable in streamed sync; continuing:",
                      hydratedResult.error.message,
                    );
                    sonicProfileDisabled = true;
                  } else {
                    writeLine({ type: "result", ok: false, error: hydratedResult.error });
                    return;
                  }
                } else {
                  finalTracks = hydratedResult.value;
                  didHydrate = true;
                }
              }

              writeLine({
                type: "result",
                ok: true,
                value: finalTracks,
                syncMeta: {
                  spotifyReportedTotal,
                  normalizedCount: scrapedTracks.length,
                  skippedCount,
                  pagesFetched,
                  hydrated: didHydrate,
                  sonicProfileDisabled,
                },
              });
            } catch (err: unknown) {
              writeLine({
                type: "result",
                ok: false,
                error: createAppError(
                  "Unexpected server error during library sync.",
                  "spotify/request-failed",
                  { cause: err instanceof Error ? err.message : String(err), httpStatus: 500 },
                ),
              });
            } finally {
              controller.close();
            }
          })();
        },
      });

      const response = new NextResponse(stream, {
        status: 200,
        headers: {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          "X-Accel-Buffering": "no",
        },
      });
      if (didRefresh) {
        await attachRefreshedCookie(response, tokens, config, request.nextUrl);
      }
      return response;
    }

    const libraryResult = await fetchLibrarySources(tokens.accessToken, sourceIdsToSync);
    if (!libraryResult.ok) {
      const status = libraryResult.error.httpStatus ?? 502;
      return appErrorResponse(libraryResult.error, status);
    }

    const { tracks: scrapedTracks, spotifyReportedTotal, pagesFetched } = libraryResult.value;
    const skippedCount = Math.max(0, spotifyReportedTotal - scrapedTracks.length);

    let finalTracks: readonly SpotifyTrack[] = scrapedTracks;
    let didHydrate = false;
    let sonicProfileDisabled = false;
    if (shouldHydrate) {
      const hydratedResult = await hydrateAudioFeatures(finalTracks, tokens.accessToken);
      if (!hydratedResult.ok) {
        if (hydratedResult.error.httpStatus === 403) {
          console.warn(
            "[api/library] Audio-feature hydration unavailable in POST sync; continuing:",
            hydratedResult.error.message,
          );
          sonicProfileDisabled = true;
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
          sonicProfileDisabled,
        },
      },
      { status: 200 },
    );
    if (didRefresh) {
      await attachRefreshedCookie(response, tokens, config, request.nextUrl);
    }
    return response;
  }

  const hydratedResult = await hydrateAudioFeatures(tracksToHydrate, tokens.accessToken);
  if (!hydratedResult.ok) {
    if (hydratedResult.error.httpStatus === 403) {
      console.warn(
        "[api/library] Audio-feature hydration unavailable for direct track hydration; returning unhydrated tracks:",
        hydratedResult.error.message,
      );
      return NextResponse.json(
        {
          ok: true,
          value: tracksToHydrate,
          syncMeta: {
            spotifyReportedTotal: tracksToHydrate.length,
            normalizedCount: tracksToHydrate.length,
            skippedCount: 0,
            pagesFetched: 0,
            hydrated: false,
            sonicProfileDisabled: true,
          },
        },
        { status: 200 },
      );
    }
    const status = hydratedResult.error.httpStatus ?? 502;
    return appErrorResponse(hydratedResult.error, status);
  }

  const response = NextResponse.json(
    {
      ok: true,
      value: hydratedResult.value,
      syncMeta: {
        spotifyReportedTotal: tracksToHydrate.length,
        normalizedCount: tracksToHydrate.length,
        skippedCount: 0,
        pagesFetched: 0,
        hydrated: true,
        sonicProfileDisabled: false,
      },
    },
    { status: 200 },
  );
  if (didRefresh) {
    await attachRefreshedCookie(response, tokens, config, request.nextUrl);
  }

  return response;
}
