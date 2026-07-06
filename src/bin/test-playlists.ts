/**
 * Sanity checks for playlist creation, track chunking/batching, and category exporting.
 *
 * Run with:  npx tsx src/bin/test-playlists.ts
 */
import {
  addTracksToPlaylist,
  createPlaylist,
  exportPlaylistCategory,
} from "../lib/spotify/playlists";
import { SPOTIFY_API_BASE_URL } from "../lib/spotify/config";
import type { CategoryId, PlaylistCategory, SpotifyTrackId } from "../types";

console.log("🚀 Initiating Playlist Export & Batching Sanity Checks...\n");

const originalFetch = globalThis.fetch;

let fetchCalls: Array<{ url: string; method: string; body: unknown }> = [];

function parseJson(str: string): Record<string, unknown> | null {
  try {
    const val: unknown = JSON.parse(str);
    return typeof val === "object" && val !== null && !Array.isArray(val)
      ? (val as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

async function runTests(): Promise<void> {
  // Test Case A: createPlaylist
  console.log("🧪 Test Case A: Testing createPlaylist...");
  fetchCalls = [];

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = input.toString();
    const method = init?.method ?? "GET";
    const body = init?.body && typeof init.body === "string" ? parseJson(init.body) : null;
    fetchCalls.push({ url, method, body });

    if (url === `${SPOTIFY_API_BASE_URL}/me/playlists` && method === "POST") {
      const playlistName = body && typeof body.name === "string" ? body.name : "";
      return new Response(
        JSON.stringify({
          id: "playlist_abc",
          name: playlistName,
          uri: "spotify:playlist:playlist_abc",
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(null, { status: 404 });
  };

  const createResult = await createPlaylist("user_123", { name: "My AI Playlist", description: "Test desc" }, "mock_token");
  if (!createResult.ok) {
    console.error("❌ Test Case A failed:", createResult.error.message);
    process.exit(1);
  }

  if (createResult.value.id !== "playlist_abc" || createResult.value.name !== "My AI Playlist") {
    console.error("❌ Test Case A failed: unexpected playlist result", createResult.value);
    process.exit(1);
  }

  if (fetchCalls.length !== 1 || fetchCalls[0]?.url !== `${SPOTIFY_API_BASE_URL}/me/playlists`) {
    console.error("❌ Test Case A failed: unexpected fetch calls", fetchCalls);
    process.exit(1);
  }
  console.log("✅ Test Case A passed!\n");

  // Test Case B: addTracksToPlaylist with 250 tracks (verifying 100-item chunking)
  console.log("🧪 Test Case B: Testing addTracksToPlaylist with 250 tracks (chunking <= 100)...");
  fetchCalls = [];

  const mockUris: string[] = [];
  for (let i = 1; i <= 250; i += 1) {
    mockUris.push(`spotify:track:track_${i}`);
  }

  let chunkCount = 0;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = input.toString();
    const method = init?.method ?? "GET";
    const body = init?.body && typeof init.body === "string" ? parseJson(init.body) : null;
    fetchCalls.push({ url, method, body });

    if (url === `${SPOTIFY_API_BASE_URL}/playlists/playlist_abc/items` && method === "POST") {
      chunkCount += 1;
      const uris = body && Array.isArray(body.uris) ? (body.uris as string[]) : [];
      if (uris.length > 100) {
        return new Response(JSON.stringify({ error: { message: "Too many URIs" } }), { status: 400 });
      }
      return new Response(JSON.stringify({ snapshot_id: `snap_${chunkCount}` }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(null, { status: 404 });
  };

  const addResult = await addTracksToPlaylist("playlist_abc", mockUris, "mock_token");
  if (!addResult.ok) {
    console.error("❌ Test Case B failed:", addResult.error.message);
    process.exit(1);
  }

  if (addResult.value.length !== 3 || addResult.value[0] !== "snap_1" || addResult.value[2] !== "snap_3") {
    console.error("❌ Test Case B failed: expected 3 snapshot IDs, got", addResult.value);
    process.exit(1);
  }

  if (fetchCalls.length !== 3) {
    console.error(`❌ Test Case B failed: expected 3 POST requests, got ${fetchCalls.length}`);
    process.exit(1);
  }
  console.log("✅ Test Case B passed! (Batched 250 items into 3 chunks: 100, 100, 50)\n");

  // Test Case C: exportPlaylistCategory partial failure reporting
  console.log("🧪 Test Case C: Testing exportPlaylistCategory error handling (spotify/export-failed)...");
  fetchCalls = [];

  const mockCategory: PlaylistCategory = {
    id: "cat_1" as CategoryId,
    name: "Synthwave Vibes",
    description: "Cybernetic beats",
    trackIds: ["track_1", "track_2"] as unknown as readonly SpotifyTrackId[],
    strategy: "mood",
    confidence: 0.95,
    color: "#ff007f",
    isConfirmed: true,
    exportedPlaylistId: null,
  };

  globalThis.fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = input.toString();
    if (url === `${SPOTIFY_API_BASE_URL}/me/playlists`) {
      return new Response(
        JSON.stringify({
          id: "playlist_fail_test",
          name: "Synthwave Vibes",
          uri: "spotify:playlist:playlist_fail_test",
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url === `${SPOTIFY_API_BASE_URL}/playlists/playlist_fail_test/items`) {
      // Simulate Spotify 500 server error on adding tracks
      return new Response(JSON.stringify({ error: { message: "Spotify internal error" } }), { status: 500 });
    }
    return new Response(null, { status: 404 });
  };

  const exportResult = await exportPlaylistCategory("user_123", mockCategory, "mock_token");
  if (exportResult.ok) {
    console.error("❌ Test Case C failed: expected error, but export succeeded");
    process.exit(1);
  }

  if (exportResult.error.code !== "spotify/export-failed") {
    console.error(`❌ Test Case C failed: expected code 'spotify/export-failed', got '${exportResult.error.code}'`);
    process.exit(1);
  }
  console.log("✅ Test Case C passed! (Correctly surfaced 'spotify/export-failed' on partial chunk failure)\n");

  // Test Case D: Robust URI formatting and 403 privacy scope mismatch guidance
  console.log("🧪 Test Case D: Testing robust URI formatting and 403 scope mismatch guidance...");
  fetchCalls = [];

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = input.toString();
    const method = init?.method ?? "GET";
    const body = init?.body && typeof init.body === "string" ? parseJson(init.body) : null;
    fetchCalls.push({ url, method, body });

    if (url === `${SPOTIFY_API_BASE_URL}/playlists/playlist_403_test/items` && method === "POST") {
      // Verify robust URI formatting
      const uris = body && Array.isArray(body.uris) ? (body.uris as string[]) : [];
      if (
        uris.length !== 2 ||
        uris[0] !== "spotify:episode:ep_1" ||
        uris[1] !== "spotify:track:track_2"
      ) {
        return new Response(JSON.stringify({ error: { message: "Malformed URIs" } }), { status: 400 });
      }
      return new Response(JSON.stringify({ error: { message: "Insufficient permissions" } }), { status: 403 });
    }
    return new Response(null, { status: 404 });
  };

  const add403Result = await addTracksToPlaylist(
    "playlist_403_test",
    ["   ", " spotify:episode:ep_1 ", " track_2 ", ""],
    "mock_token",
  );

  if (add403Result.ok) {
    console.error("❌ Test Case D failed: expected 403 error, but request succeeded");
    process.exit(1);
  }

  if (!add403Result.error.message.includes("Possible playlist privacy scope mismatch")) {
    console.error("❌ Test Case D failed: error message missing privacy scope hint:", add403Result.error.message);
    process.exit(1);
  }
  console.log("✅ Test Case D passed! (Correctly handled mixed/whitespace URIs and surfaced 403 scope hint)\n");

  console.log("🎉 All Playlist Export & Batching Sanity Checks Passed!");
}

runTests()
  .catch((err: unknown) => {
    console.error("❌ Unhandled test failure:", err);
    process.exit(1);
  })
  .finally(() => {
    globalThis.fetch = originalFetch;
  });
