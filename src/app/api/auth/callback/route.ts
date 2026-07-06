/**
 * `GET /api/auth/callback`
 *
 * The redirect target for Spotify's consent screen. It validates the returned
 * `state` against the signed cookie (CSRF defense), reads the stored PKCE
 * `code_verifier`, and exchanges the authorization `code` for tokens. On
 * success it clears the temporary PKCE cookies, persists the finalized token
 * set in a signed httpOnly session cookie, and redirects to `/dashboard`.
 *
 * Untrusted inputs (query params, Spotify's token JSON) are typed `unknown`
 * where relevant and narrowed before use; all fallible steps flow through the
 * normalized `AppError` envelope.
 */
import { NextResponse, type NextRequest } from "next/server";
import {
  buildAuthCookieOptions,
  createAppError,
  exchangeCodeForTokens,
  timingSafeEqualStrings,
  verifyCookieValue,
  OAUTH_STATE_COOKIE,
  PKCE_VERIFIER_COOKIE,
  SESSION_COOKIE_MAX_AGE_SECONDS,
  SESSION_TOKENS_COOKIE,
  signCookieValue,
} from "@/lib/spotify/auth";
import type { AppError } from "@/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface CallbackConfig {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly cookieSecret: string;
}

function readCallbackConfig(): CallbackConfig | null {
  const clientId = process.env.SPOTIFY_CLIENT_ID;
  const redirectUri = process.env.SPOTIFY_REDIRECT_URI;
  const cookieSecret = process.env.SPOTIFY_CLIENT_SECRET;

  if (!clientId || !redirectUri || !cookieSecret) {
    return null;
  }

  return { clientId, redirectUri, cookieSecret };
}

/** Post-login redirects use the OAuth redirect URI origin (127.0.0.1), not `localhost`. */
function resolveAppOrigin(redirectUri: string, request: NextRequest): string {
  try {
    return new URL(redirectUri).origin;
  } catch {
    return request.nextUrl.origin;
  }
}

function appErrorResponse(error: AppError, status: number): NextResponse {
  return NextResponse.json({ ok: false, error }, { status });
}

/**
 * Reads a query parameter, treating an absent key and an empty value (`?code=`)
 * identically as "missing" so downstream logic never operates on `""`.
 */
function readSearchParam(searchParams: URLSearchParams, key: string): string | null {
  const value = searchParams.get(key);
  return value !== null && value.length > 0 ? value : null;
}

function clearPkceCookies(response: NextResponse, requestUrl: URL): void {
  const expiredOptions = buildAuthCookieOptions(0, requestUrl);
  response.cookies.set(PKCE_VERIFIER_COOKIE, "", expiredOptions);
  response.cookies.set(OAUTH_STATE_COOKIE, "", expiredOptions);
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  // `request.nextUrl` is the canonical, already-parsed URL in App Router
  // route handlers; its `searchParams` decodes percent-encoded values for us.
  const searchParams = request.nextUrl.searchParams;

  const code = readSearchParam(searchParams, "code");
  const returnedState = readSearchParam(searchParams, "state");
  const spotifyError = readSearchParam(searchParams, "error");

  console.log("[auth/callback] Incoming request URL:", request.url);
  console.log(
    "[auth/callback] code:",
    code !== null ? `present (${code.length} chars)` : "MISSING",
  );
  console.log("[auth/callback] state:", returnedState !== null ? `present (${returnedState})` : "MISSING");
  console.log("[auth/callback] error param:", spotifyError ?? "none");

  const config = readCallbackConfig();
  if (config === null) {
    console.error("[auth/callback] Missing SPOTIFY_CLIENT_ID / SPOTIFY_REDIRECT_URI / SPOTIFY_CLIENT_SECRET.");
    return appErrorResponse(
      createAppError(
        "Spotify OAuth environment configuration is missing (client id, redirect URI, or client secret).",
        "unknown",
        { httpStatus: 500 },
      ),
      500,
    );
  }

  if (spotifyError !== null) {
    const description =
      spotifyError === "access_denied"
        ? "The user declined the Spotify consent screen (access_denied)."
        : `Spotify aborted the authorization flow with error "${spotifyError}".`;
    console.error(`[auth/callback] Spotify returned an OAuth error: ${spotifyError}`);
    return appErrorResponse(
      createAppError(description, "auth/unauthorized", {
        httpStatus: 401,
        cause: { spotifyError },
      }),
      401,
    );
  }

  if (code === null || returnedState === null) {
    const missing = [code === null ? "code" : null, returnedState === null ? "state" : null]
      .filter((name): name is string => name !== null)
      .join(", ");
    console.error(
      `[auth/callback] Missing required query parameter(s): ${missing}. ` +
        "This usually means the request did not come from a Spotify redirect " +
        "(e.g. the authorize step failed before consent, or the URL was opened directly).",
    );
    return appErrorResponse(
      createAppError(`Callback is missing required query parameter(s): ${missing}.`, "auth/unauthorized", {
        httpStatus: 400,
      }),
      400,
    );
  }

  const signedState = request.cookies.get(OAUTH_STATE_COOKIE)?.value ?? null;
  const signedVerifier = request.cookies.get(PKCE_VERIFIER_COOKIE)?.value ?? null;

  if (signedState === null || signedVerifier === null) {
    return appErrorResponse(
      createAppError("PKCE session cookies are missing or expired.", "auth/unauthorized", {
        httpStatus: 401,
      }),
      401,
    );
  }

  const [storedState, codeVerifier] = await Promise.all([
    verifyCookieValue(signedState, config.cookieSecret),
    verifyCookieValue(signedVerifier, config.cookieSecret),
  ]);

  if (storedState === null || codeVerifier === null) {
    return appErrorResponse(
      createAppError("PKCE session cookies failed integrity verification.", "auth/unauthorized", {
        httpStatus: 401,
      }),
      401,
    );
  }

  if (!timingSafeEqualStrings(storedState, returnedState)) {
    return appErrorResponse(
      createAppError("OAuth state mismatch — possible CSRF attempt.", "auth/unauthorized", {
        httpStatus: 401,
      }),
      401,
    );
  }

  const exchange = await exchangeCodeForTokens({
    clientId: config.clientId,
    code,
    redirectUri: config.redirectUri,
    codeVerifier,
  });

  if (!exchange.ok) {
    const status = exchange.error.httpStatus ?? 502;
    const failureResponse = appErrorResponse(exchange.error, status);
    // The verifier is single-use; drop the temporary cookies even on failure.
    clearPkceCookies(failureResponse, request.nextUrl);
    return failureResponse;
  }

  const signedTokens = await signCookieValue(JSON.stringify(exchange.value), config.cookieSecret);

  const dashboardUrl = new URL("/dashboard", resolveAppOrigin(config.redirectUri, request));
  const response = NextResponse.redirect(dashboardUrl);

  clearPkceCookies(response, request.nextUrl);
  response.cookies.set(
    SESSION_TOKENS_COOKIE,
    signedTokens,
    buildAuthCookieOptions(SESSION_COOKIE_MAX_AGE_SECONDS, request.nextUrl),
  );

  return response;
}
