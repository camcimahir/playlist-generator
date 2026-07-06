/**
 * Standalone Verification Script for Algorithmic Pre-Clustering Layer (Step 12).
 *
 * Verifies that `src/lib/ai/precluster.ts` correctly:
 * 1. Test Case A: Returns entire input array as candidates when no physical filters apply.
 * 2. Test Case B: Evaluates release era filters (minYear, maxYear) and routes non-matching/unknown to bypassedIds.
 * 3. Test Case C: Evaluates Spotify AudioFeatures (minEnergy, maxValence) and routes non-matching/missing to bypassedIds.
 * 4. Test Case D: Evaluates combined physical filters deterministically.
 *
 * Run via: npx tsx src/lib/ai/__tests__/precluster.test.ts
 */
import { applyPreClusteringFilter } from "../precluster";
import type {
  IsoDateTimeString,
  SpotifyAlbumId,
  SpotifyArtistId,
  SpotifyTrack,
  SpotifyTrackId,
  SpotifyUri,
} from "../../../types";

console.log("🚀 Initiating Verification of Algorithmic Pre-Clustering Layer (Step 12)...\n");

let failed = false;

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`❌ [FAILED] ${message}`);
    failed = true;
  } else {
    console.log(`   ✅ [PASSED] ${message}`);
  }
}

// 1. Setup Mock Data: 6 diverse tracks
const createMockTrack = (
  idStr: string,
  releaseDate: string,
  audioFeatures: { energy: number | null; valence: number | null } | null
): SpotifyTrack => ({
  id: idStr as SpotifyTrackId,
  uri: `spotify:track:${idStr}` as SpotifyUri,
  name: `Track ${idStr}`,
  artists: [
    {
      id: `artist_${idStr}` as SpotifyArtistId,
      name: `Artist ${idStr}`,
      uri: `spotify:artist:artist_${idStr}` as SpotifyUri,
    },
  ],
  album: {
    id: `album_${idStr}` as SpotifyAlbumId,
    name: `Album ${idStr}`,
    uri: `spotify:album:album_${idStr}` as SpotifyUri,
    releaseDate,
    releaseDatePrecision: "day",
    images: [],
  },
  durationMs: 200000,
  popularity: 50,
  explicit: false,
  isLocal: false,
  addedAt: "2026-07-06T00:00:00.000Z" as IsoDateTimeString,
  genres: ["pop", "rock"],
  audioFeatures: audioFeatures
    ? {
        acousticness: 0.1,
        danceability: 0.5,
        energy: audioFeatures.energy,
        instrumentalness: 0.0,
        liveness: 0.1,
        loudness: -5.0,
        speechiness: 0.05,
        tempo: 120.0,
        key: 0,
        mode: 1,
        timeSignature: 4,
        valence: audioFeatures.valence,
      }
    : null,
});

const track80sUpbeat = createMockTrack("id_80s_upbeat", "1985-06-01", { energy: 0.85, valence: 0.90 });
const track90sMoody = createMockTrack("id_90s_moody", "1994-10-15", { energy: 0.45, valence: 0.25 });
const track00sHighEnergy = createMockTrack("id_00s_energy", "2005-03-20", { energy: 0.95, valence: 0.60 });
const track20sChill = createMockTrack("id_20s_chill", "2023-11-11", { energy: 0.30, valence: 0.40 });
const trackNoFeatures = createMockTrack("id_no_features", "1999-01-01", null);
const trackUnknownYear = createMockTrack("id_unknown_year", "", { energy: 0.80, valence: 0.50 });

const allTracks: readonly SpotifyTrack[] = [
  track80sUpbeat,
  track90sMoody,
  track00sHighEnergy,
  track20sChill,
  trackNoFeatures,
  trackUnknownYear,
];

// --- TEST CASE A: No Physical Filters ---
console.log("🧪 Test Case A: No Physical Filters (undefined or empty customFilters)...");
const resNoFilter1 = applyPreClusteringFilter(allTracks, "mood");
assert(resNoFilter1.candidates.length === 6 && resNoFilter1.bypassedIds.length === 0, "Returned entire input array as candidates when customFilters is undefined");

const resNoFilter2 = applyPreClusteringFilter(allTracks, "mood", {});
assert(resNoFilter2.candidates.length === 6 && resNoFilter2.bypassedIds.length === 0, "Returned entire input array when customFilters is empty object");

// --- TEST CASE B: Release Era Filtering ---
console.log("\n🧪 Test Case B: Release Era Filtering (minYear: 1990, maxYear: 2009)...");
const resEra = applyPreClusteringFilter(allTracks, "era", { minYear: 1990, maxYear: 2009 });
assert(
  resEra.candidates.length === 3 &&
    resEra.candidates.some((t) => t.id === "id_90s_moody") &&
    resEra.candidates.some((t) => t.id === "id_00s_energy") &&
    resEra.candidates.some((t) => t.id === "id_no_features"),
  "Correctly matched tracks from 1990 to 2009 (including track without audio features)"
);
assert(
  resEra.bypassedIds.length === 3 &&
    resEra.bypassedIds.includes("id_80s_upbeat" as SpotifyTrackId) &&
    resEra.bypassedIds.includes("id_20s_chill" as SpotifyTrackId) &&
    resEra.bypassedIds.includes("id_unknown_year" as SpotifyTrackId),
  "Correctly bypassed 1980s, 2020s, and unknown year tracks"
);

// --- TEST CASE C: AudioFeatures Filtering ---
console.log("\n🧪 Test Case C: AudioFeatures Filtering (minEnergy: 0.70, maxValence: 0.80)...");
const resAudio = applyPreClusteringFilter(allTracks, "sonic-profile", { minEnergy: 0.70, maxValence: 0.80 });
assert(
  resAudio.candidates.length === 2 &&
    resAudio.candidates.some((t) => t.id === "id_00s_energy") &&
    resAudio.candidates.some((t) => t.id === "id_unknown_year"),
  "Correctly matched high energy (>=0.70) and non-extreme valence (<=0.80) tracks"
);
assert(
  resAudio.bypassedIds.length === 4 &&
    resAudio.bypassedIds.includes("id_80s_upbeat" as SpotifyTrackId) && // valence 0.90 > 0.80
    resAudio.bypassedIds.includes("id_90s_moody" as SpotifyTrackId) && // energy 0.45 < 0.70
    resAudio.bypassedIds.includes("id_20s_chill" as SpotifyTrackId) && // energy 0.30 < 0.70
    resAudio.bypassedIds.includes("id_no_features" as SpotifyTrackId), // missing audio features
  "Correctly bypassed tracks failing energy/valence criteria or missing audio features"
);

// --- TEST CASE D: Combined Physical Filtering ---
console.log("\n🧪 Test Case D: Combined Physical Filtering (minYear: 1980, maxYear: 2010, minEnergy: 0.80)...");
const resCombined = applyPreClusteringFilter(allTracks, "hybrid", { minYear: 1980, maxYear: 2010, minEnergy: 0.80 });
assert(
  resCombined.candidates.length === 2 &&
    resCombined.candidates.some((t) => t.id === "id_80s_upbeat") &&
    resCombined.candidates.some((t) => t.id === "id_00s_energy"),
  "Correctly matched tracks meeting both era and energy boundaries"
);
assert(
  resCombined.bypassedIds.length === 4,
  "Correctly routed all 4 non-matching/missing tracks to bypassedIds"
);

if (failed) {
  console.error("\n❌ Some tests failed!");
  process.exit(1);
} else {
  console.log("\n✨ All Algorithmic Pre-Clustering Layer tests passed successfully!");
}
