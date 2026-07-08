import type { RateLimitPolicy, SpotifyScope } from "@/types";

/**
 * OAuth scopes requested during the Spotify Authorization Code + PKCE flow.
 * Keep this list minimal — only what the product flow requires.
 */
export const SPOTIFY_SCOPES: readonly SpotifyScope[] = [
  "user-library-read",
  "user-read-private",
  "user-read-email",
  "playlist-read-private",
  "playlist-read-collaborative",
  "playlist-modify-private",
  "playlist-modify-public",
];

/**
 * Default pagination + backoff policy for the Spotify Web API client.
 * Tuned for large libraries (1,000+ liked songs) and 429 resilience.
 */
export const DEFAULT_RATE_LIMIT_POLICY: RateLimitPolicy = {
  pageSize: 50,
  maxConcurrentRequests: 4,
  maxRetries: 5,
  baseBackoffMs: 500,
  maxBackoffMs: 30_000,
  jitterRatio: 0.25,
};

export const SPOTIFY_API_BASE_URL = "https://api.spotify.com/v1";
export const SPOTIFY_ACCOUNTS_BASE_URL = "https://accounts.spotify.com";
