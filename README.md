# Spotify AI Playlist Curator

**Live site:** https://playlist-generator-tau.vercel.app

If you've got thousands of songs in Spotify and no real organization, this app fixes that. You connect your account, tell it how you want your music grouped (by mood, era, sub-genre, or your own scheme), and an AI sorts every track into named playlists. You review the result, tweak it in plain English, and push the playlists back to Spotify for real.

I built it as a portfolio project. The AI call itself is the easy part. The work that actually took thought was everything around it: keeping token costs down on big libraries, making sure the AI never quietly loses one of your songs, staying up when the model provider throttles you, and locking down the login flow.

**Built with:** Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4, the OpenAI SDK running against the Gemini API, and the Spotify Web API with OAuth 2.0 and PKCE.

## What it does

You can pull in your Liked Songs and any of your playlists at once, and duplicates get cleaned up as they load. Pick a grouping strategy or describe your own. You decide how many playlists you want, name them ahead of time if you like, and choose whether a song is allowed to appear in more than one.

There are two ways the AI can behave. Strict mode only files a song when it's confident, and leaves the rest in a review pile. Distributor mode finds a home for everything. If the first pass isn't quite right, you can type something like "merge the two ambient lists and pull the high-tempo Turkish pop into its own playlist," and it reworks the structure.

Every run is saved during your session, so you can jump between different setups without paying for another AI call. When you're happy, the app creates the playlists in your actual Spotify account.

## How it works

```
 Spotify login (OAuth + PKCE)
        |
        v
 Load library  ->  Remove duplicates  ->  Compress tracks (IDs -> 1..N, short keys)
                                                  |
                                                  v
                                       Split into context-sized batches
                                                  |
                                                  v
                                  Send to AI (auto-failover across models)
                                                  |
                                                  v
                        Validate the response  ->  Account for every track
                                                  |
                        +-------------------------+-------------------------+
                        v                                                   v
                 Named playlists                              "Unassigned / Needs Review"
                        |
              Refine in plain English  ->  Export to Spotify
```

A few parts I'm proud of.

**Cutting the token cost.** Before anything goes to the model, each Spotify track gets shrunk down. The 36-character track IDs become simple numbers (1, 2, 3, and so on), long field names collapse to single letters, and empty fields are dropped instead of sent as null. On the project's own 1,000-track benchmark that shrinks the payload by roughly 80 to 89 percent, which is what lets a large library fit in one request. Libraries too big for a single call get split into batches, and later batches are told which playlists already exist so the model reuses them instead of making near-duplicates.

**Never losing a song.** AI models are unpredictable. Now and then one will drop a track or invent an ID that was never in your library. Every response runs through a check that compares what came back against the original list, throws out any made-up IDs, and catches anything the model forgot. Those orphaned tracks land in an "Unassigned / Needs Review" drawer. However the AI behaves, every song is accounted for.

**Staying up when things fail.** The AI layer keeps an ordered list of models. If a request comes back throttled or errored, it moves to the next model automatically, and retries transient failures with backoff and a bit of randomness so it doesn't hammer the server. The Spotify side is just as careful. It respects the API's "wait this long" headers, refreshes an expired login token on its own, pages through large libraries a few requests at a time, and keeps working even though Spotify recently retired the audio-features endpoint it used to rely on.

**Editing without blowing the token budget.** Follow-up edits run as a second AI pass. For big libraries the model only sends back the changes it's making (rename this, merge those, move these tracks) rather than replaying the whole library, which keeps the response small.

**Security and type safety.** Login uses OAuth 2.0 with PKCE. Session tokens live in signed, httpOnly cookies that get verified on every request, the callback checks a CSRF token, and none of the API secrets ever reach the browser. The whole codebase is strict TypeScript with a no-`any` rule and explicit return types, and it uses a Result type for errors instead of throwing exceptions around.

## Project layout

```
src/
├── app/
│   ├── api/            Server routes (auth, library, categorize, refine, export)
│   └── dashboard/      The signed-in UI
├── components/         React components (common / library / dashboard)
├── context/            Session state, run history, persistence
├── hooks/              e.g. a guard that warns before you close an active run
├── lib/
│   ├── ai/             Compression, prompts, categorize, refine, parse, consolidate
│   └── spotify/        OAuth, API client, library loading, playlists, normalizing
└── types/              Shared types (IDs, Result, AppError)
```

The frontend stays presentational. Anything involving a secret or an AI call happens in a server route. There's a fuller writeup in [`ARCHITECTURE.md`](./ARCHITECTURE.md), and deployment notes in [`DEPLOYMENT.md`](./DEPLOYMENT.md).

## Running it locally

```bash
npm install
cp .env.example .env.local   # fill in the values below
npm run dev                  # http://127.0.0.1:3000
```

You'll need these environment variables:

| Variable | What it's for |
| --- | --- |
| `SPOTIFY_CLIENT_ID` | Your Spotify app's client ID |
| `SPOTIFY_CLIENT_SECRET` | Also used to sign the session cookie |
| `SPOTIFY_REDIRECT_URI` | The OAuth callback URL |
| `LLM_API_KEY` | Gemini or any OpenAI-compatible key |
| `LLM_MODEL` | Default model, e.g. `gemini-2.5-flash-lite` |

There's also a set of test scripts (`npm run test:compression`, `test:parse`, `test:api`, `test:security`, `test:refine`, and more) that exercise the compression, parsing, accounting, and API layers without a live account.

## Tech stack

On the frontend: Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4, and `@hello-pangea/dnd` for drag and drop. On the backend: Next.js server routes on the Node runtime, with NDJSON streaming for live progress. For the AI: the OpenAI SDK pointed at Gemini's OpenAI-compatible endpoint, with model failover and structured JSON prompting. And the Spotify Web API for login (OAuth 2.0 and PKCE), loading your library, and creating playlists. Deployed on Vercel.

---

Built by [Mahir Camci](https://www.linkedin.com/in/mahircamci/).
