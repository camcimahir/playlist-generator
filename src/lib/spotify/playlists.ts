/**
 * Spotify playlist creation and track batching helpers.
 *
 * This module is the `playlists.ts` node described in ARCHITECTURE.md §3, §6.4:
 *   - `createPlaylist`: Creates a new playlist in a user's Spotify account.
 *   - `addTracksToPlaylist`: Batches track URI additions into chunks of ≤ 100 items
 *     per POST request to respect Spotify's API limits.
 *     Uses `POST …/playlists/{id}/items` (2026 canonical — never `/tracks`; see ARCHITECTURE.md §11).
 *   - `exportPlaylistCategory`: Combines playlist creation and track chunking to
 *     export an entire `PlaylistCategory`, returning partial failure status
 *     with code `spotify/export-failed` upon error.
 */
import type {
  AppError,
  PlaylistCategory,
  Result,
  SpotifyPlaylistId,
  SpotifyPlaylistRef,
  SpotifyUri,
  SpotifyUserId,
} from "@/types";
import { createAppError } from "@/lib/spotify/auth";
import { spotifyFetch, type SpotifyFetchOptions } from "@/lib/spotify/client";
import { SPOTIFY_API_BASE_URL } from "@/lib/spotify/config";
import { normalizeSpotifyPlaylist } from "@/lib/spotify/normalize";

/**
 * Options for creating a new Spotify playlist.
 */
export interface CreatePlaylistOptions {
  readonly name: string;
  readonly description?: string;
  readonly isPublic?: boolean;
}

/**
 * Structured details extracted from a raw Spotify API error response body,
 * e.g. `{"error": {"status": 403, "message": "Insufficient client scope", "reason": "..."}}`.
 */
interface SpotifyRawErrorDetails {
  readonly message: string | null;
  readonly reason: string | null;
  readonly status: number | null;
}

/**
 * Parses the raw Spotify error payload (attached as `cause` on the AppError
 * produced by `spotifyFetch`) to recover the exact `message`, `reason`, and
 * `status` fields returned by the Spotify Web API.
 */
function extractSpotifyRawErrorDetails(cause: unknown): SpotifyRawErrorDetails {
  const empty: SpotifyRawErrorDetails = { message: null, reason: null, status: null };
  if (typeof cause !== "object" || cause === null || Array.isArray(cause)) {
    return empty;
  }
  const errorField = (cause as Record<string, unknown>).error;
  if (typeof errorField !== "object" || errorField === null || Array.isArray(errorField)) {
    return empty;
  }
  const raw = errorField as Record<string, unknown>;
  return {
    message: typeof raw.message === "string" ? raw.message : null,
    reason: typeof raw.reason === "string" ? raw.reason : null,
    status: typeof raw.status === "number" ? raw.status : null,
  };
}

/**
 * Creates a new playlist in a Spotify user's account.
 *
 * @param userId The Spotify user ID who will own the playlist.
 * @param options Playlist creation options (name, description, public/private).
 * @param accessToken Valid Spotify OAuth access token with playlist modification scope.
 * @param fetchOptions Optional fetch configuration overrides (policy, signal, etc.).
 */
