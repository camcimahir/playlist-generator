# ARCHITECTURE.md

> Authoritative architecture map for the **Spotify AI Playlist** utility.
> Written so that isolated AI agents can work on a single subsystem without
> reading the entire codebase. If you change structure, update this file.

---

## 1. Product Overview

A specialized third-party Spotify utility that turns a user's **Liked Songs**
library into a set of thoughtfully organized playlists using an LLM.

**Core flow**

1. **Authenticate** via Spotify OAuth (Authorization Code + PKCE) and read the
   user's Liked Songs — must handle **large collections of 1,000+ tracks**.
2. **Scrape & compress** track metadata into a token-efficient form to avoid
   hitting LLM context limits.
3. **Categorize** tracks through an AI/LLM engine that proposes logical
   playlist breakdowns (by **mood**, **sub-genre**, **era**, or
   **sonic profile**).
4. **Review** suggestions on an interactive dashboard: drag-and-drop tracks
   between categories or send **natural-language refinement prompts** back to
   the LLM.
5. **Export** finalized categories back to Spotify as brand-new playlists
   (batched).

---

## 2. Tech Stack

| Concern        | Choice                                             |
| -------------- | -------------------------------------------------- |
| Framework      | Next.js (App Router)                               |
| Language       | TypeScript (`strict`, **zero implicit `any`**)     |
| Styling        | Tailwind CSS v4                                     |
| Linting        | ESLint 9 (flat config) + typescript-eslint         |
| Runtime        | Node (server routes) + browser (dashboard)         |
| Persistence    | `localStorage` (local-first session recovery)      |

Strictness is enforced in **both** `tsconfig.json` and `eslint.config.mjs`
(see §7). Any external/untrusted payload is typed as `unknown` and narrowed
through a validator before being treated as a domain model — never `any`.

---

## 3. Directory Architecture

```
spotify-ai-playlists/
├─ ARCHITECTURE.md            ← this file
├─ eslint.config.mjs          ← strict, no-any ruleset
├─ tsconfig.json              ← strict compiler flags
├─ next.config.ts
└─ src/
   ├─ app/                    ← ROUTING (App Router)
   │  ├─ layout.tsx           ← root layout, wraps <SessionProvider>
   │  ├─ page.tsx             ← landing / connect-to-Spotify
   │  ├─ globals.css
   │  ├─ dashboard/
   │  │  └─ page.tsx          ← interactive review dashboard
   │  └─ api/                 ← Route Handlers (server-only secrets live here)
   │     ├─ auth/
   │     │  ├─ login/route.ts     ← redirect to Spotify authorize URL
   │     │  ├─ callback/route.ts  ← PKCE code → token exchange
   │     │  └─ refresh/route.ts   ← refresh access token
   │     ├─ library/route.ts      ← paginated Liked Songs proxy
   │     ├─ categorize/route.ts   ← calls src/lib/ai (server-side LLM key)
   │     ├─ refine/route.ts       ← natural-language refinement
   │     └─ export/route.ts       ← batch-create playlists on Spotify
   │
   ├─ components/             ← REUSABLE UI (presentational, typed props)
   │  ├─ layout/ library/ dashboard/ common/   (see components/README.md)
   │
   ├─ lib/
   │  ├─ spotify/            ← SPOTIFY API HANDLING (transport + normalize)
   │  │  ├─ config.ts        ← scopes, endpoints, DEFAULT_RATE_LIMIT_POLICY
   │  │  ├─ auth.ts          ← PKCE build/exchange/refresh
   │  │  ├─ client.ts        ← fetch wrapper: pagination + 429 backoff
   │  │  ├─ library.ts       ← read all liked songs, hydrate audio features
   │  │  ├─ playlists.ts     ← batch create + add tracks
   │  │  └─ normalize.ts     ← unknown payload → strict src/types models
   │  │
   │  └─ ai/                 ← AI PROMPT ORCHESTRATION
   │     ├─ compression.ts   ← SpotifyTrack[] → CompressedTrack[] + chunking
   │     ├─ prompts.ts       ← templates per ClusteringStrategy + refinement
   │     ├─ categorize.ts    ← initial run → ClusterRecommendation
   │     ├─ refine.ts        ← apply RefinementPrompt → new revision
   │     └─ parse.ts         ← validate/narrow LLM JSON, map refs → track ids
   │
   ├─ context/               ← LOCAL-FIRST SESSION RECOVERY
   │  ├─ SessionContext.tsx  ← provider + useSession / useSessionDispatch
   │  ├─ sessionReducer.ts   ← pure reducer over UserSession (closed actions)
   │  └─ persistence.ts      ← debounced localStorage (versioned + migration)
   │
   └─ types/
      └─ index.ts            ← ALL domain models (single source of truth)
```

