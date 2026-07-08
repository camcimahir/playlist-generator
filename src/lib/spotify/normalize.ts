import type {
  AppError,
  AudioFeatures,
  IsoDateTimeString,
  Paginated,
  Result,
  SpotifyAlbumId,
  SpotifyAlbumRef,
  SpotifyArtistId,
  SpotifyArtistRef,
  SpotifyAuthTokens,
  SpotifyImage,
  SpotifyPlaylistId,
  SpotifyPlaylistMetadata,
  SpotifyPlaylistRef,
  SpotifyScope,
  SpotifyTrack,
  SpotifyTrackId,
  SpotifyUri,
  SpotifyUserId,
  SpotifyUserProfile,
} from "@/types";

type ItemNormalizer<T> = (value: unknown, index: number) => Result<T, AppError>;
type RawRecord = Record<string, unknown>;

interface RawSpotifyImagePayload {
  readonly url: string;
  readonly width: number | null | undefined;
  readonly height: number | null | undefined;
}

interface RawSpotifyArtistPayload {
  readonly id: string;
  readonly name: string;
  readonly uri: string;
  readonly genres?: readonly string[];
}

interface RawSpotifyAlbumPayload {
  readonly id: string;
  readonly name: string;
  readonly uri: string;
  readonly release_date: string;
  readonly release_date_precision: "year" | "month" | "day";
  readonly images?: readonly RawSpotifyImagePayload[];
}

interface RawSpotifyAudioFeaturesPayload {
  readonly acousticness: number | null;
  readonly danceability: number | null;
  readonly energy: number | null;
  readonly instrumentalness: number | null;
  readonly liveness: number | null;
  readonly loudness: number | null;
  readonly speechiness: number | null;
  readonly tempo: number | null;
  readonly key: number | null;
  readonly mode: 0 | 1 | null;
  readonly time_signature: number | null;
  readonly valence: number | null;
}

interface RawSpotifyTrackPayload {
  readonly id: string;
  readonly uri: string;
  readonly name: string;
  readonly artists: readonly RawSpotifyArtistPayload[];
  readonly album: RawSpotifyAlbumPayload;
  readonly duration_ms: number;
  readonly popularity?: number | null;
  readonly explicit: boolean;
  readonly is_local: boolean;
  readonly type?: "track";
  readonly audio_features?: RawSpotifyAudioFeaturesPayload | null;
  readonly audioFeatures?: RawSpotifyAudioFeaturesPayload | null;
  readonly genres?: readonly string[];
}

interface RawSavedTrackItemPayload {
  readonly added_at: string;
  readonly track: RawSpotifyTrackPayload;
}

interface RawSpotifyPaginatedPayload {
  readonly items: readonly unknown[];
  readonly limit: number;
  readonly offset: number;
  readonly total: number;
  readonly next: string | null;
}

function nowIso(): IsoDateTimeString {
  return new Date().toISOString() as IsoDateTimeString;
}

function isRecord(value: unknown): value is RawRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isIntegerNumber(value: unknown): value is number {
  return isFiniteNumber(value) && Number.isInteger(value);
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every(isString);
}

function isSpotifyUriValue(value: unknown): value is SpotifyUri {
  return isString(value);
}

function isSpotifyTrackIdValue(value: unknown): value is SpotifyTrackId {
  return isString(value);
}

function isSpotifyAlbumIdValue(value: unknown): value is SpotifyAlbumId {
  return isString(value);
}

function isSpotifyArtistIdValue(value: unknown): value is SpotifyArtistId {
  return isString(value);
}

function isSpotifyPlaylistIdValue(value: unknown): value is SpotifyPlaylistId {
  return isString(value);
}

function isSpotifyUserIdValue(value: unknown): value is SpotifyUserId {
  return isString(value);
}

function resultOk<T>(value: T): Result<T, AppError> {
  return { ok: true, value };
}

function resultErr<T>(error: AppError): Result<T, AppError> {
  return { ok: false, error };
}

function createAppError(message: string, code: AppError["code"], cause: unknown): AppError {
  return {
    code,
    message,
    httpStatus: null,
    retryAfterSeconds: null,
    retryable: false,
    cause,
    occurredAt: nowIso(),
  };
}

