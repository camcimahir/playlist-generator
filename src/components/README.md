# `src/components`

Reusable, presentational UI building blocks. Components are typed with props
interfaces and should be free of Spotify/AI transport logic — they consume
domain models from `src/types` and callbacks from parents.

## Suggested structure

- **`layout/`** — App shell, header, auth button.
- **`library/`** — Track list, virtualized rows for 1,000+ items, sync
  progress indicator.
- **`dashboard/`** — `CategoryBoard`, `CategoryCard`, drag-and-drop track
  chips, refinement prompt bar.
- **`common/`** — Buttons, modals, toasts, skeleton loaders.

See root `ARCHITECTURE.md` for the component ownership boundaries.
