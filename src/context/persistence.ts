/**
 * Debounced, versioned localStorage persistence for `UserSession`
 * (see ARCHITECTURE.md §9 "Local-First Session Recovery").
 *
 * Contract: nothing in this module ever throws. Every storage/parse
 * failure is caught, logged, and resolved to a safe fallback (`null` on
 * read, a silent no-op on write) so a corrupted or stale localStorage entry
 * can never crash the app.
 */
import type { UserSession } from "@/types";
import { SESSION_SCHEMA_VERSION } from "./sessionReducer";

const STORAGE_KEY = "spotify-ai-playlists:session";
const DEFAULT_DEBOUNCE_MS = 500;

type UnknownRecord = Record<string, unknown>;

/* -------------------------------------------------------------------------- */
/*  Environment guards                                                         */
/* -------------------------------------------------------------------------- */

function isStorageAvailable(): boolean {
  try {
    return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
  } catch {
    // Some environments (privacy modes, disabled storage) throw on access.
    return false;
  }
}

function reportStorageError(operation: "load" | "save" | "clear", cause: unknown): void {
  if (typeof console !== "undefined") {
    console.warn(`[session/persistence] Failed to ${operation} session in localStorage.`, cause);
  }
}

/* -------------------------------------------------------------------------- */
/*  Structural validation                                                      */
/* -------------------------------------------------------------------------- */

function isUnknownRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Shallow structural check that `value` looks like a `UserSession`. This is
 * intentionally not a deep schema validator — it exists to reject obviously
 * corrupt or unrelated JSON before it is trusted as a strict domain type.
 */
function isUserSessionShape(value: unknown): value is UserSession {
  if (!isUnknownRecord(value)) {
    return false;
  }

  return (
    typeof value.version === "number" &&
    "profile" in value &&
    "tokens" in value &&
    isUnknownRecord(value.syncStatus) &&
    typeof value.syncStatus.phase === "string" &&
    isUnknownRecord(value.tracks) &&
    Array.isArray(value.trackOrder) &&
    Array.isArray(value.recommendations) &&
    "activeRecommendationId" in value &&
    Array.isArray(value.pendingRefinements) &&
    "customParams" in value &&
    isUnknownRecord(value.customParams) &&
    typeof value.customParams.allowOverlaps === "boolean" &&
    typeof value.customParams.strictMode === "boolean" &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string"
  );
}

/* -------------------------------------------------------------------------- */
/*  Version migration                                                          */
/* -------------------------------------------------------------------------- */

type SessionMigration = (raw: UnknownRecord) => UnknownRecord;

/**
 * Registry of migrations keyed by the version they upgrade FROM. Add an
 * entry whenever `SESSION_SCHEMA_VERSION` is bumped so existing persisted
 * sessions can be carried forward instead of discarded, e.g.:
 *
 *   1: (raw) => ({ ...raw, version: 2, newField: defaultValue }),
 */
const SESSION_MIGRATIONS: Readonly<Record<number, SessionMigration>> = {
  1: (raw) => ({
    ...raw,
    version: 2,
    customParams: {
      allowOverlaps: false,
    },
  }),
  2: (raw) => {
    const syncStatus = isUnknownRecord(raw.syncStatus) ? raw.syncStatus : {};
    return {
      ...raw,
      version: 3,
      syncStatus: {
        ...syncStatus,
        availableSources: Array.isArray(syncStatus.availableSources)
          ? syncStatus.availableSources
          : [],
        selectedSourceIds: Array.isArray(syncStatus.selectedSourceIds)
          ? syncStatus.selectedSourceIds
          : ["liked-songs"],
      },
    };
  },
  3: (raw) => {
    const customParams = isUnknownRecord(raw.customParams) ? raw.customParams : {};
    return {
      ...raw,
      version: 4,
      customParams: {
        ...customParams,
        strictMode: typeof customParams.strictMode === "boolean" ? customParams.strictMode : true,
      },
    };
  },
};

const MAX_MIGRATION_STEPS = 25;

