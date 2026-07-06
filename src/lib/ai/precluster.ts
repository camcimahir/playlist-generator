/**
 * Algorithmic Pre-Clustering Layer (Step 12).
 *
 * This module implements a deterministic pre-filter that evaluates physical and numeric
 * track criteria (such as Spotify AudioFeatures like valence/energy or release era years)
 * before tracks are compressed and sent to the LLM.
 *
 * Separates matching tracks (`candidates`) from non-matching tracks (`bypassedIds`).
 * Bypassed IDs are routed directly to `unassignedTrackIds` during categorization assembly
 * so zero songs vanish from the user's library.
 */
import type {
  ClusteringStrategy,
  SpotifyTrack,
  SpotifyTrackId,
} from "@/types";
import { getReleaseYear } from "./compression";

export interface PreClusteringFilters {
  readonly minEnergy?: number;
  readonly maxValence?: number;
  readonly minYear?: number;
  readonly maxYear?: number;
}

export interface PreClusteringResult {
  readonly candidates: SpotifyTrack[];
  readonly bypassedIds: SpotifyTrackId[];
}

/**
 * Applies physical/numeric pre-clustering filters to a library of Spotify tracks.
 *
 * @param tracks - Full array of canonical SpotifyTrack objects.
 * @param _strategy - The selected clustering strategy (for standard pipeline signature alignment).
 * @param customFilters - Optional numeric boundaries (minEnergy, maxValence, minYear, maxYear).
 * @returns Object separating matching `candidates` from `bypassedIds`.
 */
export function applyPreClusteringFilter(
  tracks: readonly SpotifyTrack[],
  _strategy: ClusteringStrategy,
  customFilters?: PreClusteringFilters
): PreClusteringResult {
  if (!customFilters) {
    return {
      candidates: Array.from(tracks),
      bypassedIds: [],
    };
  }

  const { minEnergy, maxValence, minYear, maxYear } = customFilters;

  const hasEnergyFilter = typeof minEnergy === "number" && !Number.isNaN(minEnergy);
  const hasValenceFilter = typeof maxValence === "number" && !Number.isNaN(maxValence);
  const hasMinYearFilter = typeof minYear === "number" && !Number.isNaN(minYear);
  const hasMaxYearFilter = typeof maxYear === "number" && !Number.isNaN(maxYear);

  if (!hasEnergyFilter && !hasValenceFilter && !hasMinYearFilter && !hasMaxYearFilter) {
    return {
      candidates: Array.from(tracks),
      bypassedIds: [],
    };
  }

  const candidates: SpotifyTrack[] = [];
  const bypassedIds: SpotifyTrackId[] = [];

  for (const track of tracks) {
    if (!track) {
      continue;
    }

    let matches = true;

    // Evaluate energy filter
    if (hasEnergyFilter && minEnergy !== undefined) {
      const energy = track.audioFeatures?.energy ?? null;
      if (energy === null || energy < minEnergy) {
        matches = false;
      }
    }

    // Evaluate valence filter
    if (matches && hasValenceFilter && maxValence !== undefined) {
      const valence = track.audioFeatures?.valence ?? null;
      if (valence === null || valence > maxValence) {
        matches = false;
      }
    }

    // Evaluate year filters
    if (matches && (hasMinYearFilter || hasMaxYearFilter)) {
      const year = getReleaseYear(track.album.releaseDate);
      if (year === 0) {
        matches = false;
      } else {
        if (hasMinYearFilter && minYear !== undefined && year < minYear) {
          matches = false;
        }
        if (hasMaxYearFilter && maxYear !== undefined && year > maxYear) {
          matches = false;
        }
      }
    }

    if (matches) {
      candidates.push(track);
    } else {
      bypassedIds.push(track.id);
    }
  }

  return { candidates, bypassedIds };
}
