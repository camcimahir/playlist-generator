/**
 * Pure reducer over the `UserSession` model (see src/types/index.ts and
 * ARCHITECTURE.md §9 "Local-First Session Recovery").
 *
 * Every case returns a brand-new `UserSession` object — no mutation of the
 * incoming `state` or any of its nested `readonly` structures. The action
 * union is closed; the exhaustive `switch` below causes a compile error if a
 * new `SessionAction` variant is added without a matching case.
 */
import type {
  CategoryId,
  ClusterRecommendation,
  CustomCategorizationParams,
  IsoDateTimeString,
  LibrarySyncStatus,
  PlaylistCategory,
  RefinementPrompt,
  SpotifyAuthTokens,
  SpotifyTrack,
  SpotifyTrackId,
  SpotifyUserProfile,
  UserSession,
} from "@/types";

/**
 * Bump this whenever the shape of `UserSession` changes, and add a matching
 * entry to the migration registry in `persistence.ts`.
 */
export const SESSION_SCHEMA_VERSION = 4;

function nowIso(): IsoDateTimeString {
  return new Date().toISOString() as IsoDateTimeString;
}

/**
 * Produces a fresh, empty session — used on first load (no persisted data),
 * on logout, and whenever persisted data cannot be safely migrated.
 */
export function createInitialSession(): UserSession {
  const timestamp = nowIso();
  const syncStatus: LibrarySyncStatus = {
    phase: "idle",
    tracksLoaded: 0,
    totalTracks: null,
    lastError: null,
    startedAt: null,
    updatedAt: null,
    availableSources: [],
    selectedSourceIds: ["liked-songs"],
  };

  return {
    version: SESSION_SCHEMA_VERSION,
    profile: null,
    tokens: null,
    syncStatus,
    tracks: {},
    trackOrder: [],
    recommendations: [],
    activeRecommendationId: null,
    pendingRefinements: [],
    customParams: {
      allowOverlaps: false,
      strictMode: true,
    },
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

/* -------------------------------------------------------------------------- */
/*  Action union (closed)                                                      */
/* -------------------------------------------------------------------------- */

export type SessionAction =
  /** Replace the entire session, e.g. after loading from localStorage. */
  | {
      readonly type: "HYDRATE_SESSION";
      readonly payload: { readonly session: UserSession };
    }
  /** Discard all local state (e.g. logout). */
  | { readonly type: "RESET_SESSION" }
  | {
      readonly type: "SET_PROFILE";
      readonly payload: { readonly profile: SpotifyUserProfile | null };
    }
  | {
      readonly type: "SET_TOKENS";
      readonly payload: { readonly tokens: SpotifyAuthTokens | null };
    }
  /** Partial patch merged into the existing sync status. */
  | {
      readonly type: "SET_SYNC_STATUS";
      readonly payload: { readonly patch: Partial<LibrarySyncStatus> };
    }
  /** Upsert a page (or full set) of freshly fetched/normalized tracks. */
  | {
      readonly type: "UPDATE_LIBRARY";
      readonly payload: { readonly tracks: readonly SpotifyTrack[] };
    }
  /** Store a new (or updated) AI categorization run. */
  | {
      readonly type: "SET_RECOMMENDATION";
      readonly payload: {
        readonly recommendation: ClusterRecommendation;
        readonly makeActive?: boolean;
      };
    }
  | {
      readonly type: "SET_ACTIVE_RECOMMENDATION";
      readonly payload: { readonly recommendationId: string | null };
    }
  /**
   * Move a track between categories (drag-and-drop). `null` category ids
   * represent the "unassigned" bucket on either side of the move.
   */
  | {
      readonly type: "MOVE_TRACK";
      readonly payload: {
        readonly recommendationId: string;
        readonly trackId: SpotifyTrackId;
        readonly fromCategoryId: CategoryId | null;
        readonly toCategoryId: CategoryId | null;
        readonly toIndex?: number;
      };
    }
  /** Rename, recolor, confirm, or record an exported playlist id for a category. */
  | {
      readonly type: "UPDATE_CATEGORY";
      readonly payload: {
        readonly recommendationId: string;
        readonly categoryId: CategoryId;
        readonly patch: Partial<
          Pick<
            PlaylistCategory,
            "name" | "description" | "color" | "isConfirmed" | "exportedPlaylistId"
          >
        >;
      };
    }
  | {
      readonly type: "ADD_REFINEMENT_PROMPT";
      readonly payload: { readonly prompt: RefinementPrompt };
    }
  | {
      readonly type: "REMOVE_REFINEMENT_PROMPT";
      readonly payload: { readonly promptId: string };
    }
  | {
      readonly type: "SET_CUSTOM_PARAMS";
      readonly payload: { readonly params: Partial<CustomCategorizationParams> };
    };

/* -------------------------------------------------------------------------- */
/*  Reducer                                                                    */
/* -------------------------------------------------------------------------- */

export function sessionReducer(state: UserSession, action: SessionAction): UserSession {
  switch (action.type) {
    case "HYDRATE_SESSION":
      return {
        ...action.payload.session,
        recommendations: action.payload.session.recommendations.map((rec) => ({
          ...rec,
          categories: rec.categories.filter((cat) => cat.trackIds.length > 0),
        })),
      };

    case "RESET_SESSION":
      return createInitialSession();

    case "SET_PROFILE":
      return { ...state, profile: action.payload.profile, updatedAt: nowIso() };

    case "SET_TOKENS":
      return { ...state, tokens: action.payload.tokens, updatedAt: nowIso() };

    case "SET_SYNC_STATUS":
      return {
        ...state,
        syncStatus: { ...state.syncStatus, ...action.payload.patch, updatedAt: nowIso() },
        updatedAt: nowIso(),
      };

    case "UPDATE_LIBRARY":
      return applyLibraryUpdate(state, action.payload.tracks);

    case "SET_RECOMMENDATION":
      return applySetRecommendation(
        state,
        action.payload.recommendation,
        action.payload.makeActive ?? true,
      );

    case "SET_ACTIVE_RECOMMENDATION":
      return {
        ...state,
        activeRecommendationId: action.payload.recommendationId,
        updatedAt: nowIso(),
      };

    case "MOVE_TRACK":
      return applyMoveTrack(state, action.payload);

    case "UPDATE_CATEGORY":
      return applyUpdateCategory(state, action.payload);

    case "ADD_REFINEMENT_PROMPT":
      return {
        ...state,
        pendingRefinements: [...state.pendingRefinements, action.payload.prompt],
        updatedAt: nowIso(),
      };

    case "REMOVE_REFINEMENT_PROMPT":
      return {
        ...state,
        pendingRefinements: state.pendingRefinements.filter(
          (prompt) => prompt.id !== action.payload.promptId,
        ),
        updatedAt: nowIso(),
      };

    case "SET_CUSTOM_PARAMS":
      return {
        ...state,
        customParams: { ...state.customParams, ...action.payload.params },
        updatedAt: nowIso(),
      };

    default: {
      // Exhaustiveness guard: a new SessionAction variant without a case
      // above will fail to compile here.
      const exhaustiveCheck: never = action;
      return exhaustiveCheck;
    }
  }
}

/* -------------------------------------------------------------------------- */
/*  Case helpers (kept out of the switch body for readability)                 */
/* -------------------------------------------------------------------------- */

function applyLibraryUpdate(
  state: UserSession,
  incoming: readonly SpotifyTrack[],
): UserSession {
  if (incoming.length === 0) {
    return state;
  }

  const tracks: Record<SpotifyTrackId, SpotifyTrack> = { ...state.tracks };
  const trackOrder = [...state.trackOrder];
  const knownIds = new Set(trackOrder);

  for (const track of incoming) {
    tracks[track.id] = track;
    if (!knownIds.has(track.id)) {
      knownIds.add(track.id);
      trackOrder.push(track.id);
    }
  }

  return { ...state, tracks, trackOrder, updatedAt: nowIso() };
}

function applySetRecommendation(
  state: UserSession,
  recommendation: ClusterRecommendation,
  makeActive: boolean,
): UserSession {
  const sanitizedRecommendation: ClusterRecommendation = {
    ...recommendation,
    categories: recommendation.categories.filter((cat) => cat.trackIds.length > 0),
  };
  const existingIndex = state.recommendations.findIndex((r) => r.id === sanitizedRecommendation.id);
  const recommendations =
    existingIndex === -1
      ? [...state.recommendations, sanitizedRecommendation]
      : state.recommendations.map((existing, index) =>
          index === existingIndex ? sanitizedRecommendation : existing,
        );

  return {
    ...state,
    recommendations,
    activeRecommendationId: makeActive ? sanitizedRecommendation.id : state.activeRecommendationId,
    updatedAt: nowIso(),
  };
}

function replaceRecommendation(
  state: UserSession,
  recommendationId: string,
  updater: (recommendation: ClusterRecommendation) => ClusterRecommendation,
): UserSession {
  const index = state.recommendations.findIndex((r) => r.id === recommendationId);
  if (index === -1) {
    return state;
  }

  const current = state.recommendations[index];
  if (current === undefined) {
    return state;
  }

  const recommendations = state.recommendations.map((existing, i) => {
    if (i !== index) return existing;
    const updated = updater(current);
    return {
      ...updated,
      categories: updated.categories.filter((cat) => cat.trackIds.length > 0),
    };
  });

  return { ...state, recommendations, updatedAt: nowIso() };
}

function applyMoveTrack(
  state: UserSession,
  payload: {
    readonly recommendationId: string;
    readonly trackId: SpotifyTrackId;
    readonly fromCategoryId: CategoryId | null;
    readonly toCategoryId: CategoryId | null;
    readonly toIndex?: number;
  },
): UserSession {
  return replaceRecommendation(state, payload.recommendationId, (recommendation) => {
    let categories: readonly PlaylistCategory[] = recommendation.categories;
    let unassignedTrackIds = recommendation.unassignedTrackIds;

    if (payload.fromCategoryId === null) {
      unassignedTrackIds = unassignedTrackIds.filter((id) => id !== payload.trackId);
    } else {
      categories = categories.map((category) =>
        category.id === payload.fromCategoryId
          ? { ...category, trackIds: category.trackIds.filter((id) => id !== payload.trackId) }
          : category,
      );
    }

    if (payload.toCategoryId === null) {
      unassignedTrackIds = unassignedTrackIds.includes(payload.trackId)
        ? unassignedTrackIds
        : [...unassignedTrackIds, payload.trackId];
    } else {
      categories = categories.map((category) => {
        if (category.id !== payload.toCategoryId) {
          return category;
        }
        const withoutDuplicate = category.trackIds.filter((id) => id !== payload.trackId);
        const insertAt =
          payload.toIndex === undefined
            ? withoutDuplicate.length
            : Math.max(0, Math.min(payload.toIndex, withoutDuplicate.length));
        const trackIds = [
          ...withoutDuplicate.slice(0, insertAt),
          payload.trackId,
          ...withoutDuplicate.slice(insertAt),
        ];
        return { ...category, trackIds };
      });
    }

    return { ...recommendation, categories, unassignedTrackIds };
  });
}

function applyUpdateCategory(
  state: UserSession,
  payload: {
    readonly recommendationId: string;
    readonly categoryId: CategoryId;
    readonly patch: Partial<
      Pick<PlaylistCategory, "name" | "description" | "color" | "isConfirmed" | "exportedPlaylistId">
    >;
  },
): UserSession {
  return replaceRecommendation(state, payload.recommendationId, (recommendation) => ({
    ...recommendation,
    categories: recommendation.categories.map((category) =>
      category.id === payload.categoryId ? { ...category, ...payload.patch } : category,
    ),
  }));
}