function schemaError(message: string, cause: unknown, code: AppError["code"] = "spotify/request-failed"): AppError {
  return createAppError(message, code, cause);
}

function paginationError(message: string, cause: unknown): AppError {
  return createAppError(message, "spotify/pagination-failed", cause);
}

function isSpotifyImagePayload(value: unknown): value is RawSpotifyImagePayload {
  if (!isRecord(value)) {
    return false;
  }

  return (
    isString(value.url) &&
    (value.width === null || value.width === undefined || isIntegerNumber(value.width)) &&
    (value.height === null || value.height === undefined || isIntegerNumber(value.height))
  );
}

function normalizeSpotifyImage(raw: unknown): Result<SpotifyImage, AppError> {
  if (!isSpotifyImagePayload(raw)) {
    return resultErr(schemaError("Invalid Spotify image object", raw));
  }

  return resultOk({
    url: raw.url,
    width: raw.width ?? null,
    height: raw.height ?? null,
  });
}

function isSpotifyArtistPayload(value: unknown): value is RawSpotifyArtistPayload {
  if (!isRecord(value)) {
    return false;
  }

  return (
    isSpotifyArtistIdValue(value.id) &&
    isString(value.name) &&
    isSpotifyUriValue(value.uri) &&
    (value.genres === undefined || value.genres === null || isStringArray(value.genres))
  );
}

function normalizeSpotifyArtistRef(raw: unknown): Result<SpotifyArtistRef, AppError> {
  if (!isSpotifyArtistPayload(raw)) {
    return resultErr(schemaError("Invalid Spotify artist object", raw));
  }

  return resultOk({
    id: raw.id as SpotifyArtistId,
    name: raw.name,
    uri: raw.uri as SpotifyUri,
  });
}

function isSpotifyAlbumPayload(value: unknown): value is RawSpotifyAlbumPayload {
  if (!isRecord(value)) {
    return false;
  }

  return (
    isSpotifyAlbumIdValue(value.id) &&
    isString(value.name) &&
    isSpotifyUriValue(value.uri) &&
    isString(value.release_date) &&
    (value.release_date_precision === "year" ||
      value.release_date_precision === "month" ||
      value.release_date_precision === "day") &&
    (value.images === undefined ||
      value.images === null ||
      (Array.isArray(value.images) && value.images.every(isSpotifyImagePayload)))
  );
}

function valueKind(value: unknown): string {
  if (value === null) {
    return "null";
  }
  if (Array.isArray(value)) {
    return "array";
  }
  return typeof value;
}

function describeArtistPayloadIssue(value: unknown): string {
  if (!isRecord(value)) {
    return `artist is ${valueKind(value)}`;
  }
  if (!isSpotifyArtistIdValue(value.id)) {
    return `artist.id is ${valueKind(value.id)}`;
  }
  if (!isString(value.name)) {
    return `artist.name is ${valueKind(value.name)}`;
  }
  if (!isSpotifyUriValue(value.uri)) {
    return `artist.uri is ${valueKind(value.uri)}`;
  }
  if (!(value.genres === undefined || value.genres === null || isStringArray(value.genres))) {
    return `artist.genres is ${valueKind(value.genres)}`;
  }
  return "artist has an unknown invalid shape";
}

function describeAlbumPayloadIssue(value: unknown): string {
  if (!isRecord(value)) {
    return `album is ${valueKind(value)}`;
  }
  if (!isSpotifyAlbumIdValue(value.id)) {
    return `album.id is ${valueKind(value.id)}`;
  }
  if (!isString(value.name)) {
    return `album.name is ${valueKind(value.name)}`;
  }
  if (!isSpotifyUriValue(value.uri)) {
    return `album.uri is ${valueKind(value.uri)}`;
  }
  if (!isString(value.release_date)) {
    return `album.release_date is ${valueKind(value.release_date)}`;
  }
  if (
    value.release_date_precision !== "year" &&
    value.release_date_precision !== "month" &&
    value.release_date_precision !== "day"
  ) {
    return `album.release_date_precision is ${valueKind(value.release_date_precision)}`;
  }
  if (
    !(
      value.images === undefined ||
      value.images === null ||
      (Array.isArray(value.images) && value.images.every(isSpotifyImagePayload))
    )
  ) {
    return `album.images is ${valueKind(value.images)}`;
  }
  return "album has an unknown invalid shape";
}

