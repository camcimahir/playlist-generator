/**
 * Spotify Authorization Code + PKCE transport helpers.
 *
 * This module is the `auth.ts` node described in ARCHITECTURE.md §3: it owns
 * PKCE build/exchange and the cryptographic primitives behind the OAuth flow.
 * It only imports from `@/types` and the sibling `config.ts`; it never reads
 * environment secrets itself (that is the exclusive responsibility of the
 * `app/api/**` route handlers, per the §3 subsystem boundaries). Secrets such
 * as the client id, redirect URI, and cookie-signing key are always passed in
 * as explicit arguments.
 *
 * All randomness and hashing goes through the Web Crypto API (`globalThis.
 * crypto`), which is available in both the Node.js and Edge Next.js App Router
 * runtimes. No `any` is used: untrusted network payloads are typed `unknown`
 * and narrowed by `normalize.ts` before being treated as domain models.
 */
import type {
  AppError,
  AppErrorCode,
  IsoDateTimeString,
  Result,
  SpotifyAuthTokens,
  SpotifyScope,
} from "@/types";
import { SPOTIFY_ACCOUNTS_BASE_URL } from "@/lib/spotify/config";
import { normalizeSpotifyAuthTokens } from "@/lib/spotify/normalize";

/* -------------------------------------------------------------------------- */
/*  Cookie contract                                                            */
/* -------------------------------------------------------------------------- */

/** Signed, httpOnly cookie holding the PKCE `code_verifier` between hops. */
export const PKCE_VERIFIER_COOKIE = "spotify_pkce_verifier";
/** Signed, httpOnly cookie holding the anti-CSRF `state` between hops. */
export const OAUTH_STATE_COOKIE = "spotify_oauth_state";
/** Signed, httpOnly cookie holding the finalized `SpotifyAuthTokens` payload. */
export const SESSION_TOKENS_COOKIE = "spotify_session_tokens";

/** Temporary PKCE cookies live for 15 minutes — long enough to consent. */
export const PKCE_COOKIE_MAX_AGE_SECONDS = 15 * 60;
/** The finalized session cookie persists the refresh token for 30 days. */
export const SESSION_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export interface AuthCookieOptions {
  readonly httpOnly: true;
  readonly secure: boolean;
  readonly sameSite: "lax";
  readonly path: "/";
  readonly maxAge: number;
}

/**
 * Shared httpOnly cookie attributes for OAuth/session handlers. `secure` is
 * enabled only when the incoming request is HTTPS so cookies persist during
 * local `http://` development (browsers discard `Secure` cookies over HTTP).
 */
export function buildAuthCookieOptions(maxAge: number, requestUrl: URL): AuthCookieOptions {
  return {
    httpOnly: true,
    secure: requestUrl.protocol === "https:",
    sameSite: "lax",
    path: "/",
    maxAge,
  };
}

/* -------------------------------------------------------------------------- */
/*  OAuth endpoints                                                            */
/* -------------------------------------------------------------------------- */

const SPOTIFY_AUTHORIZE_ENDPOINT = `${SPOTIFY_ACCOUNTS_BASE_URL}/authorize`;
const SPOTIFY_TOKEN_ENDPOINT = `${SPOTIFY_ACCOUNTS_BASE_URL}/api/token`;

/**
 * RFC 7636 code verifiers must be 43–128 characters drawn from the unreserved
 * set. base64url output is a strict subset of that set, so it is safe to use.
 */
const MIN_CODE_VERIFIER_LENGTH = 43;
const MAX_CODE_VERIFIER_LENGTH = 128;
const DEFAULT_CODE_VERIFIER_LENGTH = 64;
const STATE_BYTE_LENGTH = 32;

/* -------------------------------------------------------------------------- */
/*  Small local guards / result + error helpers                                */
/* -------------------------------------------------------------------------- */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nowIso(): IsoDateTimeString {
  return new Date().toISOString() as IsoDateTimeString;
}

function resultErr<T>(error: AppError): Result<T, AppError> {
  return { ok: false, error };
}

interface AppErrorOptions {
  readonly cause?: unknown;
  readonly httpStatus?: number | null;
  readonly retryAfterSeconds?: number | null;
  readonly retryable?: boolean;
}

/**
 * Builds a normalized {@link AppError}. Exposed so route handlers can emit the
 * same error envelope the rest of the app consumes.
 */
export function createAppError(
  message: string,
  code: AppErrorCode,
  options: AppErrorOptions = {},
): AppError {
  return {
    code,
    message,
    httpStatus: options.httpStatus ?? null,
    retryAfterSeconds: options.retryAfterSeconds ?? null,
    retryable: options.retryable ?? false,
    cause: options.cause,
    occurredAt: nowIso(),
  };
}

