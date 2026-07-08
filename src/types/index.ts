/**
 * Central domain model definitions for the Spotify AI Playlist utility.
 *
 * These types are the single source of truth shared across the four
 * subsystems documented in ARCHITECTURE.md:
 *   - src/lib/spotify  (OAuth + Web API access)
 *   - src/lib/ai       (LLM categorization + refinement)
 *   - src/context      (local-first session recovery)
 *   - src/components    (interactive dashboard)
 *
 * STRICTNESS CONTRACT
 * -------------------
 * - No `any`. Unknown external payloads MUST be typed as `unknown` and
 *   narrowed through a validator before being cast to these interfaces.
 * - Prefer literal string unions over open `string` where the domain is closed.
 * - All fields are `readonly` by default; mutation happens by producing new
 *   objects (aligns with the immutable reducer pattern used in /src/context).
 */

/* -------------------------------------------------------------------------- */
/*  Primitive / branded identifiers                                            */
/* -------------------------------------------------------------------------- */

/**
 * Branded string types prevent accidentally passing a track id where a
 * playlist id is expected. They are still plain strings at runtime.
 */
export type Brand<TBase, TBrand extends string> = TBase & {
  readonly __brand: TBrand;
};

export type SpotifyTrackId = Brand<string, "SpotifyTrackId">;
export type SpotifyArtistId = Brand<string, "SpotifyArtistId">;
export type SpotifyAlbumId = Brand<string, "SpotifyAlbumId">;
export type SpotifyPlaylistId = Brand<string, "SpotifyPlaylistId">;
export type SpotifyUserId = Brand<string, "SpotifyUserId">;

/** A Spotify URI, e.g. `spotify:track:6rqhFgbbKwnb9MLmUQDhG6`. */
export type SpotifyUri = Brand<string, "SpotifyUri">;

/** ISO-8601 timestamp string, e.g. `2026-07-03T21:14:00.000Z`. */
export type IsoDateTimeString = Brand<string, "IsoDateTimeString">;

/** Locally generated, client-side identifier for a proposed category. */
export type CategoryId = Brand<string, "CategoryId">;

/* -------------------------------------------------------------------------- */
/*  Spotify domain models                                                      */
/* -------------------------------------------------------------------------- */

/**
 * A lightweight artist reference as embedded on a track object.
 */
export interface SpotifyArtistRef {
  readonly id: SpotifyArtistId;
  readonly name: string;
  readonly uri: SpotifyUri;
}

/**
 * A lightweight album reference as embedded on a track object.
 */
export interface SpotifyAlbumRef {
  readonly id: SpotifyAlbumId;
  readonly name: string;
  readonly uri: SpotifyUri;
  /** Release date as returned by Spotify; precision varies (year/month/day). */
  readonly releaseDate: string;
  readonly releaseDatePrecision: "year" | "month" | "day";
  readonly images: readonly SpotifyImage[];
}

export interface SpotifyImage {
  readonly url: string;
  readonly width: number | null;
  readonly height: number | null;
}

/**
 * A lightweight playlist reference as returned when creating or querying a playlist.
 */
export interface SpotifyPlaylistRef {
  readonly id: SpotifyPlaylistId;
  readonly name: string;
  readonly uri: SpotifyUri;
}

/**
 * Metadata for a playlist or library source available for ingestion.
 */
export interface SpotifyPlaylistMetadata {
  readonly id: string;
  readonly name: string;
  readonly trackCount: number;
  readonly images: readonly SpotifyImage[];
}

/**
 * Optional audio-feature analysis for a track (Spotify `audio-features`
 * endpoint). Used by the AI engine to cluster by "sonic profile".
 * Every field is nullable because the endpoint may omit analysis for
 * some tracks (e.g. local files, podcasts).
 */
export interface AudioFeatures {
  readonly acousticness: number | null;
  readonly danceability: number | null;
  readonly energy: number | null;
  readonly instrumentalness: number | null;
  readonly liveness: number | null;
  readonly loudness: number | null;
  readonly speechiness: number | null;
  readonly valence: number | null;
  /** Beats per minute. */
  readonly tempo: number | null;
  /** Musical key using pitch-class notation (0 = C ... 11 = B), or -1. */
  readonly key: number | null;
  readonly mode: 0 | 1 | null;
  readonly timeSignature: number | null;
}

/**
 * The canonical, application-internal representation of a saved ("Liked")
 * track. This is the shape produced AFTER normalizing the raw Spotify API
 * payload. Raw API responses are typed separately as `unknown` and narrowed.
 */
export interface SpotifyTrack {
  readonly id: SpotifyTrackId;
  readonly uri: SpotifyUri;
  readonly name: string;
  readonly artists: readonly SpotifyArtistRef[];
  readonly album: SpotifyAlbumRef;
  /** Duration in milliseconds. */
  readonly durationMs: number;
  /** 0-100 Spotify popularity score. */
  readonly popularity: number;
  readonly explicit: boolean;
  /** True when the track is a user-uploaded local file (no full metadata). */
  readonly isLocal: boolean;
  /** When the user added this track to their library (Liked Songs). */
  readonly addedAt: IsoDateTimeString;
  /** Optional genres, hydrated from the artist objects when available. */
  readonly genres: readonly string[];
  /** Optional audio features, hydrated on demand for sonic clustering. */
  readonly audioFeatures: AudioFeatures | null;
}