function describeTrackPayloadIssue(value: unknown): string {
  if (!isRecord(value)) {
    return `track is ${valueKind(value)}`;
  }
  if (!isSpotifyTrackIdValue(value.id)) {
    return `track.id is ${valueKind(value.id)}`;
  }
  if (!isString(value.name)) {
    return `track.name is ${valueKind(value.name)}`;
  }
  if (!isSpotifyUriValue(value.uri)) {
    return `track.uri is ${valueKind(value.uri)}`;
  }
  if (!isUnknownArray(value.artists)) {
    return `track.artists is ${valueKind(value.artists)}`;
  }
  if (value.artists.length === 0) {
    return "track.artists is empty";
  }
  const invalidArtist = value.artists.find((artist) => !isSpotifyArtistPayload(artist));
  if (invalidArtist !== undefined) {
    return describeArtistPayloadIssue(invalidArtist);
  }
  if (!isSpotifyAlbumPayload(value.album)) {
    return describeAlbumPayloadIssue(value.album);
  }
  if (!isFiniteNumber(value.duration_ms) || value.duration_ms < 0) {
    return `track.duration_ms is ${valueKind(value.duration_ms)}`;
  }
  if (
    !(
      value.popularity === undefined ||
      value.popularity === null ||
      (isFiniteNumber(value.popularity) && value.popularity >= 0 && value.popularity <= 100)
    )
  ) {
    return `track.popularity is ${valueKind(value.popularity)}`;
  }
  if (!isBoolean(value.explicit)) {
    return `track.explicit is ${valueKind(value.explicit)}`;
  }
  if (!isBoolean(value.is_local)) {
    return `track.is_local is ${valueKind(value.is_local)}`;
  }
  if (!(value.type === undefined || value.type === "track")) {
    return `track.type is ${valueKind(value.type)}`;
  }
  return "track has an unknown invalid shape";
}

function normalizeSpotifyAlbumRef(raw: unknown): Result<SpotifyAlbumRef, AppError> {
  if (!isSpotifyAlbumPayload(raw)) {
    return resultErr(schemaError("Invalid Spotify album object", raw));
  }

  const images: SpotifyImage[] = [];
  if (raw.images !== undefined && raw.images !== null) {
    for (const image of raw.images) {
      const imageResult = normalizeSpotifyImage(image);
      if (!imageResult.ok) {
        return resultErr(imageResult.error);
      }
      images.push(imageResult.value);
    }
  }

  return resultOk({
    id: raw.id as SpotifyAlbumId,
    name: raw.name,
    uri: raw.uri as SpotifyUri,
    releaseDate: raw.release_date,
    releaseDatePrecision: raw.release_date_precision,
    images,
  });
}

function isSpotifyAudioFeaturesShape(value: unknown): value is RawSpotifyAudioFeaturesPayload {
  if (!isRecord(value)) {
    return false;
  }

  const numericRangeFields = [
    "acousticness",
    "danceability",
    "energy",
    "instrumentalness",
    "liveness",
    "speechiness",
    "tempo",
    "valence",
  ] as const;

  for (const field of numericRangeFields) {
    const fieldValue = value[field];
    if (!(fieldValue === null || isFiniteNumber(fieldValue))) {
      return false;
    }
  }

  if (!(value.loudness === null || isFiniteNumber(value.loudness))) {
    return false;
  }

  if (!(value.key === null || (isIntegerNumber(value.key) && value.key >= -1 && value.key <= 11))) {
    return false;
  }

  if (!(value.mode === null || value.mode === 0 || value.mode === 1)) {
    return false;
  }

  if (
    !(
      value.time_signature === null ||
      (isIntegerNumber(value.time_signature) && value.time_signature >= 3 && value.time_signature <= 7)
    )
  ) {
    return false;
  }

  return true;
}