/**
 * Constant-time string comparison to avoid leaking match length/position when
 * validating opaque tokens (state, HMAC signatures).
 */
export function timingSafeEqualStrings(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }

  let mismatch = 0;
  for (let index = 0; index < a.length; index += 1) {
    mismatch |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }

  return mismatch === 0;
}

/* -------------------------------------------------------------------------- */
/*  base64url encoding                                                         */
/* -------------------------------------------------------------------------- */

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index] ?? 0);
  }

  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/* -------------------------------------------------------------------------- */
/*  PKCE + CSRF primitives                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Generates a cryptographically random, URL-safe PKCE `code_verifier`.
 *
 * @param length Desired character length. Must be within the RFC 7636 range of
 *   43–128 (inclusive). Defaults to 64.
 * @throws RangeError when `length` is not an integer inside the allowed range.
 */
export function generateCodeVerifier(length: number = DEFAULT_CODE_VERIFIER_LENGTH): string {
  if (
    !Number.isInteger(length) ||
    length < MIN_CODE_VERIFIER_LENGTH ||
    length > MAX_CODE_VERIFIER_LENGTH
  ) {
    throw new RangeError(
      `code_verifier length must be an integer between ${MIN_CODE_VERIFIER_LENGTH} and ${MAX_CODE_VERIFIER_LENGTH}, received ${length}`,
    );
  }

  const randomBytes = new Uint8Array(length);
  crypto.getRandomValues(randomBytes);

  // base64url yields ceil(length * 4 / 3) chars (>= length); slice to the
  // requested length. Every character is already URL-safe.
  return bytesToBase64Url(randomBytes).slice(0, length);
}

/**
 * Derives the PKCE `code_challenge` from a verifier via SHA-256 + base64url,
 * per RFC 7636 (`S256`). Async because it uses the Web Crypto SubtleCrypto API.
 */
export async function generateCodeChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return bytesToBase64Url(new Uint8Array(digest));
}

/**
 * Generates an opaque, high-entropy `state` value used to defend the OAuth
 * round trip against CSRF.
 */
export function generateState(): string {
  const randomBytes = new Uint8Array(STATE_BYTE_LENGTH);
  crypto.getRandomValues(randomBytes);
  return bytesToBase64Url(randomBytes);
}

/* -------------------------------------------------------------------------- */
/*  HMAC cookie signing                                                        */
/* -------------------------------------------------------------------------- */

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

async function computeSignature(value: string, secret: string): Promise<string> {
  const key = await importHmacKey(secret);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return bytesToBase64Url(new Uint8Array(signature));
}

/**
 * Signs a cookie payload as `"<value>.<hmac>"` so tampering can be detected on
 * read. Neither the value (PKCE tokens / base64url JSON) nor the base64url
 * signature contains a `.`, so the last `.` unambiguously delimits them.
 */
export async function signCookieValue(value: string, secret: string): Promise<string> {
  const signature = await computeSignature(value, secret);
  return `${value}.${signature}`;
}

/**
 * Verifies a signed cookie produced by {@link signCookieValue}. Returns the
 * original value when the signature is valid, or `null` when the cookie is
 * malformed or has been tampered with.
 */
export async function verifyCookieValue(signed: string, secret: string): Promise<string | null> {
  const separatorIndex = signed.lastIndexOf(".");
  if (separatorIndex <= 0 || separatorIndex === signed.length - 1) {
    return null;
  }

  const value = signed.slice(0, separatorIndex);
  const providedSignature = signed.slice(separatorIndex + 1);
  const expectedSignature = await computeSignature(value, secret);

  if (!timingSafeEqualStrings(providedSignature, expectedSignature)) {
    return null;
  }

  return value;
}

/* -------------------------------------------------------------------------- */
/*  Authorize URL                                                              */
/* -------------------------------------------------------------------------- */

export interface AuthorizeUrlParams {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly scopes: readonly SpotifyScope[];
  readonly state: string;
  readonly codeChallenge: string;
}

/**
 * Builds the canonical Spotify authorization URL for the Authorization Code +
 * PKCE flow (`response_type=code`, `code_challenge_method=S256`).
 */
export function buildAuthorizeUrl(params: AuthorizeUrlParams): string {
  const url = new URL(SPOTIFY_AUTHORIZE_ENDPOINT);
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("code_challenge", params.codeChallenge);
  url.searchParams.set("state", params.state);
  url.searchParams.set("scope", params.scopes.join(" "));
  url.searchParams.set("show_dialog", "true");
  return url.toString();
}

/* -------------------------------------------------------------------------- */
/*  Token exchange                                                             */
/* -------------------------------------------------------------------------- */

