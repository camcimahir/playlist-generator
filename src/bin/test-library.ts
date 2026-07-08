/**
 * Physical library scraper and audio-feature hydrator sanity checks.
 *
 * Run with:  npx tsx src/bin/test-library.ts
 */
import { fetchUserLibrary, hydrateAudioFeatures, fetchUserPlaylists, fetchLibrarySources } from "../lib/spotify/library";
import { SPOTIFY_API_BASE_URL } from "../lib/spotify/config";
import type { SpotifyTrack } from "../types";

console.log("🚀 Initiating Library Scraper & Hydrator Sanity Checks...\n");

const mockTrack1 = {
  id: "track_1",
  uri: "spotify:track:track_1",
  name: "Cybernetic Pulse",
  duration_ms: 210_000,
  popularity: 80,
  explicit: false,
  is_local: false,
  artists: [{ id: "artist_1", name: "Synthwave AI", uri: "spotify:artist:artist_1" }],
  album: {
    id: "album_1",
    name: "Digital Horizons",
    uri: "spotify:album:album_1",
    release_date: "2026-01-01",
    release_date_precision: "day",
    images: [],
  },
};

const mockTrack2 = {
  id: "track_2",
  uri: "spotify:track:track_2",
  name: "Neural Drift",
  duration_ms: 180_000,
  popularity: 65,
  explicit: false,
  is_local: false,
  artists: [{ id: "artist_1", name: "Synthwave AI", uri: "spotify:artist:artist_1" }],
  album: {
    id: "album_1",
    name: "Digital Horizons",
    uri: "spotify:album:album_1",
    release_date: "2026-01-01",
    release_date_precision: "day",
    images: [],
  },
};

// Mock fetch for testing
const originalFetch = globalThis.fetch;

let progressCalls: Array<[number, number | null]> = [];