function normalizeSpotifyAudioFeatures(raw: unknown): Result<AudioFeatures, AppError> {
  if (!isSpotifyAudioFeaturesShape(raw)) {
    return resultErr(schemaError("Invalid Spotify audio features object", raw));
  }

  return resultOk({
    acousticness: raw.acousticness,
    danceability: raw.danceability,
    energy: raw.energy,
    instrumentalness: raw.instrumentalness,
    liveness: raw.liveness,
    loudness: raw.loudness,
    speechiness: raw.speechiness,
    tempo: raw.tempo,
    key: raw.key,
    mode: raw.mode,
    timeSignature: raw.time_signature,
    valence: raw.valence,
  });
}

/** Type guard for Spotify's `/audio-features` object shape. */
export function isSpotifyAudioFeaturesPayload(value: unknown): value is RawSpotifyAudioFeaturesPayload {
  return isSpotifyAudioFeaturesShape(value);
}

/** Type guard for Spotify's raw track object shape (not the saved-track wrapper). */
export function isSpotifyTrackPayload(value: unknown): value is RawSpotifyTrackPayload {
  if (!isRecord(value)) {
    return false;
  }

  if (
    !isSpotifyTrackIdValue(value.id) ||
    !isString(value.name) ||
    !isSpotifyUriValue(value.uri) ||
    !Array.isArray(value.artists) ||
    value.artists.length === 0 ||
    !value.artists.every(isSpotifyArtistPayload) ||
    !isSpotifyAlbumPayload(value.album) ||
    !isFiniteNumber(value.duration_ms) ||
    value.duration_ms < 0 ||
    !(
      value.popularity === undefined ||
      value.popularity === null ||
      (isFiniteNumber(value.popularity) && value.popularity >= 0 && value.popularity <= 100)
    ) ||
    !isBoolean(value.explicit) ||
    !isBoolean(value.is_local)
  ) {
    return false;
  }

  return value.type === undefined || value.type === "track";
}

export function isSpotifySavedTrackItemPayload(value: unknown): value is RawSavedTrackItemPayload {
  return isRecord(value) && isString(value.added_at) && (isSpotifyTrackPayload(value.track) || isSpotifyTrackPayload(value.item));
}

/** Type guard for Spotify's `/me/tracks` page payload. */
export function isSpotifyPaginatedPayload(value: unknown): value is RawSpotifyPaginatedPayload {
  if (!isRecord(value)) {
    return false;
  }

  return (
    Array.isArray(value.items) &&
    isIntegerNumber(value.limit) &&
    isIntegerNumber(value.offset) &&
    isIntegerNumber(value.total) &&
    (value.next === null || isString(value.next))
  );
}

function extractTrackPayload(
  raw: unknown,
): Result<{ readonly track: RawSpotifyTrackPayload; readonly addedAt: IsoDateTimeString }, AppError> {
  if (!isRecord(raw)) {
    return resultErr(schemaError("Expected Spotify saved-track or track object", raw));
  }

  // Spotify returns { added_at, track: null } for tracks that have been
  // removed from its catalog. Surface a clear error so the caller can skip.
  if (isString(raw.added_at) && "track" in raw && (raw.track === null || raw.track === undefined)) {
    return resultErr(
      schemaError("Saved-track wrapper contains a null/removed track (removed from Spotify catalog)", raw),
    );
  }

  if (isSpotifySavedTrackItemPayload(raw)) {
    return resultOk({
      track: raw.track,
      addedAt: raw.added_at as IsoDateTimeString,
    });
  }

  if (isString(raw.added_at) && "track" in raw) {
    return resultErr(schemaError(`Invalid Spotify track payload: ${describeTrackPayloadIssue(raw.track)}`, raw));
  }

  const addedAtValue = raw.added_at ?? raw.addedAt;
  if (!isString(addedAtValue) || !isSpotifyTrackPayload(raw)) {
    return resultErr(schemaError(`Invalid Spotify track payload: ${describeTrackPayloadIssue(raw)}`, raw));
  }

  return resultOk({
    track: raw,
    addedAt: addedAtValue as IsoDateTimeString,
  });
}

