# `src/lib/ai`

LLM orchestration layer for categorization and refinement. Isolated so AI
agents can iterate on prompts and parsing without Spotify or UI coupling.

## Responsibilities

- **`compression.ts`** — Convert `SpotifyTrack[]` into `CompressedTrack[]`
  and chunk them to respect model context windows (token budgeting for
  1,000+ track libraries).
- **`precluster.ts`** — Algorithmic pre-clustering filter (Step 12) that evaluates
  physical/numeric criteria (release era, audio features) before LLM compression.
- **`prompts.ts`** — Prompt templates keyed by `ClusteringStrategy`
  (mood / sub-genre / era / sonic-profile / hybrid) plus the refinement
  prompt builder.
- **`categorize.ts`** — Run the initial categorization; assemble chunked
  responses into a single `ClusterRecommendation`.
- **`refine.ts`** — Apply a natural-language `RefinementPrompt` to an existing
  recommendation and return a new revision.
- **`parse.ts`** — Validate/narrow the model's JSON output (`unknown` →
  strict types), mapping `ref` indices back to real track ids.

See root `ARCHITECTURE.md` for the token-compression strategy.