export async function createPlaylist(
  // Unused: the `/me/playlists` endpoint scopes creation to the token's user.
  _userId: SpotifyUserId | string,
  options: CreatePlaylistOptions,
  accessToken: string,
  fetchOptions: SpotifyFetchOptions = {},
): Promise<Result<SpotifyPlaylistRef, AppError>> {
  const url = `${SPOTIFY_API_BASE_URL}/me/playlists`;
  // Default to a public playlist: tokens holding only `playlist-modify-public`
  // get 403 Forbidden when adding tracks to a private playlist, so explicit
  // `public: true` keeps track insertion working with either modify scope.
  const body = JSON.stringify({
    name: options.name,
    description: options.description ?? "",
    public: options.isPublic ?? true,
  });

  const response = await spotifyFetch<unknown>(url, {
    ...fetchOptions,
    method: "POST",
    headers: {
      "Authorization": `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      ...fetchOptions.headers,
    },
    body,
    accessToken,
  });

  if (!response.ok) {
    if (
      response.error.code === "auth/unauthorized" ||
      response.error.code === "auth/token-refresh-failed" ||
      response.error.code === "spotify/rate-limited"
    ) {
      return response;
    }
    const is403 = response.error.httpStatus === 403;
    const scopeHint = is403
      ? " (Possible playlist privacy scope mismatch: check if token has playlist-modify-private/playlist-modify-public)"
      : "";
    return {
      ok: false,
      error: createAppError(
        `Failed to create Spotify playlist '${options.name}': ${response.error.message}${scopeHint}`,
        "spotify/export-failed",
        {
          cause: response.error.cause ?? response.error,
          httpStatus: response.error.httpStatus,
          retryAfterSeconds: response.error.retryAfterSeconds,
          retryable: response.error.retryable,
        },
      ),
    };
  }

  const normalized = normalizeSpotifyPlaylist(response.value);
  if (!normalized.ok) {
    return {
      ok: false,
      error: createAppError(
        `Failed to normalize Spotify playlist response: ${normalized.error.message}`,
        "spotify/export-failed",
        {
          cause: normalized.error.cause ?? normalized.error,
          retryable: false,
        },
      ),
    };
  }

  return normalized;
}

/**
 * Adds track URIs to an existing Spotify playlist in batched chunks of maximum 100 items per request.
 *
 * @param playlistId The Spotify playlist ID where tracks will be added.
 * @param trackUris Array of Spotify track URIs (or plain strings formatted as `spotify:track:id`) to add.
 * @param accessToken Valid Spotify OAuth access token with playlist modification scope.
 * @param fetchOptions Optional fetch configuration overrides (policy, signal, etc.).
 */
export async function addTracksToPlaylist(
  playlistId: SpotifyPlaylistId | string,
  trackUris: readonly SpotifyUri[] | readonly string[],
  accessToken: string,
  fetchOptions: SpotifyFetchOptions = {},
): Promise<Result<readonly string[], AppError>> {
  if (trackUris.length === 0) {
    return { ok: true, value: [] };
  }

  const formattedUris = trackUris
    .map((id) => id.trim())
    .filter((id) => id.length > 0)
    .map((id) => (id.startsWith("spotify:") ? id : `spotify:track:${id}`));

  if (formattedUris.length === 0) {
    return { ok: true, value: [] };
  }

  const snapshotIds: string[] = [];
  const chunkSize = 100;

  for (let index = 0; index < formattedUris.length; index += chunkSize) {
    const chunk = formattedUris.slice(index, index + chunkSize);
    const url = `${SPOTIFY_API_BASE_URL}/playlists/${encodeURIComponent(playlistId)}/items`;
    const body = JSON.stringify({
      uris: chunk,
    });

    console.log(`[Track Batcher] Adding ${formattedUris.length} tracks to playlist ${playlistId}. Payload:`, body);
    const result = await spotifyFetch<Record<string, unknown>>(url, {
      ...fetchOptions,
      method: "POST",
      headers: {
        "Authorization": `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        ...fetchOptions.headers,
      },
      body,
      accessToken,
    });

    if (!result.ok) {
      if (
        result.error.code === "auth/unauthorized" ||
        result.error.code === "auth/token-refresh-failed"
      ) {
        return result;
      }
      // Surface the raw Spotify error body (message/reason/status) before
      // wrapping into AppError, so 403 scope rejections are diagnosable.
      const rawDetails = extractSpotifyRawErrorDetails(result.error.cause);
      console.error(
        `[Track Batcher] Spotify rejected track addition to playlist ${playlistId} ` +
          `(HTTP ${result.error.httpStatus ?? "unknown"}). ` +
          `Spotify error message: "${rawDetails.message ?? result.error.message}". ` +
          `Spotify error reason: "${rawDetails.reason ?? "not provided"}". ` +
          `Spotify error status: ${rawDetails.status ?? "not provided"}.`,
      );
      const is403 = result.error.httpStatus === 403;
      const scopeHint = is403
        ? " (Possible playlist privacy scope mismatch: check if token has playlist-modify-private/playlist-modify-public)"
        : "";
      const reasonSuffix = rawDetails.reason !== null ? ` [reason: ${rawDetails.reason}]` : "";
      return {
        ok: false,
        error: createAppError(
          `Failed to add track batch (${index + 1} to ${index + chunk.length}) to playlist: ${result.error.message}${reasonSuffix}${scopeHint}`,
          "spotify/export-failed",
          {
            cause: result.error.cause ?? result.error,
            httpStatus: result.error.httpStatus,
            retryAfterSeconds: result.error.retryAfterSeconds,
            retryable: result.error.retryable,
          },
        ),
      };
    }

    const snapshotId =
      typeof result.value === "object" && result.value !== null && typeof result.value.snapshot_id === "string"
        ? result.value.snapshot_id
        : "";
    snapshotIds.push(snapshotId);
  }

  return { ok: true, value: snapshotIds };
}