/**
 * The compressed representation of a track sent to the LLM. Deliberately
 * minimal to conserve tokens on 1,000+ track libraries. See
 * `src/lib/ai/compression` and the "Token Compression" section of
 * ARCHITECTURE.md.
 */
export interface CompressedTrack {
  /** Stable short index used to map the LLM response back to full tracks. */
  readonly ref: number;
  /** Track title. */
  readonly t: string;
  /** Primary artist name only. */
  readonly a: string;
  /** Release year (numeric). */
  readonly y: number;
  /** Optional/Conditional genre hints. */
  readonly g?: readonly string[];
  /** Optional 3-tuple sonic fingerprint: [energy, valence, danceability]. */
  readonly s?: readonly [number, number, number];
}

/* -------------------------------------------------------------------------- */
/*  Playlist / categorization models                                           */
/* -------------------------------------------------------------------------- */

/**
 * The strategy the user asked the AI to organize their library by.
 * Drives prompt selection in `src/lib/ai/prompts`.
 */
export type ClusteringStrategy =
  | "minimal"
  | "mood"
  | "sub-genre"
  | "era"
  | "sonic-profile"
  | "hybrid"
  | "custom";

/**
 * User-specified parameters for advanced AI clustering customization.
 */
export interface CustomCategorizationParams {
  readonly targetCategoryCount?: number;
  readonly customCategoryTitles?: readonly string[];
  readonly allowOverlaps: boolean;
  readonly strictMode: boolean;
}

/**
 * A category proposed by the AI (or edited by the user) that will eventually
 * become a real Spotify playlist. This is the primary unit rendered on the
 * dashboard and reordered via drag-and-drop.
 */
export interface PlaylistCategory {
  readonly id: CategoryId;
  /** Human-facing name, editable by the user before export. */
  readonly name: string;
  /** Short AI-authored rationale explaining the grouping. */
  readonly description: string;
  /** Ordered track ids belonging to this category. */
  readonly trackIds: readonly SpotifyTrackId[];
  /** Which strategy produced this grouping. */
  readonly strategy: ClusteringStrategy;
  /** 0-1 confidence emitted by the model for this cluster. */
  readonly confidence: number;
  /** UI accent color (hex) for the category card, if assigned. */
  readonly color: string | null;
  /** Marks a category the user has confirmed for export. */
  readonly isConfirmed: boolean;
  /** Populated after a successful Spotify export. */
  readonly exportedPlaylistId: SpotifyPlaylistId | null;
}

/**
 * Result of exporting a single category to Spotify. Reports partial failure status
 * per category so the user can selectively retry failed exports.
 */
export interface CategoryExportResult {
  readonly categoryId: CategoryId;
  readonly category: PlaylistCategory;
  readonly ok: boolean;
  readonly exportedPlaylistId: SpotifyPlaylistId | null;
  readonly error: AppError | null;
}

/**
 * The complete, structured output of a single AI categorization run. Stored
 * so the user can compare/revert refinement iterations.
 */
export interface ClusterRecommendation {
  /** Unique id for this recommendation revision. */
  readonly id: string;
  /** Strategy requested for this run. */
  readonly strategy: ClusteringStrategy;
  /** The proposed categories. */
  readonly categories: readonly PlaylistCategory[];
  /** Track ids the model could not confidently place. */
  readonly unassignedTrackIds: readonly SpotifyTrackId[];
  /** Free-text summary the model produced about the overall breakdown. */
  readonly summary: string;
  /** Model identifier used (e.g. "gpt-4.1-mini"). */
  readonly model: string;
  /** Token accounting for cost/observability. */
  readonly usage: LlmTokenUsage;
  readonly createdAt: IsoDateTimeString;
}

export interface LlmTokenUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
}

/**
 * A natural-language refinement request sent back to the LLM from the
 * dashboard (e.g. "merge the two lo-fi playlists and split out the 90s").
 */
export interface RefinementPrompt {
  readonly id: string;
  /** The recommendation revision this refinement operates on. */
  readonly baseRecommendationId: string;
  readonly instruction: string;
  readonly createdAt: IsoDateTimeString;
}

/* -------------------------------------------------------------------------- */
/*  Authentication / session models                                            */
/* -------------------------------------------------------------------------- */

/**
 * OAuth token set from Spotify's Authorization Code with PKCE flow.
 * `accessToken` is short-lived; `refreshToken` is used to mint new ones.
 */
export interface SpotifyAuthTokens {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly tokenType: "Bearer";
  /** Absolute expiry as an epoch millisecond timestamp. */
  readonly expiresAt: number;
  /** Granted OAuth scopes. */
  readonly scopes: readonly SpotifyScope[];
}

/**
 * The subset of Spotify OAuth scopes this application requests.
 */
export type SpotifyScope =
  | "user-library-read"
  | "user-read-private"
  | "user-read-email"
  | "playlist-read-private"
  | "playlist-read-collaborative"
  | "playlist-modify-private"
  | "playlist-modify-public";