/**
 * Walks `raw` forward through `SESSION_MIGRATIONS` until it reaches
 * `SESSION_SCHEMA_VERSION`. Returns `null` (discard) if no migration path
 * exists, the version is newer than this build understands, or the chain
 * doesn't converge within a safe number of steps.
 */
function migrateToCurrentVersion(raw: UnknownRecord): UnknownRecord | null {
  let current = raw;
  let steps = 0;

  if (typeof current.version !== "number") {
    return null;
  }

  if (current.version > SESSION_SCHEMA_VERSION) {
    // Persisted by a newer build than this one understands — discard rather
    // than risk misinterpreting unknown fields.
    return null;
  }

  while (typeof current.version === "number" && current.version < SESSION_SCHEMA_VERSION) {
    const migration = SESSION_MIGRATIONS[current.version];
    if (migration === undefined) {
      return null;
    }

    current = migration(current);
    steps += 1;
    if (steps > MAX_MIGRATION_STEPS) {
      return null;
    }
  }

  return current;
}

/* -------------------------------------------------------------------------- */
/*  Public API                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Loads and validates the persisted session, migrating it forward if it was
 * written by an older schema version. Returns `null` (never throws) when
 * there is nothing usable to restore, in which case the caller should fall
 * back to `createInitialSession()`.
 */
export function loadSession(): UserSession | null {
  if (!isStorageAvailable()) {
    return null;
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) {
      return null;
    }

    const parsed: unknown = JSON.parse(raw);
    if (!isUnknownRecord(parsed)) {
      clearSession();
      return null;
    }

    const migrated = migrateToCurrentVersion(parsed);
    if (migrated === null || !isUserSessionShape(migrated)) {
      clearSession();
      return null;
    }

    return migrated;
  } catch (error) {
    reportStorageError("load", error);
    return null;
  }
}

/**
 * Immediately (synchronously) writes `session` to localStorage, bypassing
 * any pending debounce timer. Safe to call from `beforeunload` handlers.
 *
 * Defensive guard: if `session` carries no meaningful data (empty tracks,
 * no profile, no recommendations) AND valid data already exists in storage,
 * the write is skipped. This prevents an early-mount stale closure from
 * silently overwriting a valid stored session with an empty initial one.
 * A session is considered "meaningful" if it has a profile, any tracks, or
 * any AI recommendations.
 */
export function flushSessionSave(session: UserSession): void {
  clearPendingSave();

  if (!isStorageAvailable()) {
    return;
  }

  const wouldWriteEmptySession =
    session.profile === null &&
    session.trackOrder.length === 0 &&
    session.recommendations.length === 0;

  if (wouldWriteEmptySession) {
    try {
      const existing = window.localStorage.getItem(STORAGE_KEY);
      if (existing !== null) {
        // There is stored data; do not overwrite it with an empty session.
        return;
      }
    } catch {
      // If we can't check, fall through and write — worst case is writing
      // an empty session to already-empty storage, which is harmless.
    }
  }

  persistNow(session);
}

/** Removes the persisted session entirely (e.g. on logout or corruption). */
export function clearSession(): void {
  clearPendingSave();
  if (!isStorageAvailable()) {
    return;
  }
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch (error) {
    reportStorageError("clear", error);
  }
}

let pendingTimer: ReturnType<typeof setTimeout> | null = null;

function clearPendingSave(): void {
  if (pendingTimer !== null) {
    clearTimeout(pendingTimer);
    pendingTimer = null;
  }
}

/**
 * Schedules a debounced write of `session` to localStorage. Rapid
 * successive calls (e.g. while dragging a track between categories) collapse
 * into a single write `delayMs` after the last call.
 */
export function saveSessionDebounced(
  session: UserSession,
  delayMs: number = DEFAULT_DEBOUNCE_MS,
): void {
  if (!isStorageAvailable()) {
    return;
  }

  clearPendingSave();
  pendingTimer = setTimeout(() => {
    pendingTimer = null;
    persistNow(session);
  }, delayMs);
}

function persistNow(session: UserSession): void {
  if (!isStorageAvailable()) {
    return;
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  } catch (error) {
    reportStorageError("save", error);
  }
}