async function runTests(): Promise<void> {
  // 1. Test fetchUserLibrary pagination and progress reporting
  console.log("🧪 Test Case A: Testing fetchUserLibrary pagination & progress callback...");
  progressCalls = [];

  globalThis.fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = input.toString();
    if (url === `${SPOTIFY_API_BASE_URL}/me/tracks?limit=50`) {
      return new Response(
        JSON.stringify({
          items: [{ added_at: "2026-07-04T00:00:00Z", track: mockTrack1 }],
          limit: 50,
          offset: 0,
          total: 2,
          next: `${SPOTIFY_API_BASE_URL}/me/tracks?limit=50&offset=50`,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url === `${SPOTIFY_API_BASE_URL}/me/tracks?limit=50&offset=50`) {
      return new Response(
        JSON.stringify({
          items: [{ added_at: "2026-07-04T01:00:00Z", track: mockTrack2 }],
          limit: 50,
          offset: 50,
          total: 2,
          next: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(null, { status: 404 });
  };

  const libResult = await fetchUserLibrary("mock_token", (loaded, total) => {
    progressCalls.push([loaded, total]);
  });

  if (!libResult.ok) {
    console.error("❌ Test Case A failed:", libResult.error.message);
    process.exit(1);
  }

  if (libResult.value.tracks.length !== 2) {
    console.error(`❌ Test Case A failed: expected 2 tracks, got ${libResult.value.tracks.length}`);
    process.exit(1);
  }

  if (progressCalls.length !== 3 || progressCalls[0]?.[0] !== 0 || progressCalls[1]?.[0] !== 1 || progressCalls[2]?.[0] !== 2) {
    console.error("❌ Test Case A failed: unexpected progress callback sequence:", progressCalls);
    process.exit(1);
  }

  console.log("✅ Success! Scraped 2 pages cleanly and invoked progress callback sequence:", progressCalls);
  console.log("");

  // 2. Test hydrateAudioFeatures
  console.log("🧪 Test Case B: Testing hydrateAudioFeatures batching & immutability...");
  const tracksToHydrate: readonly SpotifyTrack[] = libResult.value.tracks;

  globalThis.fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = input.toString();
    if (url.startsWith(`${SPOTIFY_API_BASE_URL}/audio-features`)) {
      return new Response(
        JSON.stringify({
          audio_features: [
            {
              acousticness: 0.1,
              danceability: 0.8,
              energy: 0.9,
              instrumentalness: 0.0,
              liveness: 0.2,
              loudness: -5.0,
              speechiness: 0.05,
              tempo: 128.0,
              key: 5,
              mode: 1,
              time_signature: 4,
              valence: 0.7,
            },
            null, // second track has no audio features (e.g. podcast/local)
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(null, { status: 404 });
  };

  const hydratedResult = await hydrateAudioFeatures(tracksToHydrate, "mock_token");

  if (!hydratedResult.ok) {
    console.error("❌ Test Case B failed:", hydratedResult.error.message);
    process.exit(1);
  }

  const [t1, t2] = hydratedResult.value;
  if (t1?.audioFeatures?.tempo !== 128.0 || t2?.audioFeatures !== null) {
    console.error("❌ Test Case B failed: audio features not merged properly:", t1?.audioFeatures, t2?.audioFeatures);
    process.exit(1);
  }

  // Check immutability
  if (tracksToHydrate[0]?.audioFeatures !== null) {
    console.error("❌ Test Case B failed: original track object was mutated!");
    process.exit(1);
  }

  console.log("✅ Success! Audio features hydrated cleanly without mutating original objects.");
  console.log(`   Track 1 Tempo: ${t1?.audioFeatures?.tempo} BPM`);
  console.log(`   Track 2 Features: ${t2?.audioFeatures === null ? "null (as expected)" : "present"}`);
  console.log("");

  // 3. Test fetchUserPlaylists and fetchLibrarySources deduplication
  console.log("🧪 Test Case C: Testing fetchUserPlaylists & fetchLibrarySources strict deduplication...");
  const mockTrack3 = {
    id: "track_3",
    uri: "spotify:track:track_3",
    name: "Quantum Beats",
    duration_ms: 200_000,
    popularity: 70,
    explicit: false,
    is_local: false,
    artists: [{ id: "artist_1", name: "Synthwave AI", uri: "spotify:artist:artist_1" }],
    album: mockTrack1.album,
  };

  globalThis.fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = input.toString();
    if (url === `${SPOTIFY_API_BASE_URL}/me/playlists?limit=50`) {
      return new Response(
        JSON.stringify({
          items: [
            {
              id: "custom_playlist_1",
              name: "My AI Favorites",
              tracks: { total: 2 },
              images: [{ url: "https://example.com/cover.png", width: 300, height: 300 }],
            },
          ],
          limit: 50,
          offset: 0,
          total: 1,
          next: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url === `${SPOTIFY_API_BASE_URL}/me/tracks?limit=50`) {
      return new Response(
        JSON.stringify({
          items: [{ added_at: "2026-07-04T00:00:00Z", track: mockTrack1 }, { added_at: "2026-07-04T01:00:00Z", track: mockTrack2 }],
          limit: 50,
          offset: 0,
          total: 2,
          next: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url === `${SPOTIFY_API_BASE_URL}/playlists/custom_playlist_1/items?limit=50`) {
      // Contains mockTrack1 (duplicate!) and mockTrack3 (new!)
      return new Response(
        JSON.stringify({
          items: [{ added_at: "2026-07-04T02:00:00Z", track: mockTrack1 }, { added_at: "2026-07-04T03:00:00Z", track: mockTrack3 }],
          limit: 50,
          offset: 0,
          total: 2,
          next: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(null, { status: 404 });
  };

  const playlistsRes = await fetchUserPlaylists("mock_token");
  if (!playlistsRes.ok) {
    console.error("❌ Test Case C failed (playlists):", playlistsRes.error.message);
    process.exit(1);
  }
  if (playlistsRes.value.length !== 1 || playlistsRes.value[0]?.id !== "custom_playlist_1") {
    console.error("❌ Test Case C failed: unexpected playlists list:", playlistsRes.value);
    process.exit(1);
  }

  const multiRes = await fetchLibrarySources("mock_token", ["liked-songs", "custom_playlist_1"]);
  if (!multiRes.ok) {
    console.error("❌ Test Case C failed (multi-source):", multiRes.error.message);
    process.exit(1);
  }
  if (multiRes.value.tracks.length !== 3) {
    console.error(`❌ Test Case C failed: expected 3 deduplicated tracks, got ${multiRes.value.tracks.length}`);
    process.exit(1);
  }
  const trackIds: string[] = multiRes.value.tracks.map((t) => t.id as string);
  if (!trackIds.includes("track_1") || !trackIds.includes("track_2") || !trackIds.includes("track_3")) {
    console.error("❌ Test Case C failed: missing expected tracks:", trackIds);
    process.exit(1);
  }

  console.log("✅ Success! Multi-source scraping retrieved 4 total track entries and cleanly deduplicated to 3 unique tracks.");
  console.log("");
}

runTests()
  .then(() => {
    console.log("✅ All library scraper and hydrator sanity checks passed.");
  })
  .catch((err) => {
    console.error("❌ Uncaught error during testing:", err);
    process.exit(1);
  })
  .finally(() => {
    globalThis.fetch = originalFetch;
  });
