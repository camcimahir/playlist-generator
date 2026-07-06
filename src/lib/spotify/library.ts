/**
 * Spotify Liked Songs library scraper and audio-features hydrator.
 *
 * This module is the `library.ts` node described in ARCHITECTURE.md §3, §6.2:
 *   - `fetchUserLibrary`: loops through Spotify's `/me/tracks` endpoint in
 *     chunks of 50 using `spotifyFetch`, accumulating normalized `SpotifyTrack`
 *     items from `Paginated<T>` slices and executing `onProgress` callbacks.
 *   - `hydrateAudioFeatures`: batches track IDs into chunks of 100 to query
 *     Spotify's `/audio-features` endpoint with bounded concurrency, merging
 *     results back into immutable `SpotifyTrack` objects.
 */
import type {
  AppError,
  AudioFeatures,
  IsoDateTimeString,
  Paginated,
  RateLimitPolicy,
  Result,
  SpotifyTrack,
  SpotifyTrackId,
} from "@/types";
import { createAppError } from "@/lib/spotify/auth";
import { mapConcurrent, spotifyFetch, type SpotifyFetchOptions } from "@/lib/spotify/client";
import { DEFAULT_RATE_LIMIT_POLICY, SPOTIFY_API_BASE_URL } from "@/lib/spotify/config";
import {
  normalizeNullableAudioFeatures,
  normalizePaginated,
  normalizeTrack,
} from "@/lib/spotify/normalize";

/**
 * Progress callback invoked during library fetching and synchronization.
 * Surfaced to UI components via `LibrarySyncStatus`.
 */
export type LibraryProgressCallback = (
  tracksLoaded: number,
  totalTracks: number | null,
) => void | Promise<void>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function resultOk<T>(value: T): Result<T, AppError> {
  return { ok: true, value };
}

function resultErr<T>(error: AppError): Result<T, AppError> {
  return { ok: false, error };
}

function normalizeSavedTrackItem(rawItem: unknown, index: number): Result<SpotifyTrack | null, AppError> {
  if (!isRecord(rawItem)) {
    return resultErr(
      createAppError(`Invalid saved-track wrapper at index ${index}.`, "spotify/request-failed", {
        cause: rawItem,
        retryable: false,
      }),
    );
  }

  const addedAt = rawItem.added_at;
  if (!isString(addedAt)) {
    return resultErr(
      createAppError(`Saved-track wrapper at index ${index} is missing added_at.`, "spotify/request-failed", {
        cause: rawItem,
        retryable: false,
      }),
    );
  }

  const rawTrack = rawItem.track;
  if (rawTrack === null) {
    return resultOk(null);
  }

  if (!isRecord(rawTrack)) {
    return resultErr(
      createAppError(`Saved-track wrapper at index ${index} is missing track data.`, "spotify/request-failed", {
        cause: rawItem,
        retryable: false,
      }),
    );
  }

  return normalizeTrack({
    added_at: addedAt as IsoDateTimeString,
    track: rawTrack,
  });
}

function normalizeSavedTrackPage(rawPage: unknown): Result<Paginated<SpotifyTrack>, AppError> {
  return normalizePaginated(rawPage, (rawItem, index) => {
    const savedTrackResult = normalizeSavedTrackItem(rawItem, index);
    if (!savedTrackResult.ok) {
      return savedTrackResult;
    }

    if (savedTrackResult.value === null) {
      return resultErr(
        createAppError("Saved-track wrapper contains a null/removed track.", "spotify/request-failed", {
          cause: rawItem,
          retryable: false,
        }),
      );
    }

    return resultOk(savedTrackResult.value);
  });
}

/**
 * Fetches the authenticated user's entire Liked Songs library across all
 * paginated pages (≤ 50 items per request).
 *
 * Loops until `next === null`, accumulating normalized `SpotifyTrack` items
 * into slices of `Paginated<T>` and reporting progress via `onProgress` so the
 * UI can display live loading for large libraries (1,000+ tracks).
 *
 * @param accessToken Valid Spotify OAuth access token with `user-library-read` scope.
 * @param onProgress Optional callback executed after each page is loaded.
 * @param options Optional fetch configuration overrides (policy, signal, etc.).
 */
/**
 * Metadata returned alongside the normalized tracks so the API layer and UI
 * can report sync quality (e.g. "synced 1,200 / 1,250 — 50 skipped").
 */
export interface LibrarySyncResult {
  readonly tracks: readonly SpotifyTrack[];
  /** Total track count as reported by Spotify's pagination `total` field. */
  readonly spotifyReportedTotal: number;
  /** Number of paginated pages fetched from Spotify. */
  readonly pagesFetched: number;
}