function normalizeTrackGenres(track: RawSpotifyTrackPayload): readonly string[] {
  const genres = new Set<string>();

  if (track.genres !== undefined && track.genres !== null) {
    for (const genre of track.genres) {
      genres.add(genre);
    }
  }

  for (const artist of track.artists) {
    if (artist.genres !== undefined && artist.genres !== null) {
      for (const genre of artist.genres) {
        genres.add(genre);
      }
    }
  }

  return [...genres];
}

/**
 * Normalizes a Spotify saved-track item into the strict internal `SpotifyTrack`
 * model. Accepts either the saved-track wrapper (`{ added_at, track }`) or a
 * track-shaped payload with `added_at` / `addedAt` at the top level.
 */
export function normalizeSpotifyTrack(raw: unknown): Result<SpotifyTrack, AppError> {
  const extracted = extractTrackPayload(raw);
  if (!extracted.ok) {
    return extracted;
  }

  const albumResult = normalizeSpotifyAlbumRef(extracted.value.track.album);
  if (!albumResult.ok) {
    return resultErr(albumResult.error);
  }

  const artists: SpotifyArtistRef[] = [];
  for (const artist of extracted.value.track.artists) {
    const artistResult = normalizeSpotifyArtistRef(artist);
    if (!artistResult.ok) {
      return resultErr(artistResult.error);
    }
    artists.push(artistResult.value);
  }

  let audioFeatures: AudioFeatures | null = null;
  const rawAudioFeatures = extracted.value.track.audio_features ?? extracted.value.track.audioFeatures ?? null;
  if (rawAudioFeatures !== null) {
    const audioResult = normalizeSpotifyAudioFeatures(rawAudioFeatures);
    if (!audioResult.ok) {
      return resultErr(audioResult.error);
    }
    audioFeatures = audioResult.value;
  }

  return resultOk({
    id: extracted.value.track.id as SpotifyTrackId,
    uri: extracted.value.track.uri as SpotifyUri,
    name: extracted.value.track.name,
    artists,
    album: albumResult.value,
    durationMs: extracted.value.track.duration_ms,
    popularity: extracted.value.track.popularity ?? 0,
    explicit: extracted.value.track.explicit,
    isLocal: extracted.value.track.is_local,
    addedAt: extracted.value.addedAt,
    genres: normalizeTrackGenres(extracted.value.track),
    audioFeatures,
  });
}

interface RawSpotifyPlaylistPayload {
  readonly id: string;
  readonly name: string;
  readonly uri: string;
}

function isSpotifyPlaylistPayload(value: unknown): value is RawSpotifyPlaylistPayload {
  if (!isRecord(value)) {
    return false;
  }

  return (
    isSpotifyPlaylistIdValue(value.id) &&
    isString(value.name) &&
    isSpotifyUriValue(value.uri)
  );
}

/** Normalizes a Spotify playlist object returned from creation or lookup. */
export function normalizeSpotifyPlaylist(raw: unknown): Result<SpotifyPlaylistRef, AppError> {
  if (!isSpotifyPlaylistPayload(raw)) {
    return resultErr(schemaError("Invalid Spotify playlist object", raw));
  }

  return resultOk({
    id: raw.id as SpotifyPlaylistId,
    name: raw.name,
    uri: raw.uri as SpotifyUri,
  });
}

/** Normalizes a Spotify playlist object into metadata for library ingestion. */
export function normalizeSpotifyPlaylistMetadata(raw: unknown): Result<SpotifyPlaylistMetadata, AppError> {
  if (!isRecord(raw) || !isString(raw.id) || raw.id.length === 0) {
    return resultErr(schemaError("Invalid Spotify playlist metadata object", raw));
  }

  const name = isString(raw.name) ? raw.name : "";
  let trackCount = 0;
  if (isRecord(raw.tracks) && isIntegerNumber(raw.tracks.total) && raw.tracks.total >= 0) {
    trackCount = raw.tracks.total;
  } else if (isRecord(raw.items) && isIntegerNumber(raw.items.total) && raw.items.total >= 0) {
    trackCount = raw.items.total;
  } else if (isRecord(raw.item) && isIntegerNumber(raw.item.total) && raw.item.total >= 0) {
    trackCount = raw.item.total;
  } else if (isIntegerNumber(raw.tracks) && raw.tracks >= 0) {
    trackCount = raw.tracks;
  } else if (isIntegerNumber(raw.items) && raw.items >= 0) {
    trackCount = raw.items;
  } else if (isIntegerNumber(raw.total_items) && raw.total_items >= 0) {
    trackCount = raw.total_items;
  } else if (isIntegerNumber(raw.total_tracks) && raw.total_tracks >= 0) {
    trackCount = raw.total_tracks;
  } else if (isIntegerNumber(raw.items_count) && raw.items_count >= 0) {
    trackCount = raw.items_count;
  } else if (isIntegerNumber(raw.tracks_count) && raw.tracks_count >= 0) {
    trackCount = raw.tracks_count;
  }

  const images: SpotifyImage[] = [];
  if (Array.isArray(raw.images)) {
    for (const image of raw.images) {
      const imageResult = normalizeSpotifyImage(image);
      if (imageResult.ok) {
        images.push(imageResult.value);
      }
    }
  }

  return resultOk({
    id: raw.id,
    name,
    trackCount,
    images,
  });
}