/**
 * Exports a single playlist category to Spotify by creating a playlist and adding
 * all member tracks in batched chunks.
 *
 * @param userId The Spotify user ID who will own the playlist.
 * @param category The category to export.
 * @param accessToken Valid Spotify OAuth access token.
 * @param fetchOptions Optional fetch configuration overrides.
 */
export async function exportPlaylistCategory(
  userId: SpotifyUserId | string,
  category: PlaylistCategory,
  accessToken: string,
  fetchOptions: SpotifyFetchOptions = {},
): Promise<Result<PlaylistCategory, AppError>> {
  const createResult = await createPlaylist(
    userId,
    {
      name: category.name,
      description: category.description,
      isPublic: true,
    },
    accessToken,
    fetchOptions,
  );

  if (!createResult.ok) {
    if (
      createResult.error.code === "auth/unauthorized" ||
      createResult.error.code === "auth/token-refresh-failed"
    ) {
      return createResult;
    }
    return {
      ok: false,
      error: createAppError(
        `Failed to create Spotify playlist for category '${category.name}': ${createResult.error.message}`,
        "spotify/export-failed",
        {
          cause: createResult.error.cause ?? createResult.error,
          httpStatus: createResult.error.httpStatus,
          retryAfterSeconds: createResult.error.retryAfterSeconds,
          retryable: createResult.error.retryable,
        },
      ),
    };
  }

  const playlistRef = createResult.value;
  const trackUris: SpotifyUri[] = [];
  for (const trackId of category.trackIds) {
    const trimmed = trackId.trim();
    if (trimmed.length > 0) {
      const uri = trimmed.startsWith("spotify:") ? trimmed : `spotify:track:${trimmed}`;
      trackUris.push(uri as SpotifyUri);
    }
  }

  const addResult = await addTracksToPlaylist(
    playlistRef.id,
    trackUris,
    accessToken,
    fetchOptions,
  );

  if (!addResult.ok) {
    if (
      addResult.error.code === "auth/unauthorized" ||
      addResult.error.code === "auth/token-refresh-failed"
    ) {
      return addResult;
    }
    const is403 = addResult.error.httpStatus === 403;
    const scopeHint = is403
      ? " (Possible playlist privacy scope mismatch: check if token has playlist-modify-private/playlist-modify-public)"
      : "";
    return {
      ok: false,
      error: createAppError(
        `Playlist created (${playlistRef.id}) but failed to add track batches for '${category.name}': ${addResult.error.message}${scopeHint}`,
        "spotify/export-failed",
        {
          cause: addResult.error.cause ?? addResult.error,
          httpStatus: addResult.error.httpStatus,
          retryAfterSeconds: addResult.error.retryAfterSeconds,
          retryable: addResult.error.retryable,
        },
      ),
    };
  }

  const exportedCategory: PlaylistCategory = {
    ...category,
    exportedPlaylistId: playlistRef.id,
  };

  return { ok: true, value: exportedCategory };
}