export interface TokenExchangeParams {
  readonly clientId: string;
  readonly code: string;
  readonly redirectUri: string;
  readonly codeVerifier: string;
}

function extractTokenErrorMessage(payload: unknown, fallback: string): string {
  if (isRecord(payload)) {
    const description = payload.error_description;
    if (typeof description === "string" && description.length > 0) {
      return description;
    }
    const error = payload.error;
    if (typeof error === "string" && error.length > 0) {
      return error;
    }
  }
  return fallback;
}

function parseRetryAfterSeconds(response: Response): number | null {
  const header = response.headers.get("retry-after");
  if (header === null) {
    return null;
  }
  const seconds = Number.parseInt(header, 10);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

function classifyTokenHttpError(
  response: Response,
  payload: unknown,
  fallbackMessage: string = "Spotify token exchange failed",
): AppError {
  const message = extractTokenErrorMessage(payload, fallbackMessage);

  if (response.status === 429) {
    const retryAfterSeconds = parseRetryAfterSeconds(response);
    return createAppError(message, "spotify/rate-limited", {
      cause: payload,
      httpStatus: 429,
      retryAfterSeconds,
      retryable: true,
    });
  }

  if (response.status === 400 || response.status === 401) {
    return createAppError(message, "auth/unauthorized", {
      cause: payload,
      httpStatus: response.status,
      retryable: false,
    });
  }

  return createAppError(message, "spotify/request-failed", {
    cause: payload,
    httpStatus: response.status,
    retryable: response.status >= 500,
  });
}

/**
 * Exchanges a PKCE authorization `code` for a token set at Spotify's token
 * endpoint. Network faults, non-2xx responses, unparseable bodies, and schema
 * violations are all folded into the normalized `Result<T, AppError>` pattern —
 * this function never throws for expected failure modes.
 *
 * Note: PKCE public-client exchange does not send a client secret; the verifier
 * proves the request originated from the same client that began the flow.
 */
export async function exchangeCodeForTokens(
  params: TokenExchangeParams,
): Promise<Result<SpotifyAuthTokens, AppError>> {
  const body = new URLSearchParams({
    client_id: params.clientId,
    grant_type: "authorization_code",
    code: params.code,
    redirect_uri: params.redirectUri,
    code_verifier: params.codeVerifier,
  });

  let response: Response;
  try {
    response = await fetch(SPOTIFY_TOKEN_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body,
      cache: "no-store",
    });
  } catch (cause: unknown) {
    return resultErr(
      createAppError("Network failure during Spotify token exchange", "spotify/request-failed", {
        cause,
        retryable: true,
      }),
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch (cause: unknown) {
    return resultErr(
      createAppError("Failed to parse Spotify token response body", "spotify/request-failed", {
        cause,
        httpStatus: response.status,
        retryable: response.status >= 500,
      }),
    );
  }

  if (!response.ok) {
    return resultErr(classifyTokenHttpError(response, payload));
  }

  return normalizeSpotifyAuthTokens(payload);
}

/* -------------------------------------------------------------------------- */
/*  Token refresh                                                              */
/* -------------------------------------------------------------------------- */

interface RawSpotifyRefreshResponse {
  readonly access_token: string;
  readonly token_type: string;
  readonly expires_in: number;
  readonly scope?: string;
  readonly refresh_token?: string;
}

const KNOWN_SPOTIFY_SCOPES: ReadonlySet<SpotifyScope> = new Set<SpotifyScope>([
  "user-library-read",
  "user-read-private",
  "user-read-email",
  "playlist-read-private",
  "playlist-read-collaborative",
  "playlist-modify-private",
  "playlist-modify-public",
]);

function isKnownSpotifyScope(value: unknown): value is SpotifyScope {
  return typeof value === "string" && KNOWN_SPOTIFY_SCOPES.has(value as SpotifyScope);
}

function isRefreshTokenPayload(payload: unknown): payload is RawSpotifyRefreshResponse {
  if (!isRecord(payload)) {
    return false;
  }

  return (
    typeof payload.access_token === "string" &&
    payload.access_token.length > 0 &&
    typeof payload.token_type === "string" &&
    typeof payload.expires_in === "number" &&
    Number.isInteger(payload.expires_in) &&
    payload.expires_in > 0 &&
    (payload.scope === undefined || typeof payload.scope === "string") &&
    (payload.refresh_token === undefined || typeof payload.refresh_token === "string")
  );
}

function parseGrantedScopes(scope: string | undefined): readonly SpotifyScope[] | null {
  if (scope === undefined) {
    return null;
  }

  const parsedScopes: SpotifyScope[] = [];
  for (const rawScope of scope.split(/\s+/)) {
    if (rawScope.length === 0) {
      continue;
    }
    if (isKnownSpotifyScope(rawScope)) {
      parsedScopes.push(rawScope);
    }
  }
  return parsedScopes;
}

export interface RefreshedSpotifyAuthTokens {
  readonly accessToken: string;
  readonly tokenType: "Bearer";
  readonly expiresAt: number;
  readonly refreshToken: string | null;
  readonly scopes: readonly SpotifyScope[] | null;
}

/**
 * Exchanges a valid Spotify refresh token for a new access token and absolute
 * expiry timestamp. Spotify may or may not rotate the refresh token/scopes.
 */
export async function refreshTokens(
  refreshToken: string,
): Promise<Result<RefreshedSpotifyAuthTokens, AppError>> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });

  let response: Response;
  try {
    response = await fetch(SPOTIFY_TOKEN_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body,
      cache: "no-store",
    });
  } catch (cause: unknown) {
    return resultErr(
      createAppError("Network failure during Spotify token refresh", "spotify/request-failed", {
        cause,
        retryable: true,
      }),
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch (cause: unknown) {
    return resultErr(
      createAppError("Failed to parse Spotify refresh response body", "auth/token-refresh-failed", {
        cause,
        httpStatus: response.status,
        retryable: false,
      }),
    );
  }

  if (!response.ok) {
    return resultErr(classifyTokenHttpError(response, payload, "Spotify token refresh failed"));
  }

  if (!isRefreshTokenPayload(payload)) {
    return resultErr(
      createAppError("Invalid Spotify token refresh payload", "auth/token-refresh-failed", {
        cause: payload,
        httpStatus: response.status,
      }),
    );
  }

  if (payload.token_type.toLowerCase() !== "bearer") {
    return resultErr(
      createAppError("Spotify refresh returned an unsupported token type", "auth/token-refresh-failed", {
        cause: payload,
        httpStatus: response.status,
      }),
    );
  }

  return {
    ok: true,
    value: {
      accessToken: payload.access_token,
      tokenType: "Bearer",
      expiresAt: Date.now() + payload.expires_in * 1000,
      refreshToken: payload.refresh_token ?? null,
      scopes: parseGrantedScopes(payload.scope),
    },
  };
}

/* -------------------------------------------------------------------------- */
/*  Session token & cookie validation helpers                                 */
/* -------------------------------------------------------------------------- */

export const TOKEN_EXPIRY_SKEW_MS = 30_000;

export function isSpotifyAuthTokens(value: unknown): value is SpotifyAuthTokens {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.accessToken === "string" &&
    value.accessToken.length > 0 &&
    typeof value.refreshToken === "string" &&
    value.refreshToken.length > 0 &&
    value.tokenType === "Bearer" &&
    typeof value.expiresAt === "number" &&
    Number.isFinite(value.expiresAt) &&
    Array.isArray(value.scopes) &&
    value.scopes.every(isKnownSpotifyScope)
  );
}

