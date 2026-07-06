import type {
  ClusteringStrategy,
  CompressedTrack,
  SpotifyTrack,
  SpotifyTrackId,
} from "@/types";

/**
 * Result of compressing a library of Spotify tracks into a token-efficient format.
 */
export interface CompressionResult {
  readonly compressed: CompressedTrack[];
  readonly lookup: Map<number, SpotifyTrackId>;
}

/**
 * Extracts a numeric release year from a Spotify release date string.
 * Spotify dates can be formatted as "YYYY", "YYYY-MM", or "YYYY-MM-DD".
 */
export function getReleaseYear(releaseDate: string): number {
  if (!releaseDate || releaseDate.length < 4) {
    return 0;
  }
  if (/^\d{4}/.test(releaseDate)) {
    const year = parseInt(releaseDate.substring(0, 4), 10);
    return !Number.isNaN(year) ? year : 0;
  }
  return 0;
}

/**
 * Formats genre hints as a bounded string array to conserve LLM tokens while
 * preserving structured genre signal. When strategy is "minimal" or tracks have
 * no genres, returns an empty array so it can be omitted from the payload.
 */
function formatGenres(
  genres: readonly string[],
  strategy: ClusteringStrategy
): readonly string[] {
  if (genres.length === 0 || strategy === "minimal") {
    return [];
  }
  // Sub-genre clustering benefits from more genre signal
  const maxGenres = strategy === "sub-genre" ? 5 : 3;
  return genres.slice(0, maxGenres);
}

/**
 * Rounds audio feature values to 2 decimal places to save tokens in JSON representation
 * while maintaining sufficient precision for sonic clustering.
 */
function roundToTwoDecimals(val: number | null): number {
  if (val === null || Number.isNaN(val)) {
    return 0;
  }
  return Math.round(val * 100) / 100;
}

/**
 * Projects full SpotifyTrack objects into token-efficient CompressedTrack models
 * and assigns a sequential integer `ref` index.
 *
 * - Maps title (`t`), artist (`a`), release year (`y`), and genres (`g`).
 * - Includes sonic profile (`s` = [energy, valence, danceability]) only when required
 *   by the specified clustering strategy.
 * - Uses conditional property spreading so optional keys (`g` and `s`) are omitted
 *   entirely (not set to null/undefined) when unused or minimal strategy is selected,
 *   preventing JSON serialization token bloat.
 * - Builds a lookup table mapping each `ref` back to the canonical SpotifyTrackId.
 */
export function compressTracks(
  tracks: readonly SpotifyTrack[],
  strategy: ClusteringStrategy
): { compressed: CompressedTrack[]; lookup: Map<number, SpotifyTrackId> } {
  const compressed: CompressedTrack[] = [];
  const lookup = new Map<number, SpotifyTrackId>();

  const requiresSonicProfile =
    strategy === "sonic-profile" || strategy === "hybrid";

  for (let i = 0; i < tracks.length; i++) {
    const track = tracks[i];
    if (!track) {
      continue;
    }

    const ref = i + 1;
    lookup.set(ref, track.id);

    const primaryArtist = track.artists[0]?.name ?? "Unknown Artist";
    const year = getReleaseYear(track.album.releaseDate);
    const genreList = formatGenres(track.genres, strategy);

    let s: readonly [number, number, number] | undefined = undefined;
    if (requiresSonicProfile && track.audioFeatures) {
      s = [
        roundToTwoDecimals(track.audioFeatures.energy),
        roundToTwoDecimals(track.audioFeatures.valence),
        roundToTwoDecimals(track.audioFeatures.danceability),
      ] as const;
    }

    compressed.push({
      ref,
      t: track.name,
      a: primaryArtist,
      y: year,
      ...(genreList.length > 0 ? { g: genreList } : {}),
      ...(s ? { s } : {}),
    });
  }

  return { compressed, lookup };
}

/**
 * Estimates the token count for a compressed track or an array of tracks
 * using a conservative character-to-token ratio (~3 chars per token for JSON).
 */
export function estimateTokens(
  data: CompressedTrack | readonly CompressedTrack[]
): number {
  const jsonStr = JSON.stringify(data);
  return Math.ceil(jsonStr.length / 3);
}

/**
 * Safely divides a massive list of compressed tracks into optimal context-window
 * batches before transmission to the LLM.
 *
 * Each batch is sized to ensure its estimated token footprint (when serialized to JSON)
 * does not exceed `maxTokensEstimate`, reserving headroom for prompt instructions and
 * response formatting.
 */
export function chunkCompressedTracks(
  compressed: readonly CompressedTrack[],
  maxTokensEstimate: number
): CompressedTrack[][] {
  if (compressed.length === 0) {
    return [];
  }

  // Ensure a positive safety threshold even if callers pass 0 or negative values
  const safeThreshold = Math.max(100, maxTokensEstimate);

  const chunks: CompressedTrack[][] = [];
  let currentChunk: CompressedTrack[] = [];
  let currentTokens = 0;

  for (let i = 0; i < compressed.length; i++) {
    const track = compressed[i];
    if (!track) {
      continue;
    }

    const trackTokens = estimateTokens(track);

    // If adding this track would exceed the threshold and currentChunk is not empty,
    // finalize currentChunk and begin a new batch.
    if (currentChunk.length > 0 && currentTokens + trackTokens > safeThreshold) {
      chunks.push(currentChunk);
      currentChunk = [track];
      currentTokens = trackTokens;
    } else {
      currentChunk.push(track);
      currentTokens += trackTokens;
    }
  }

  if (currentChunk.length > 0) {
    chunks.push(currentChunk);
  }

  return chunks;
}
