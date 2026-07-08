# DEPLOYMENT.md

> Production deployment runbook for the **Spotify AI Playlist** utility on
> **Vercel**. Companion to [`ARCHITECTURE.md`](ARCHITECTURE.md) — this file
> covers *how to ship it*, not how it is built. Where behavior is referenced,
> the source of truth is cited (e.g. `src/lib/spotify/config.ts`).

The app is a Next.js 16 (App Router) project with server-only Route Handlers
under `src/app/api/**`. Every handler runs on the **Node.js runtime**
(`export const runtime = "nodejs"`) and is **fully dynamic**
(`export const dynamic = "force-dynamic"`), so nothing is statically cached —
each request executes as a serverless function. That has direct consequences
for secrets, redirect URIs, and execution timeouts, addressed below.

---

## 1. Prerequisites

- A Vercel account with access to create a project.
- The GitHub/GitLab/Bitbucket repository connected, **or** the
  [Vercel CLI](https://vercel.com/docs/cli) (`npm i -g vercel`).
- A registered app in the
  [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) with
  its **Client ID** and **Client Secret**.
- A live LLM provider key (Gemini `AIza…`/`AQ.…` or OpenAI `sk-…`) — see
  ARCHITECTURE.md §8 and §11.4. **Never** commit a real key; **never** use a
  `mock_sk_*` placeholder in a deployed environment.

Vercel auto-detects Next.js; no custom build settings are required. The
defaults are correct:

| Setting          | Value                       |
| ---------------- | --------------------------- |
| Build Command    | `next build`                |
| Install Command  | `npm install`               |
| Output           | (framework default)         |
| Node.js Version  | 20.x or later               |

`next.config.ts` is intentionally empty; no per-deploy config changes are
needed there.

---

## 2. Configuring Environment Secrets

### 2.1 The variables

All secrets are **server-only** and are read exclusively inside
`src/app/api/**` (ARCHITECTURE.md §8). None are prefixed `NEXT_PUBLIC_`, so
none are inlined into the client bundle — keep it that way.

| Variable                | Required | Read by                                              | Notes |
| ----------------------- | :------: | ---------------------------------------------------- | ----- |
| `SPOTIFY_CLIENT_ID`     |    ✅    | `api/auth/login`, `api/auth/callback`                | Public-ish Spotify app id. |
| `SPOTIFY_CLIENT_SECRET` |    ✅    | `api/auth/*`, `api/library`, `api/export`            | **Doubles as the cookie-signing secret** (see 2.4). Treat as highly sensitive. |
| `SPOTIFY_REDIRECT_URI`  |    ✅    | `api/auth/login`, `api/auth/callback`                | Must be the **production HTTPS callback URL** and match the Spotify Dashboard exactly (see §3). |
| `LLM_API_KEY`           |    ✅    | `api/categorize`, `api/refine`                       | Live provider key. Routing (Gemini vs OpenAI) is by key prefix — ARCHITECTURE.md §11.4. |
| `LLM_MODEL`             |  ✅\*   | `api/categorize`, `api/refine`                       | \*Optional in code — falls back to `gemini-2.5-flash-lite` if unset — but **set it explicitly** so the deployed model is not left to a default. |

> **Model default caveat.** The route handlers default to
> `gemini-2.5-flash-lite` when `LLM_MODEL` is absent
> (`src/app/api/categorize/route.ts`, `src/app/api/refine/route.ts`). This is
> the value in `.env.example`. ARCHITECTURE.md §8 shows `gemini-2.0-flash` as
> an illustrative example — pin whichever supported model you actually intend
> to run.

### 2.2 Setting them in the Vercel dashboard

1. Project → **Settings → Environment Variables**.
2. Add each variable above. For its **Environment**, select **Production**
   (add **Preview**/**Development** too if you want preview deployments and
   `vercel dev` to work — note each environment needs its **own**
   `SPOTIFY_REDIRECT_URI`, see §3.3).
3. Mark values **Sensitive** where offered so they are write-only after save.
4. **Redeploy** after adding or changing any variable — Vercel injects env
   vars at build/boot time and does not hot-reload them into existing
   deployments (the same reason ARCHITECTURE.md §11.4 rule 5 says to restart
   `npm run dev` locally).

### 2.3 Setting them via the CLI (alternative)

```bash
vercel env add SPOTIFY_CLIENT_ID production
vercel env add SPOTIFY_CLIENT_SECRET production
vercel env add SPOTIFY_REDIRECT_URI production
vercel env add LLM_API_KEY production
vercel env add LLM_MODEL production
# pull them locally for parity checks (writes .env.local — keep it gitignored):
vercel env pull .env.local
```

### 2.4 `SPOTIFY_CLIENT_SECRET` is also the cookie-signing key

The OAuth login/callback flow signs the PKCE `code_verifier` and anti-CSRF
`state` cookies using `SPOTIFY_CLIENT_SECRET` as the HMAC secret
(`signCookieValue(..., config.cookieSecret)` in
`src/app/api/auth/login/route.ts`, where `cookieSecret =
process.env.SPOTIFY_CLIENT_SECRET`). Implications:

- **Rotating the Spotify client secret invalidates in-flight login cookies.**
  Rotate during low traffic; users mid-login simply retry.
- Because these are `httpOnly`, `Secure` cookies over HTTPS on Vercel, they
  are never exposed to the client bundle — do not attempt to move this secret
  to a `NEXT_PUBLIC_` variable.

### 2.5 If a required variable is missing

The auth routes fail closed: `readAuthConfig()` / `readCallbackConfig()`
return `null` when any of client id, redirect URI, or client secret is absent,
and the handler responds **HTTP 500** with an `AppError`
(`"Spotify OAuth environment configuration is missing…"`). A 500 on
`/api/auth/login` immediately after deploy almost always means a missing or
misspelled env var — check §2.2 step 4 (redeploy) first.

---

## 3. Production Redirect URIs (Spotify Developer Dashboard)

This is the single most common source of post-deploy OAuth failures.

### 3.1 What the code does with it

`SPOTIFY_REDIRECT_URI` is used in **two** places, so it must be the full
production URL, not just a path:

1. It is sent to Spotify as `redirect_uri` when building the authorize URL
   (`buildAuthorizeUrl` in `api/auth/login`). Spotify rejects the request with
   `INVALID_CLIENT: Invalid redirect URI` unless this **exactly** matches a URI
   registered in the dashboard.
2. Its **origin** is reused for post-login redirects back into the app
   (`resolveAppOrigin(redirectUri, request)` in `api/auth/callback`). If it
   points at the wrong host, users land on the wrong origin after consenting.

### 3.2 Registering the production URI

1. Determine your production origin. For the default Vercel domain that is
   `https://<your-project>.vercel.app`; for a custom domain it is
   `https://your-domain.com`.
2. The callback path is fixed by the route file location:
   `/api/auth/callback`. So the production redirect URI is:

   ```
   https://<your-project>.vercel.app/api/auth/callback
   ```

3. In the Spotify Developer Dashboard → your app → **Settings → Edit** →
   **Redirect URIs**, add that **exact** string and **Save**.
4. Set the identical string as `SPOTIFY_REDIRECT_URI` in Vercel (§2.2).

**Exactness rules (Spotify matches literally):**

- **HTTPS is mandatory** for any non-loopback host. The dev value
  `http://127.0.0.1:3000/api/auth/callback` (plain HTTP loopback) is allowed
  **only** for local development — it will not work as a production URI.
- No trailing slash, correct case, correct path — a difference of one
  character is a rejected redirect.
- Do **not** use `localhost` in production. (Even locally this project uses
  `127.0.0.1` deliberately — see `.env.example` and the callback's
  `resolveAppOrigin` comment — because cookie host must match the dev server
  bound by `next dev -H 127.0.0.1`.)

### 3.3 Custom domains and preview deployments

- **Custom domain:** once you attach `your-domain.com` in Vercel, register
  `https://your-domain.com/api/auth/callback` in Spotify and update the
  Production `SPOTIFY_REDIRECT_URI` to match. You may keep the `*.vercel.app`
  URI registered simultaneously (Spotify allows multiple redirect URIs).
- **Preview deployments** get unique, changing URLs
  (`https://<project>-<hash>.vercel.app`), which cannot each be pre-registered
  with Spotify. OAuth login therefore will not complete on arbitrary preview
  URLs. Options: (a) test OAuth only against Production / a stable alias, or
  (b) assign a **stable preview alias domain** and register its callback URI.
  Set the Preview-environment `SPOTIFY_REDIRECT_URI` to whichever stable URL
  you registered.

---

## 4. Tuning `DEFAULT_RATE_LIMIT_POLICY` for Serverless Timeouts

### 4.1 Why this matters on Vercel

Vercel Functions have a **maximum execution duration** (`maxDuration`). A
serverless invocation that exceeds it is killed and the client sees a 504 —
mid-sync, mid-categorization, or mid-export. Several routes in this app can run
long:

- `GET /api/library` — paginates a **1,000+ track** library 50 at a time and
  hydrates audio features (ARCHITECTURE.md §6.2).
- `POST /api/categorize` and `POST /api/refine` — one or more LLM round-trips.
- `POST /api/export` — batched playlist creation, 100 URIs/request
  (ARCHITECTURE.md §6.4).

None of these routes currently sets `maxDuration`, so each inherits the Vercel
**plan/project default**. The Spotify client's retry/backoff behavior — defined
by `DEFAULT_RATE_LIMIT_POLICY` — determines the *worst-case wall-clock time* of
a single request, and that must fit inside `maxDuration`.

### 4.2 The current policy

From `src/lib/spotify/config.ts`:

```ts
export const DEFAULT_RATE_LIMIT_POLICY: RateLimitPolicy = {
  pageSize: 50,
  maxConcurrentRequests: 4,
  maxRetries: 5,
  baseBackoffMs: 500,
  maxBackoffMs: 30_000,   // 30s
  jitterRatio: 0.25,
};
```

Two behaviors in `src/lib/spotify/client.ts` are decisive for serverless:

1. **`maxBackoffMs` is a hard ceiling on any single wait.** On a `429`, the
   client waits `Retry-After` if present, else exponential backoff — but if
   that wait **exceeds `maxBackoffMs`**, it does **not** sleep; it bails
   immediately with `spotify/rate-limited`
   (`if (waitMs > policy.maxBackoffMs) { … return … }`). This is intentional
   serverless-safe design: a single 429 can never hang a function longer than
   ~30s.
2. **Total worst-case sleeping ≈ `maxRetries × maxBackoffMs`.** With the
   defaults that is `5 × 30s = 150s` of backoff on a single pathological
   request chain, plus the request time itself.

### 4.3 The rule to satisfy

> **`maxRetries × maxBackoffMs` (plus request time) must be < the function's
> `maxDuration`.**

With defaults that lower bound is ~150s. So:

- On a plan whose function `maxDuration` is **60s** (a common default), the
  default policy can theoretically outlast the function. Either raise
  `maxDuration` or tighten the policy.
- On a plan allowing **300s**, the defaults fit comfortably.

### 4.4 How to tune — two levers

**Lever A — raise the function budget (`maxDuration`).** Add to each
long-running route handler:

```ts
// src/app/api/library/route.ts (and categorize / refine / export)
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300; // seconds; must be ≤ your Vercel plan's cap
```

`maxDuration` caps are plan-dependent — confirm the ceiling for your plan in
Vercel's docs before setting a value; setting above the cap fails the build.

**Lever B — tighten `DEFAULT_RATE_LIMIT_POLICY`** so worst-case retry time
fits a smaller budget. Edit `src/lib/spotify/config.ts`, or pass a per-call
override — `spotifyFetch` accepts `options.policy` and defaults to
`DEFAULT_RATE_LIMIT_POLICY` only when omitted (`src/lib/spotify/client.ts`).

Example: fit within a ~60s budget while staying resilient —

```ts
export const DEFAULT_RATE_LIMIT_POLICY: RateLimitPolicy = {
  pageSize: 50,
  maxConcurrentRequests: 4,
  maxRetries: 3,        // 5 → 3
  baseBackoffMs: 500,
  maxBackoffMs: 8_000,  // 30_000 → 8_000  ⇒ worst-case sleep ≈ 3 × 8s = 24s
  jitterRatio: 0.25,
};
```

Guidance per field for serverless:

| Field                   | Effect of raising it                          | Serverless consideration |
| ----------------------- | --------------------------------------------- | ------------------------ |
| `maxRetries`            | More resilience to transient 429s             | Multiplies worst-case duration. Keep `maxRetries × maxBackoffMs` under `maxDuration`. |
| `maxBackoffMs`          | Longer single waits before bailing            | The dominant term in worst-case duration **and** the hard bail ceiling. Lower it to fail fast under tight `maxDuration`. |
| `baseBackoffMs`         | Slower ramp of exponential backoff            | Minor; affects early attempts only. |
| `maxConcurrentRequests` | More parallel Spotify calls (faster sync)     | Higher concurrency finishes sooner (helps beat the timeout) but risks tripping Spotify's 429s more often, and uses more function memory. `4` is a safe default. |
| `pageSize`              | Fewer round-trips per library                 | 50 is Spotify's max for saved tracks; leave as-is. |
| `jitterRatio`          | More randomization (anti-thundering-herd)      | Keep ~`0.25`; negligible duration impact. |

### 4.5 Recommended production posture

- **Preferred:** keep the resilient defaults and set `maxDuration = 300` on
  `library`, `categorize`, `refine`, and `export` (if your plan allows 300s).
  This preserves maximum 429 tolerance for large libraries.
- **If constrained to a ~60s budget:** apply Lever B (e.g. `maxRetries: 3`,
  `maxBackoffMs: 8_000`) so a single request cannot exceed the function
  window, and surface the `spotify/rate-limited` `AppError` to the user with a
  retry affordance rather than letting the function 504.
- When a 429 bail returns `retryAfterSeconds`, honor it in the UI — the client
  already propagates it on the `AppError` (ARCHITECTURE.md §6.3).

---

## 5. Deploy

### 5.1 Git-connected (recommended)

1. Push to the production branch (`main`).
2. Vercel builds and deploys automatically. Confirm the build ran
   `next build` and that all §2 env vars are present for **Production**.

### 5.2 CLI

```bash
vercel          # deploy a preview
vercel --prod   # promote to production
```

---

## 6. Post-Deploy Verification

1. **Build sanity locally first** (catches type/lint regressions before they
   reach Vercel — ARCHITECTURE.md §7, §10):

   ```bash
   npx tsc --noEmit     # strict type check — must be clean
   npm run lint         # ESLint flat config — no `any`/unsafe errors
   npm run build        # production build
   ```

2. **OAuth round-trip:** open the production URL, click connect, complete the
   Spotify consent screen, and confirm you are redirected back to the app
   (validates `SPOTIFY_REDIRECT_URI` + Dashboard registration, §3).
3. **Library sync:** load Liked Songs and watch the progress indicator advance
   for a large library (validates pagination + timeout budget, §4).
4. **AI + export:** run a categorization, a refinement, and an export of one
   category (validates `LLM_API_KEY`/`LLM_MODEL` and the export endpoint).
5. **Function logs:** in Vercel → **Deployments → Functions/Logs**, watch for
   `[spotifyFetch] 429 …` bail messages or timeouts under real load; if you see
   504s during library sync, revisit §4.3–§4.5.

---

## 7. Troubleshooting

| Symptom | Likely cause | Fix |
| ------- | ------------ | --- |
| `500` on `/api/auth/login` right after deploy | Missing/misspelled `SPOTIFY_CLIENT_ID`, `SPOTIFY_REDIRECT_URI`, or `SPOTIFY_CLIENT_SECRET` | Add the var(s) for Production and **redeploy** (§2.2, §2.5). |
| Spotify shows `INVALID_CLIENT: Invalid redirect URI` | `SPOTIFY_REDIRECT_URI` doesn't byte-match a registered Dashboard URI (scheme/host/path/trailing slash) | Register the exact production HTTPS callback URL (§3.2). |
| Logged in but bounced to the wrong origin | `SPOTIFY_REDIRECT_URI` origin ≠ deployed origin | Point it at the real production origin (§3.1). |
| `500` from `/api/categorize` or `/api/refine` with a placeholder-key error | `LLM_API_KEY` unset or a `mock_sk_*`/template value | Set the live key (ARCHITECTURE.md §11.4) and redeploy. |
| `429` / `spotify/rate-limited` returned quickly on large syncs | A single required wait exceeded `maxBackoffMs` (hard bail) | Expected safety behavior; surface retry in UI or raise `maxBackoffMs`/`maxDuration` (§4). |
| `504` / function timeout mid-sync or mid-export | Worst-case retry time exceeds the function `maxDuration` | Apply §4.4 — raise `maxDuration` (Lever A) or tighten the policy (Lever B). |
| Env var change had no effect | Vercel injects env at build/boot, not at runtime | **Redeploy** after any env change (§2.2 step 4). |

---

## 8. Security Checklist (pre-launch)

- [ ] No secrets committed; `.env.local` is gitignored and never bundled
      (ARCHITECTURE.md §8, §11.4).
- [ ] No `NEXT_PUBLIC_` prefix on any of the §2 secrets.
- [ ] `LLM_API_KEY` is a **live** key, not a `mock_sk_*` or template value.
- [ ] `SPOTIFY_REDIRECT_URI` is HTTPS and byte-matches the Spotify Dashboard.
- [ ] Production redirect URI registered in Spotify; dev `127.0.0.1` URI is
      **not** relied on in production.
- [ ] `SPOTIFY_CLIENT_SECRET` rotation plan understood (it also signs auth
      cookies — §2.4).
- [ ] `npx tsc --noEmit` and `npm run lint` are clean on the deployed commit.