export function parseTokensFromCookie(rawCookieValue: string): Result<SpotifyAuthTokens, AppError> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawCookieValue) as unknown;
  } catch (cause: unknown) {
    return resultErr(
      createAppError("Session token cookie is not valid JSON.", "auth/unauthorized", {
        cause,
        httpStatus: 401,
      }),
    );
  }

  if (!isSpotifyAuthTokens(parsed)) {
    return resultErr(
      createAppError("Session token cookie has an invalid shape.", "auth/unauthorized", {
        cause: parsed,
        httpStatus: 401,
      }),
    );
  }

  return { ok: true, value: parsed };
}

export function isTokenExpired(expiresAt: number): boolean {
  return expiresAt <= Date.now() + TOKEN_EXPIRY_SKEW_MS;
}

export async function verifySessionTokenCookie(
  rawCookie: string | null | undefined,
  cookieSecret: string,
): Promise<Result<SpotifyAuthTokens, AppError>> {
  if (rawCookie === null || rawCookie === undefined || rawCookie.length === 0) {
    return resultErr(
      createAppError("No active auth session was found.", "auth/unauthorized", {
        httpStatus: 401,
      }),
    );
  }

  const verifiedCookie = await verifyCookieValue(rawCookie, cookieSecret);
  if (verifiedCookie === null) {
    return resultErr(
      createAppError("Auth session cookie failed integrity verification.", "auth/unauthorized", {
        httpStatus: 401,
      }),
    );
  }

  const parsedTokens = parseTokensFromCookie(verifiedCookie);
  if (!parsedTokens.ok) {
    return parsedTokens;
  }

  if (isTokenExpired(parsedTokens.value.expiresAt)) {
    return resultErr(
      createAppError("Auth session token has expired.", "auth/unauthorized", {
        httpStatus: 401,
      }),
    );
  }

  return { ok: true, value: parsedTokens.value };
}

