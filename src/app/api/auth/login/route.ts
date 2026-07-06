/**
 * `GET /api/auth/login`
 *
 * Kicks off the Spotify Authorization Code + PKCE flow. This route handler is
 * one of the few places allowed to read server-only secrets (ARCHITECTURE.md
 * §3). It mints a fresh PKCE `code_verifier` and anti-CSRF `state`, stashes
 * both in signed httpOnly cookies, and redirects the browser to Spotify's
 * consent screen.
 */
import { NextResponse, type NextRequest } from "next/server";
import {
  buildAuthCookieOptions,
  buildAuthorizeUrl,
  createAppError,
  generateCodeChallenge,
  generateCodeVerifier,
  generateState,
  signCookieValue,
  OAUTH_STATE_COOKIE,
  PKCE_COOKIE_MAX_AGE_SECONDS,
  PKCE_VERIFIER_COOKIE,
} from "@/lib/spotify/auth";
import type { AppError, SpotifyScope } from "@/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Exactly the scopes this product needs: read the library and create/modify
 * both public and private playlists on the user's behalf.
 */
const REQUESTED_SCOPES: readonly SpotifyScope[] = [
  "user-library-read",
  "playlist-modify-public",
  "playlist-modify-private",
];

interface AuthCookieConfig {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly cookieSecret: string;
}

function readAuthConfig(): AuthCookieConfig | null {
  const clientId = process.env.SPOTIFY_CLIENT_ID;
  const redirectUri = process.env.SPOTIFY_REDIRECT_URI;
  const cookieSecret = process.env.SPOTIFY_CLIENT_SECRET;

  if (!clientId || !redirectUri || !cookieSecret) {
    return null;
  }

  return { clientId, redirectUri, cookieSecret };
}

function appErrorResponse(error: AppError, status: number): NextResponse {
  return NextResponse.json({ ok: false, error }, { status });
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const config = readAuthConfig();
  if (config === null) {
    return appErrorResponse(
      createAppError(
        "Spotify OAuth environment configuration is missing (client id, redirect URI, or client secret).",
        "unknown",
        { httpStatus: 500 },
      ),
      500,
    );
  }

  const codeVerifier = generateCodeVerifier();
  const codeChallenge = await generateCodeChallenge(codeVerifier);
  const state = generateState();

  const authorizeUrl = buildAuthorizeUrl({
    clientId: config.clientId,
    redirectUri: config.redirectUri,
    scopes: REQUESTED_SCOPES,
    state,
    codeChallenge,
  });

  const [signedVerifier, signedState] = await Promise.all([
    signCookieValue(codeVerifier, config.cookieSecret),
    signCookieValue(state, config.cookieSecret),
  ]);

  const response = NextResponse.redirect(authorizeUrl);

  const cookieOptions = buildAuthCookieOptions(PKCE_COOKIE_MAX_AGE_SECONDS, request.nextUrl);

  response.cookies.set(PKCE_VERIFIER_COOKIE, signedVerifier, cookieOptions);
  response.cookies.set(OAUTH_STATE_COOKIE, signedState, cookieOptions);

  return response;
}
