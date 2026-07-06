# `src/context`

Local-first session state and recovery. Holds the React context/provider that
owns the `UserSession` model and persists it to `localStorage` so a page
refresh restores the dashboard without re-fetching Spotify.

## Responsibilities

- **`SessionContext.tsx`** — Provider + typed hooks (`useSession`,
  `useSessionDispatch`). State transitions go through an immutable reducer.
- **`sessionReducer.ts`** — Pure reducer over `UserSession` with a closed
  union of actions (exhaustively typed, no `any`).
- **`persistence.ts`** — Debounced serialize/deserialize to `localStorage`
  with schema `version` checks and safe migration.

See root `ARCHITECTURE.md` for the local-first recovery philosophy.