/**
 * The authenticated Spotify user profile.
 */
export interface SpotifyUserProfile {
  readonly id: SpotifyUserId;
  readonly displayName: string | null;
  readonly email: string | null;
  readonly country: string | null;
  readonly product: "premium" | "free" | "open" | null;
  readonly images: readonly SpotifyImage[];
}

/**
 * Progress of the (potentially long-running) library fetch. Surfaced in the
 * UI so users see paginated loading of 1,000+ tracks.
 */
export interface LibrarySyncStatus {
  readonly phase:
    | "idle"
    | "authenticating"
    | "fetching-library"
    | "hydrating-features"
    | "ready"
    | "error";
  readonly tracksLoaded: number;
  readonly totalTracks: number | null;
  readonly lastError: AppError | null;
  readonly startedAt: IsoDateTimeString | null;
  readonly updatedAt: IsoDateTimeString | null;
  readonly availableSources: readonly SpotifyPlaylistMetadata[];
  readonly selectedSourceIds: readonly string[];
  readonly sonicProfileDisabled?: boolean;
}

/**
 * The complete, serializable session persisted to local storage for
 * local-first recovery (see /src/context). Everything needed to restore the
 * dashboard after a refresh without re-fetching Spotify.
 */
export interface UserSession {
  /** Schema version to allow safe migration of persisted state. */
  readonly version: number;
  readonly profile: SpotifyUserProfile | null;
  readonly tokens: SpotifyAuthTokens | null;
  readonly syncStatus: LibrarySyncStatus;
  /** Cached liked-songs library keyed by track id for O(1) lookup. */
  readonly tracks: Readonly<Record<SpotifyTrackId, SpotifyTrack>>;
  /** Ordered ids preserving the user's library order. */
  readonly trackOrder: readonly SpotifyTrackId[];
  /** History of AI runs, newest last. */
  readonly recommendations: readonly ClusterRecommendation[];
  /** The recommendation currently displayed/edited on the dashboard. */
  readonly activeRecommendationId: string | null;
  /** Pending refinement prompts awaiting model response. */
  readonly pendingRefinements: readonly RefinementPrompt[];
  /** Advanced clustering customization parameters. */
  readonly customParams: CustomCategorizationParams;
  readonly createdAt: IsoDateTimeString;
  readonly updatedAt: IsoDateTimeString;
}

/* -------------------------------------------------------------------------- */
/*  Error handling & rate limiting                                             */
/* -------------------------------------------------------------------------- */

/**
 * Closed set of error categories used across the app for exhaustive handling.
 */
export type AppErrorCode =
  | "auth/unauthorized"
  | "auth/token-refresh-failed"
  | "spotify/rate-limited"
  | "spotify/pagination-failed"
  | "spotify/request-failed"
  | "spotify/export-failed"
  | "ai/request-failed"
  | "ai/invalid-response"
  | "ai/token-limit-exceeded"
  | "storage/persist-failed"
  | "unknown";

/**
 * A normalized application error. Every thrown/handled error should be
 * converted to this shape at subsystem boundaries.
 */
export interface AppError {
  readonly code: AppErrorCode;
  readonly message: string;
  /** Upstream HTTP status when relevant (e.g. 429, 401). */
  readonly httpStatus: number | null;
  /** For 429s: seconds to wait, parsed from the `Retry-After` header. */
  readonly retryAfterSeconds: number | null;
  /** Whether a retry could plausibly succeed. */
  readonly retryable: boolean;
  /** Opaque original cause, kept as `unknown` (never `any`). */
  readonly cause: unknown;
  readonly occurredAt: IsoDateTimeString;
}

/**
 * Generic result wrapper for operations that can fail without throwing.
 * Encourages explicit error handling over try/catch at call sites.
 */
export type Result<T, E = AppError> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

/**
 * A single page returned from a paginated Spotify collection endpoint,
 * normalized into application shape.
 */
export interface Paginated<T> {
  readonly items: readonly T[];
  /** Absolute offset of the first item in this page. */
  readonly offset: number;
  /** Requested page size. */
  readonly limit: number;
  /** Total number of items across all pages, per Spotify. */
  readonly total: number;
  /** Raw `next` URL for cursor-style continuation, or null at the end. */
  readonly next: string | null;
}

/**
 * Tunable policy controlling how the Spotify client paginates and backs off
 * on 429 responses. Consumed by `src/lib/spotify/client`.
 */
export interface RateLimitPolicy {
  /** Page size for library reads (Spotify max is 50 for saved tracks). */
  readonly pageSize: number;
  /** Max concurrent in-flight requests. */
  readonly maxConcurrentRequests: number;
  /** Max automatic retries after a 429 before surfacing an AppError. */
  readonly maxRetries: number;
  /** Base delay (ms) for exponential backoff when no `Retry-After` header. */
  readonly baseBackoffMs: number;
  /** Ceiling (ms) for a single backoff wait. */
  readonly maxBackoffMs: number;
  /** Multiplicative jitter factor (0-1) applied to backoff waits. */
  readonly jitterRatio: number;
}