### Subsystem boundaries (who may import whom)

- `components/*` → may import `types`, `context`. **Never** imports `lib/*`
  transport directly; it receives data + callbacks via props or context.
- `lib/spotify/*` → may import `types` only. No React, no `lib/ai`.
- `lib/ai/*` → may import `types` only. No React, no `lib/spotify`.
- `context/*` → may import `types`. Orchestrates calls to API route handlers.
- `app/api/*` → the only place server secrets (client secret, LLM API key)
  are read. Calls into `lib/spotify` and `lib/ai`.
- `types/*` → imports nothing. Pure type declarations.

This isolation is what lets an agent safely own e.g. `lib/ai` alone.

---

## 4. Data Models

All models live in [`src/types/index.ts`](src/types/index.ts) and are fully
implemented. Highlights:

| Type                    | Purpose                                                        |
| ----------------------- | ------------------------------------------------------------- |
| `SpotifyTrack`          | Normalized liked-song (post-scrape) with optional `AudioFeatures`. |
| `CompressedTrack`       | Minimal token-efficient track sent to the LLM.                |
| `PlaylistCategory`      | A proposed/edited category → becomes a real playlist.         |
| `ClusterRecommendation` | Full output of one AI run (categories + usage + summary).     |
| `UserSession`           | Complete serializable session for local-first recovery.       |
| `SpotifyAuthTokens`     | PKCE token set (access/refresh/expiry/scopes).                |
| `AppError` / `Result<T>`| Normalized error + explicit success/failure wrapper.          |
| `Paginated<T>`          | Normalized page from a Spotify collection endpoint.           |
| `RateLimitPolicy`       | Tunable pagination + backoff policy.                          |

**Branded ids.** `SpotifyTrackId`, `SpotifyPlaylistId`, etc. are branded
strings so you cannot accidentally pass a track id where a playlist id is
expected. They are plain strings at runtime.

**Immutability.** Every field is `readonly`. State changes produce new
objects, which aligns with the reducer pattern in `context/`.

The four models the product brief calls out explicitly — `SpotifyTrack`,
`PlaylistCategory`, `UserSession`, `ClusterRecommendation` — are all defined
there with full field documentation.

---

## 5. Token Compression Strategy

LLMs have finite context; a 1,000+ track library cannot be sent verbatim.

1. **Project** each `SpotifyTrack` to a `CompressedTrack` — short single-letter
   keys (`t`, `a`, `y`, `g`, `s`) and a numeric `ref` index instead of the
   long Spotify id.
2. **Drop** anything the model doesn't need to cluster (URIs, images, album
   ids, duration, popularity unless the strategy needs it).
3. **Chunk** the compressed list into batches sized to the model's context
   window (`lib/ai/compression.ts`), reserving headroom for the prompt and the
   JSON response.
4. **Reassemble** per-chunk responses into one `ClusterRecommendation`, mapping
   each returned `ref` back to the real `SpotifyTrackId` via the lookup table
   built during compression (`lib/ai/parse.ts`).
5. **Response contract**: the model must return strict JSON. It is parsed as
   `unknown` and validated in `parse.ts`; malformed output raises
   `AppError` with code `ai/invalid-response`.

Strategies (`ClusteringStrategy`): `mood`, `sub-genre`, `era`,
`sonic-profile`, `hybrid`. Sonic-profile relies on the optional
`AudioFeatures` (`energy`, `valence`, `danceability`, `tempo`, …), hydrated
from Spotify only when that strategy is chosen.

---

## 6. Error Handling & Rate-Limiting Philosophy

### 6.1 Normalize all errors

Every subsystem boundary converts thrown errors into a single `AppError`
(`code`, `message`, `httpStatus`, `retryAfterSeconds`, `retryable`, `cause`).
`cause` is typed `unknown`, never `any`. Fallible operations that shouldn't
throw return `Result<T, AppError>` so call sites handle failure explicitly.

`AppErrorCode` is a **closed union** — `switch` over it exhaustively so adding
a new code produces a compile error at every handling site.

### 6.2 Spotify pagination

- Saved-tracks endpoint returns pages of ≤ 50 items with `total` and a `next`
  URL. `lib/spotify/library.ts` loops until `next === null`, accumulating into
  `Paginated<T>` slices and reporting progress via `LibrarySyncStatus`
  (`tracksLoaded` / `totalTracks`) so the UI shows live loading for large
  libraries.