/** Normalizes a paginated list of playlist metadata objects from /me/playlists. */
export function normalizePlaylistMetadataPage(
  rawPage: unknown,
): Result<Paginated<SpotifyPlaylistMetadata>, AppError> {
  return normalizePaginated(rawPage, (rawItem, _index) =>
    normalizeSpotifyPlaylistMetadata(rawItem),
  );
}

interface RawSpotifyUserProfilePayload {
  readonly id: string;
  readonly display_name?: string | null;
  readonly displayName?: string | null;
  readonly email?: string | null;
  readonly country?: string | null;
  readonly product?: string | null;
  readonly images?: readonly RawSpotifyImagePayload[];
}

function isSpotifyUserProfilePayload(value: unknown): value is RawSpotifyUserProfilePayload {
  if (!isRecord(value)) {
    return false;
  }

  return (
    isSpotifyUserIdValue(value.id) &&
    value.id.length > 0 &&
    (value.display_name === undefined || value.display_name === null || isString(value.display_name)) &&
    (value.displayName === undefined || value.displayName === null || isString(value.displayName)) &&
    (value.email === undefined || value.email === null || isString(value.email)) &&
    (value.country === undefined || value.country === null || isString(value.country)) &&
    (value.product === undefined || value.product === null || isString(value.product)) &&
    (value.images === undefined ||
      (Array.isArray(value.images) && value.images.every(isSpotifyImagePayload)))
  );
}

/** Normalizes a Spotify `/me` or `/users/{id}` profile object. */
export function normalizeSpotifyUserProfile(raw: unknown): Result<SpotifyUserProfile, AppError> {
  if (!isSpotifyUserProfilePayload(raw)) {
    return resultErr(schemaError("Invalid Spotify user profile object", raw));
  }

  const images: SpotifyImage[] = [];
  if (raw.images !== undefined) {
    for (const image of raw.images) {
      const imageResult = normalizeSpotifyImage(image);
      if (!imageResult.ok) {
        return resultErr(imageResult.error);
      }
      images.push(imageResult.value);
    }
  }

  let product: "premium" | "free" | "open" | null = null;
  if (raw.product === "premium" || raw.product === "free" || raw.product === "open") {
    product = raw.product;
  }

  return resultOk({
    id: raw.id as SpotifyUserId,
    displayName: raw.display_name ?? raw.displayName ?? null,
    email: raw.email ?? null,
    country: raw.country ?? null,
    product,
    images,
  });
}

/** Normalizes a Spotify `/audio-features` object. */
export function normalizeAudioFeatures(raw: unknown): Result<AudioFeatures, AppError> {
  if (raw === null || raw === undefined) {
    return resultErr(schemaError("Spotify audio features payload was empty", raw));
  }

  return normalizeSpotifyAudioFeatures(raw);
}

/** Nullable convenience wrapper for batched audio-feature responses. */
export function normalizeNullableAudioFeatures(
  raw: unknown,
): Result<AudioFeatures | null, AppError> {
  if (raw === null || raw === undefined) {
    return resultOk(null);
  }

  return normalizeAudioFeatures(raw);
}

