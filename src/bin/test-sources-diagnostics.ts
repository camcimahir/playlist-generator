/**
 * Comprehensive diagnostic test suite for playlist & library source ingestion.
 * Verifies behavior under pagination loops, rate limits, empty responses, and normalization edge cases.
 *
 * Run with: npx tsx src/bin/test-sources-diagnostics.ts
 */
import {
  fetchAvailableSources,
  fetchUserPlaylists,
} from "../lib/spotify/library";
import { normalizeSpotifyPlaylistMetadata } from "../lib/spotify/normalize";
import { SPOTIFY_API_BASE_URL } from "../lib/spotify/config";

console.log("🚀 Initiating Sources & Playlist Diagnostics...\n");

const originalFetch = globalThis.fetch;
let fetchCalls: Array<{ url: string; method: string }> = [];

async function runTests(): Promise<void> {
  // 1. Test normalizeSpotifyPlaylistMetadata with various payload formats
  console.log("🧪 Test Case 1: Normalization of Spotify Playlist Metadata...");
  const mockRaw1 = {
    id: "playlist_1",
    name: "My Favorite Playlist",
    tracks: { total: 123 },
    images: [{ url: "https://example.com/img.png", width: 300, height: 300 }],
  };
  const norm1 = normalizeSpotifyPlaylistMetadata(mockRaw1);
  if (!norm1.ok || norm1.value.trackCount !== 123 || norm1.value.name !== "My Favorite Playlist") {
    console.error("❌ Test Case 1a failed:", norm1);
    process.exit(1);
  }

  const mockRaw2 = {
    id: "playlist_2",
    name: "Items Total Playlist",
    items: { total: 45 },
    images: [],
  };
  const norm2 = normalizeSpotifyPlaylistMetadata(mockRaw2);
  if (!norm2.ok || norm2.value.trackCount !== 45) {
    console.error("❌ Test Case 1b failed:", norm2);
    process.exit(1);
  }
  console.log("✅ Test Case 1 passed! (Playlist metadata normalization handles diverse track count fields)\n");

  // 2. Test fetchUserPlaylists with infinite pagination loop simulation (self-referencing next URL or offset >= total)
  console.log("🧪 Test Case 2: Simulating Spotify pagination infinite loop / bogus next URL...");
  fetchCalls = [];
  let pageRequests = 0;

  globalThis.fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = input.toString();
    fetchCalls.push({ url, method: "GET" });
    pageRequests += 1;

    if (url.startsWith(`${SPOTIFY_API_BASE_URL}/me/playlists`)) {
      // Simulate Spotify reporting total=2, but returning next URL repeatedly
      return new Response(
        JSON.stringify({
          items: [
            { id: "p1", name: "Playlist 1", tracks: { total: 10 }, images: [] },
            { id: "p2", name: "Playlist 2", tracks: { total: 20 }, images: [] },
          ],
          limit: 50,
          offset: pageRequests > 1 ? 50 : 0,
          total: 2, // Total is 2, but next is bogusly returned!
          next: `${SPOTIFY_API_BASE_URL}/me/playlists?limit=50&offset=${pageRequests * 50}`,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(null, { status: 404 });
  };

  const loopResult = await fetchUserPlaylists("mock_token");
  if (!loopResult.ok) {
    console.error("❌ Test Case 2 failed with error:", loopResult.error.message);
    process.exit(1);
  }

  if (loopResult.value.length !== 2) {
    console.error(`❌ Test Case 2 failed: expected 2 playlists, got ${loopResult.value.length}`);
    process.exit(1);
  }

  if (pageRequests !== 1) {
    console.error(`❌ Test Case 2 failed: expected exactly 1 network request due to total boundary check, got ${pageRequests}`);
    process.exit(1);
  }
  console.log("✅ Test Case 2 passed! (Pagination loop terminated immediately on 1st request via total boundary check)\n");

  // 3. Test fetchAvailableSources complete flow (Liked Songs + Playlists + Deduplication)
  console.log("🧪 Test Case 3: Testing fetchAvailableSources complete flow & deduplication...");
  fetchCalls = [];

  globalThis.fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = input.toString();
    fetchCalls.push({ url, method: "GET" });

    if (url.startsWith(`${SPOTIFY_API_BASE_URL}/me/tracks`)) {
      return new Response(
        JSON.stringify({
          items: [],
          limit: 1,
          offset: 0,
          total: 1420, // 1,420 Liked Songs
          next: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.startsWith(`${SPOTIFY_API_BASE_URL}/me/playlists`)) {
      return new Response(
        JSON.stringify({
          items: [
            { id: "p1", name: "Road Trip", tracks: { total: 50 }, images: [] },
            { id: "p1", name: "Road Trip Duplicate", tracks: { total: 50 }, images: [] }, // Duplicate ID from Spotify
            { id: "p3", name: "Workout", tracks: { total: 30 }, images: [] },
          ],
          limit: 50,
          offset: 0,
          total: 3,
          next: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(null, { status: 404 });
  };

  const sourcesResult = await fetchAvailableSources("mock_token");
  if (!sourcesResult.ok) {
    console.error("❌ Test Case 3 failed:", sourcesResult.error.message);
    process.exit(1);
  }

  if (sourcesResult.value.length !== 3) {
    console.error(`❌ Test Case 3 failed: expected 3 deduplicated sources (1 Liked Songs + 2 Playlists), got ${sourcesResult.value.length}`);
    process.exit(1);
  }

  if (sourcesResult.value[0]?.id !== "liked-songs" || sourcesResult.value[0]?.trackCount !== 1420) {
    console.error("❌ Test Case 3 failed: unexpected Liked Songs entry", sourcesResult.value[0]);
    process.exit(1);
  }
  console.log("✅ Test Case 3 passed! (Successfully fetched Liked Songs count and deduplicated playlists)\n");

  // 4. Test rate-limiting (429) resilience and error surfacing in fetchAvailableSources
  console.log("🧪 Test Case 4: Testing 429 rate limit error handling...");
  globalThis.fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = input.toString();
    if (url.startsWith(`${SPOTIFY_API_BASE_URL}/me/tracks`) || url.startsWith(`${SPOTIFY_API_BASE_URL}/me/playlists`)) {
      return new Response(
        JSON.stringify({ error: { message: "Rate limited", status: 429 } }),
        { status: 429, headers: { "Content-Type": "application/json", "Retry-After": "2" } },
      );
    }
    return new Response(null, { status: 404 });
  };

  const rateLimitResult = await fetchAvailableSources("mock_token", { policy: { pageSize: 50, maxConcurrentRequests: 1, maxRetries: 0, baseBackoffMs: 10, maxBackoffMs: 50, jitterRatio: 0 } });
  if (rateLimitResult.ok) {
    console.error("❌ Test Case 4 failed: expected rate limit error, got success");
    process.exit(1);
  }

  if (rateLimitResult.error.code !== "spotify/rate-limited" || rateLimitResult.error.httpStatus !== 429) {
    console.error("❌ Test Case 4 failed: unexpected error payload", rateLimitResult.error);
    process.exit(1);
  }
  console.log("✅ Test Case 4 passed! (Correctly surfaces 429 rate limit error when retries exhausted)\n");

  console.log("🎉 All Sources & Playlist Diagnostics Passed Cleanly!");
}

runTests()
  .catch((err: unknown) => {
    console.error("❌ Unhandled diagnostic test failure:", err);
    process.exit(1);
  })
  .finally(() => {
    globalThis.fetch = originalFetch;
  });