- Concurrency is capped by `RateLimitPolicy.maxConcurrentRequests`; audio-
  feature hydration is batched (up to 100 ids/request) to minimize round trips.
- Pagination failures surface as `spotify/pagination-failed`.

### 6.3 429 Too Many Requests

The `client.ts` fetch wrapper implements the backoff loop:

1. On HTTP `429`, read the **`Retry-After`** header (seconds). If present, wait
   exactly that long (this is authoritative from Spotify).
2. If absent, use **exponential backoff**: `baseBackoffMs * 2^attempt`, capped
   at `maxBackoffMs`, plus random jitter (`jitterRatio`) to avoid thundering
   herds.
3. Retry up to `RateLimitPolicy.maxRetries`. On exhaustion, return an
   `AppError` with code `spotify/rate-limited`, `httpStatus: 429`, and the
   parsed `retryAfterSeconds`, marked `retryable: true`.
4. `401` triggers a single token refresh (`api/auth/refresh`) then one retry;
   a second `401` becomes `auth/unauthorized`.

Defaults live in `DEFAULT_RATE_LIMIT_POLICY` (`src/lib/spotify/config.ts`):
`pageSize 50`, `maxConcurrentRequests 4`, `maxRetries 5`,
`baseBackoffMs 500`, `maxBackoffMs 30_000`, `jitterRatio 0.25`.

### 6.4 Export batching

Adding tracks to a new playlist is limited to 100 URIs per request.
`lib/spotify/playlists.ts` chunks accordingly and applies the same 429 backoff.
Partial failures are reported per-category so the user can retry only the
failed exports (`spotify/export-failed`).

**Canonical endpoints (2026):** create via `POST /me/playlists`; add tracks via
`POST /playlists/{playlist_id}/items` — never `/tracks` (see §11).

### 6.5 AI failures

`ai/request-failed` (transport), `ai/invalid-response` (schema/parse), and
`ai/token-limit-exceeded` (chunk too large — reduce batch size and retry).

---

## 7. Strict Typing Enforcement

**`tsconfig.json`** enables `strict` plus: `noImplicitAny`,
`noUncheckedIndexedAccess`, `noImplicitOverride`, `noImplicitReturns`,
`noFallthroughCasesInSwitch`, `noUnusedLocals`, `noUnusedParameters`,
`useUnknownInCatchVariables`, `forceConsistentCasingInFileNames`.

**`eslint.config.mjs`** extends `eslint-config-next` and adds a
type-aware block (via `projectService`) that makes `any` a hard error:

- `@typescript-eslint/no-explicit-any: error`
- `@typescript-eslint/no-unsafe-{assignment,member-access,call,return,argument}: error`
- `@typescript-eslint/consistent-type-imports: error`
- `@typescript-eslint/no-unused-vars: error` (allowing `_`-prefixed)
- `explicit-function-return-type: warn`

**Rule of thumb for agents:** never introduce `any`. Type unknown input as
`unknown`, then narrow with a validator/type guard before use.

---

## 8. Environment Variables

Server-only (never exposed to the client bundle):

```
SPOTIFY_CLIENT_ID=
SPOTIFY_CLIENT_SECRET=
SPOTIFY_REDIRECT_URI=http://127.0.0.1:3000/api/auth/callback
LLM_API_KEY=
LLM_MODEL=gemini-2.0-flash
```

Client-safe values (if any) must be prefixed `NEXT_PUBLIC_`. Secrets are read
only inside `src/app/api/**`.

**CRITICAL SECURITY & SECRET MANAGEMENT RULES FOR AI AGENTS:**
1. **NEVER Hardcode API Keys or Secrets:** Under NO circumstances should an API key, client secret, or test token (e.g., `AIza...`, `AQ....`, `sk-...`, `mock_sk...`) be written directly into source code, test scripts (`src/bin/*`), or unit tests.
2. **Always Read Dynamically:** All scripts, test utilities, and route handlers MUST read secrets dynamically via `process.env.LLM_API_KEY` or by parsing `.env.local` at runtime.
3. **Gemini Key Prefixes:** Note that Google AI Studio / Google Cloud issues Gemini API keys starting with both `AIza...` and `AQ....`. When routing LLM clients in `createLlmClient`, check for both prefixes (`apiKey.startsWith("AIza") || apiKey.startsWith("AQ.") || !apiKey.startsWith("sk-")`) to ensure all valid Gemini keys route to the OpenAI-compatible bridge.

---

## 9. Local-First Session Recovery