/** Normalizes a Spotify pagination envelope into the shared `Paginated<T>` model. */
export function normalizePaginated<T>(
  raw: unknown,
  normalizeItem: ItemNormalizer<T>,
): Result<Paginated<T>, AppError> {
  if (!isSpotifyPaginatedPayload(raw)) {
    return resultErr(paginationError("Invalid Spotify pagination envelope", raw));
  }

  const items: T[] = [];
  for (let index = 0; index < raw.items.length; index += 1) {
    const rawItem: unknown = raw.items[index];

    // Spotify returns null items for tracks removed from its catalog.
    // Skip them gracefully instead of aborting the entire scrape.
    if (rawItem === null || rawItem === undefined) {
      continue;
    }

    const itemResult = normalizeItem(rawItem, index);
    if (!itemResult.ok) {
      // Log but skip unrecognizable items so one bad track doesn't
      // kill a 1,000+ track library ingestion.
      if (typeof console !== "undefined") {
        console.warn(
          `[normalize] Skipping invalid Spotify page item at index ${index}:`,
          itemResult.error.message,
        );
      }
      continue;
    }
    items.push(itemResult.value);
  }

  return resultOk({
    items,
    limit: raw.limit,
    offset: raw.offset,
    total: raw.total,
    next: raw.next,
  });
}

/** Alias used by the physical test harness (`src/bin/test-normalize.ts`). */
export const normalizeTrack = normalizeSpotifyTrack;

/* -------------------------------------------------------------------------- */
/*  OAuth token normalization                                                  */
/* -------------------------------------------------------------------------- */

/** Raw shape of Spotify's `/api/token` success payload (untrusted). */
interface RawSpotifyTokenResponse {
  readonly access_token: string;
  readonly token_type: string;
  readonly scope: string;
  readonly expires_in: number;
  readonly refresh_token: string;
}

/**
 * The closed set of OAuth scopes this application knows how to model. Any scope
 * Spotify grants outside this set is dropped rather than silently widened into
 * the `SpotifyScope` union.
 */
const KNOWN_SPOTIFY_SCOPES: ReadonlySet<string> = new Set<SpotifyScope>([
  "user-library-read",
  "user-read-private",
  "user-read-email",
  "playlist-read-private",
  "playlist-read-collaborative",
  "playlist-modify-private",
  "playlist-modify-public",
]);

function isKnownSpotifyScope(value: string): value is SpotifyScope {
  return KNOWN_SPOTIFY_SCOPES.has(value);
}

function isSpotifyTokenResponse(value: unknown): value is RawSpotifyTokenResponse {
  if (!isRecord(value)) {
    return false;
  }

  return (
    isString(value.access_token) &&
    value.access_token.length > 0 &&
    isString(value.token_type) &&
    isString(value.scope) &&
    isIntegerNumber(value.expires_in) &&
    isString(value.refresh_token) &&
    value.refresh_token.length > 0
  );
}

/**
 * Narrows an untrusted Spotify token-endpoint JSON payload into the strict
 * `SpotifyAuthTokens` domain model. The absolute `expiresAt` timestamp is
 * derived from the relative `expires_in` seconds against the current clock.
 */
export function normalizeSpotifyAuthTokens(raw: unknown): Result<SpotifyAuthTokens, AppError> {
  if (!isSpotifyTokenResponse(raw)) {
    return resultErr(schemaError("Invalid Spotify token response payload", raw, "auth/unauthorized"));
  }

  if (raw.token_type.toLowerCase() !== "bearer") {
    return resultErr(
      schemaError(`Unexpected Spotify token_type: ${raw.token_type}`, raw, "auth/unauthorized"),
    );
  }

  if (raw.expires_in <= 0) {
    return resultErr(schemaError("Spotify token expires_in must be positive", raw, "auth/unauthorized"));
  }

  const scopes: SpotifyScope[] = [];
  for (const scope of raw.scope.split(/\s+/)) {
    if (scope.length > 0 && isKnownSpotifyScope(scope)) {
      scopes.push(scope);
    }
  }

  return resultOk({
    accessToken: raw.access_token,
    refreshToken: raw.refresh_token,
    tokenType: "Bearer",
    expiresAt: Date.now() + raw.expires_in * 1000,
    scopes,
  });
}
