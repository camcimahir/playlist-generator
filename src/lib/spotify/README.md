# `src/lib/spotify`

Spotify Web API integration layer. Isolated so AI agents can work on Spotify
concerns without touching UI or AI code.

## Responsibilities

- **`auth.ts`** — Authorization Code + PKCE flow: build authorize URL,
  exchange code for tokens, refresh expired access tokens.
- **`client.ts`** — Low-level fetch wrapper implementing the
  `RateLimitPolicy` (pagination, concurrency limiting, 429 exponential
  backoff honoring `Retry-After`). Returns `Result<T, AppError>`.
- **`library.ts`** — High-level readers: iterate all Liked Songs across pages,
  hydrate audio features in batches.
- **`playlists.ts`** — Batch-create playlists and add tracks (100 URIs/request).
- **`normalize.ts`** — Convert raw `unknown` API payloads into the strict
  domain models in `src/types` (validation + narrowing, never `any`).
- **`config.ts`** — Scopes, endpoints, and `DEFAULT_RATE_LIMIT_POLICY`.

See root `ARCHITECTURE.md` for the full rate-limiting philosophy.