export async function fetchUserLibrary(
  accessToken: string,
  onProgress?: LibraryProgressCallback,
  options: SpotifyFetchOptions = {},
): Promise<Result<LibrarySyncResult, AppError>> {
  const policy: RateLimitPolicy = options.policy ?? DEFAULT_RATE_LIMIT_POLICY;
  const accumulatedTracks: SpotifyTrack[] = [];
  let totalTracks: number | null = null;
  let pagesFetched = 0;

  let currentUrl: string | null = `${SPOTIFY_API_BASE_URL}/me/tracks?limit=${policy.pageSize}`;

  if (onProgress !== undefined) {
    try {
      await onProgress(0, null);
    } catch (cause: unknown) {
      return {
        ok: false,
        error: createAppError("Progress callback threw an exception before fetching began.", "spotify/pagination-failed", {
          cause,
          retryable: false,
        }),
      };
    }
  }

  while (currentUrl !== null) {
    const pageResult: Result<unknown, AppError> = await spotifyFetch<unknown>(currentUrl, {
      ...options,
      accessToken,
      policy,
    });

    if (!pageResult.ok) {
      if (
        pageResult.error.code === "auth/unauthorized" ||
        pageResult.error.code === "spotify/rate-limited" ||
        pageResult.error.code === "auth/token-refresh-failed"
      ) {
        return pageResult;
      }
      return {
        ok: false,
        error: createAppError(
          `Spotify pagination failed: ${pageResult.error.message}`,
          "spotify/pagination-failed",
          {
            cause: pageResult.error.cause ?? pageResult.error,
            httpStatus: pageResult.error.httpStatus,
            retryAfterSeconds: pageResult.error.retryAfterSeconds,
            retryable: pageResult.error.retryable,
          },
        ),
      };
    }

    const normalizedPageResult: Result<Paginated<SpotifyTrack>, AppError> = normalizeSavedTrackPage(pageResult.value);

    if (!normalizedPageResult.ok) {
      return {
        ok: false,
        error: createAppError(
          `Spotify pagination failed: ${normalizedPageResult.error.message}`,
          "spotify/pagination-failed",
          {
            cause: normalizedPageResult.error.cause ?? normalizedPageResult.error,
            retryable: false,
          },
        ),
      };
    }

    const page: Paginated<SpotifyTrack> = normalizedPageResult.value;
    totalTracks = page.total;
    pagesFetched += 1;

    for (let index = 0; index < page.items.length; index += 1) {
      const item = page.items[index];
      if (item !== undefined) {
        accumulatedTracks.push(item);
      }
    }

    if (onProgress !== undefined) {
      try {
        await onProgress(accumulatedTracks.length, totalTracks);
      } catch (cause: unknown) {
        return {
          ok: false,
          error: createAppError("Progress callback threw an exception during pagination.", "spotify/pagination-failed", {
            cause,
            retryable: false,
          }),
        };
      }
    }

    currentUrl = page.next;
  }

  return {
    ok: true,
    value: {
      tracks: accumulatedTracks,
      spotifyReportedTotal: totalTracks ?? accumulatedTracks.length,
      pagesFetched,
    },
  };
}

/**
 * Hydrates audio-feature analysis (energy, valence, tempo, etc.) for a list of
 * tracks by querying Spotify's `/audio-features` endpoint in batches of ≤ 100.
 *
 * Concurrency across batches is bounded by `RateLimitPolicy.maxConcurrentRequests`.
 * Results are merged back into new readonly `SpotifyTrack` objects without mutating
 * the incoming tracks.
 *
 * @param tracks The readonly list of tracks to hydrate.
 * @param accessToken Valid Spotify OAuth access token.
 * @param options Optional fetch configuration overrides.
 */
export async function hydrateAudioFeatures(
  tracks: readonly SpotifyTrack[],
  accessToken: string,
  options: SpotifyFetchOptions = {},
): Promise<Result<readonly SpotifyTrack[], AppError>> {
  if (tracks.length === 0) {
    return { ok: true, value: [] };
  }

  const policy: RateLimitPolicy = options.policy ?? DEFAULT_RATE_LIMIT_POLICY;
  const chunks: SpotifyTrack[][] = [];
  for (let index = 0; index < tracks.length; index += 100) {
    chunks.push(tracks.slice(index, index + 100) as SpotifyTrack[]);
  }

  const batchResults = await mapConcurrent(
    chunks,
    policy.maxConcurrentRequests,
    async (chunk) => {
      const ids = chunk.map((track) => track.id).join(",");
      const url = `${SPOTIFY_API_BASE_URL}/audio-features?ids=${encodeURIComponent(ids)}`;

      const fetchResult = await spotifyFetch<unknown>(url, {
        ...options,
        accessToken,
        policy,
      });

      if (!fetchResult.ok) {
        return fetchResult;
      }

      if (!isRecord(fetchResult.value) || !Array.isArray(fetchResult.value.audio_features)) {
        return {
          ok: false,
          error: createAppError(
            "Invalid Spotify audio-features batch response payload.",
            "spotify/request-failed",
            {
              cause: fetchResult.value,
              retryable: false,
            },
          ),
        };
      }

      const rawFeaturesList: readonly unknown[] = fetchResult.value.audio_features as readonly unknown[];
      if (rawFeaturesList.length !== chunk.length) {
        return {
          ok: false,
          error: createAppError(
            `Spotify audio-features response length mismatch: expected ${chunk.length}, got ${rawFeaturesList.length}.`,
            "spotify/request-failed",
            {
              cause: fetchResult.value,
              retryable: false,
            },
          ),
        };
      }

      const chunkFeaturesMap = new Map<SpotifyTrackId, AudioFeatures | null>();
      for (let index = 0; index < chunk.length; index += 1) {
        const rawFeature = rawFeaturesList[index];
        const normResult = normalizeNullableAudioFeatures(rawFeature);
        if (!normResult.ok) {
          return normResult;
        }
        const track = chunk[index];
        if (track !== undefined) {
          chunkFeaturesMap.set(track.id, normResult.value);
        }
      }

      return { ok: true, value: chunkFeaturesMap };
    },
  );

  if (!batchResults.ok) {
    return batchResults;
  }

  const combinedFeaturesMap = new Map<SpotifyTrackId, AudioFeatures | null>();
  for (const chunkMap of batchResults.value) {
    for (const [id, features] of chunkMap.entries()) {
      combinedFeaturesMap.set(id, features);
    }
  }

  const hydratedTracks: SpotifyTrack[] = tracks.map((track) => {
    if (combinedFeaturesMap.has(track.id)) {
      return {
        ...track,
        audioFeatures: combinedFeaturesMap.get(track.id) ?? null,
      };
    }
    return track;
  });

  return { ok: true, value: hydratedTracks };
}