`src/context` owns the `UserSession` model and mirrors it to `localStorage`
(debounced) so a refresh restores profile, cached library, and AI runs without
re-fetching Spotify. `UserSession.version` gates schema migrations; on version
mismatch, `persistence.ts` migrates or discards safely. Access tokens are kept
in memory / httpOnly cookies as appropriate; long-lived refresh handling lives
behind the `api/auth/*` route handlers.

---

## 10. Getting Started

```bash
npm install
cp .env.example .env.local   # then fill in the values from §8
npm run dev                  # http://127.0.0.1:3000
npm run lint                 # strict, must pass with zero warnings for any
```

**Integration tests (live server + real secrets):**

| Script | Requires | Does *not* require |
|--------|----------|-------------------|
| `npm run test:api` | Dev server running (`npm run dev`); **real** `LLM_API_KEY` in `.env.local` (see §11.4 — never `mock_sk_*`); restart dev after editing `.env.local` | Spotify login / session cookie |
| Other `test:*` scripts | Nothing external (mocked fetch) | Dev server, API keys |

If `test:api` returns HTTP 401 with `invalid_api_key` / `mock_sk_*`, the server is
reading a placeholder key — update `LLM_API_KEY` and restart `npm run dev`.

---

## 11. Critical Architectural Rules & Learned Gotchas (DO NOT REGRESS)

These rules were learned from production failures and opaque Spotify API
responses. Agents and contributors must follow them; regressions have caused
403s, 404s, and silent export failures.

### 11.1 2026 Spotify API — playlist item addition

**Never** use `POST /playlists/{playlist_id}/tracks`. Spotify permanently
deprecated that path; it returns an opaque **`403 Forbidden`** (not a helpful
deprecation message).

**Always** use the canonical 2026 endpoint:

```
POST ${SPOTIFY_API_BASE_URL}/playlists/${encodeURIComponent(playlistId)}/items
```

Implemented in `src/lib/spotify/playlists.ts` → `addTracksToPlaylist`.
Sanity checks in `src/bin/test-playlists.ts` must mock `/items`, not `/tracks`.

### 11.2 Playlist creation target

Always create playlists via **`POST /me/playlists`** (not
`/users/{user_id}/playlists`). This binds ownership to the token holder and
avoids user-id mismatch 403s.

Default body must include **`"public": true`** when `isPublic` is omitted —
tokens with only `playlist-modify-public` get 403 when adding tracks to a
private playlist. See `createPlaylist` in `src/lib/spotify/playlists.ts`.

### 11.3 Strict Spotify URI formatting for track addition

Every track id passed to the add-items endpoint must be a full Spotify
resource URI:

- Raw id `abc123` → `spotify:track:abc123`
- Already-prefixed `spotify:track:…` or `spotify:episode:…` → use as-is
  (after trim)

Request body shape is fixed:

```json
{ "uris": ["spotify:track:…", "…"] }
```

Sent with `Content-Type: application/json` via
`JSON.stringify({ uris: formattedUris })`. Whitespace-only entries are
filtered out before formatting.

### 11.4 LLM_API_KEY — never replace with mock or placeholder values

`.env.local` holds the developer's **real** LLM provider key and is
**gitignored**. Agents and contributors must **never** overwrite it with:

- `mock_sk_*` (fake OpenAI-style test keys)
- `your_llm_api_key_here` or any `.env.example` template value
- Empty strings or commented-out keys during debugging

**This project uses a live Gemini key** (`AIza…` or `AQ.…` prefix) in local development.
If `LLM_API_KEY` is switched back to a mock, `/api/categorize` and
`npm run test:api` will fail (HTTP 500 with an explicit placeholder-key error,
or HTTP 401 from the provider).

Rules:

1. **Read-only for agents:** do not modify `.env.local` unless the user explicitly
   supplies a new key or asks you to update credentials.
2. **`.env.example` stays templated** — never copy example placeholders into
   `.env.local`.
3. **Gemini keys** (`AIza…` or `AQ.…`) route through Google's OpenAI-compatible endpoint
   in `src/lib/ai/categorize.ts` → `createLlmClient`. Set
   `LLM_MODEL=gemini-2.0-flash` (or another supported Gemini model id).
4. **NEVER hardcode API keys:** Never write API keys or test tokens into source files or test utilities. Always read via `process.env.LLM_API_KEY`.
4. **OpenAI keys** (`sk-…`) use the default OpenAI client without a custom
   base URL.
5. **After any `.env.local` change**, restart `npm run dev` — Next.js does not
   hot-reload environment variables.
