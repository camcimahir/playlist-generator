/**
 * `src/bin/test-sync-diagnostics.ts`
 *
 * Developer diagnostic script to verify library sync quality.
 * Mocks Spotify's `/me/tracks` response with various edge cases:
 *   - Normal tracks
 *   - Null tracks (removed from catalog)
 *   - Tracks with missing image dimensions
 *   - Tracks with float popularity/duration_ms
 *
 * Run: `npx tsx src/bin/test-sync-diagnostics.ts`
 */
import type { SpotifyTrack } from "@/types";
import { fetchUserLibrary, type LibrarySyncResult } from "@/lib/spotify/library";
import { SPOTIFY_API_BASE_URL } from "@/lib/spotify/config";

const NORMAL_TRACK = {
  added_at: "2026-01-01T00:00:00Z",
  track: {
    id: "track_normal_1",
    uri: "spotify:track:track_normal_1",
    name: "Normal Track",
    artists: [{ id: "artist_1", name: "Test Artist", uri: "spotify:artist:artist_1" }],
    album: {
      id: "album_1",
      name: "Test Album",
      uri: "spotify:album:album_1",
      release_date: "2025-01-01",
      release_date_precision: "day",
      images: [{ url: "https://example.com/img.jpg", width: 640, height: 640 }],
    },
    duration_ms: 240000,
    popularity: 75,
    explicit: false,
    is_local: false,
    type: "track",
  },
};

const TRACK_WITH_UNDEFINED_IMAGE_DIMS = {
  added_at: "2026-01-02T00:00:00Z",
  track: {
    id: "track_nodims_2",
    uri: "spotify:track:track_nodims_2",
    name: "Track With Undefined Image Dims",
    artists: [{ id: "artist_2", name: "No Dims Artist", uri: "spotify:artist:artist_2" }],
    album: {
      id: "album_2",
      name: "No Dims Album",
      uri: "spotify:album:album_2",
      release_date: "2024",
      release_date_precision: "year",
      // Spotify sometimes omits width/height entirely
      images: [{ url: "https://example.com/img2.jpg" }],
    },
    duration_ms: 180000,
    popularity: 50,
    explicit: true,
    is_local: false,
    type: "track",
  },
};

const TRACK_WITH_FLOAT_VALUES = {
  added_at: "2026-01-03T00:00:00Z",
  track: {
    id: "track_float_3",
    uri: "spotify:track:track_float_3",
    name: "Track With Float Popularity",
    artists: [{ id: "artist_3", name: "Float Artist", uri: "spotify:artist:artist_3" }],
    album: {
      id: "album_3",
      name: "Float Album",
      uri: "spotify:album:album_3",
      release_date: "2023-06",
      release_date_precision: "month",
      images: [{ url: "https://example.com/img3.jpg", width: 300, height: 300 }],
    },
    // Spotify serialization bug: floats instead of integers
    duration_ms: 234567.0,
    popularity: 85.0,
    explicit: false,
    is_local: false,
    type: "track",
  },
};

const NULL_TRACK = {
  added_at: "2026-01-04T00:00:00Z",
  track: null,
};

const TRACK_WITH_NULL_ARTIST_GENRES = {
  added_at: "2026-01-05T00:00:00Z",
  track: {
    id: "track_nullgenres_5",
    uri: "spotify:track:track_nullgenres_5",
    name: "Track With Null Genres",
    artists: [{ id: "artist_5", name: "Null Genres Artist", uri: "spotify:artist:artist_5", genres: null }],
    album: {
      id: "album_5",
      name: "Null Genres Album",
      uri: "spotify:album:album_5",
      release_date: "2022-03-15",
      release_date_precision: "day",
      images: [{ url: "https://example.com/img5.jpg", width: null, height: null }],
    },
    duration_ms: 195000,
    popularity: 30,
    explicit: false,
    is_local: false,
    type: "track",
  },
};

const TRACK_WITHOUT_DEPRECATED_POPULARITY = {
  added_at: "2026-01-06T00:00:00Z",
  track: {
    id: "track_nopop_6",
    uri: "spotify:track:track_nopop_6",
    name: "Track Without Deprecated Popularity",
    artists: [{ id: "artist_6", name: "No Popularity Artist", uri: "spotify:artist:artist_6" }],
    album: {
      id: "album_6",
      name: "No Popularity Album",
      uri: "spotify:album:album_6",
      release_date: "2021-11-01",
      release_date_precision: "day",
      images: [],
    },
    duration_ms: 205000,
    explicit: false,
    is_local: false,
    type: "track",
  },
};

async function main(): Promise<void> {
  console.log("╔══════════════════════════════════════════════════════╗");
  console.log("║         Sync Diagnostics — Edge Case Tests          ║");
  console.log("╚══════════════════════════════════════════════════════╝");
  console.log("");

  const allItems = [
    NORMAL_TRACK,
    TRACK_WITH_UNDEFINED_IMAGE_DIMS,
    TRACK_WITH_FLOAT_VALUES,
    NULL_TRACK,            // should be skipped
    null,                  // should be skipped (raw null in items array)
    TRACK_WITH_NULL_ARTIST_GENRES,
    TRACK_WITHOUT_DEPRECATED_POPULARITY,
  ];

  // Mock fetch to return one page with all test items
  globalThis.fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = input.toString();
    if (url.startsWith(`${SPOTIFY_API_BASE_URL}/me/tracks`)) {
      return new Response(
        JSON.stringify({
          items: allItems,
          limit: 50,
          offset: 0,
          total: allItems.length,
          next: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(null, { status: 404 });
  };

  const progressUpdates: Array<[number, number | null]> = [];
  const result = await fetchUserLibrary("mock_token", (loaded, total) => {
    progressUpdates.push([loaded, total]);
  });

  console.log("── Progress Callbacks ──");
  for (const [loaded, total] of progressUpdates) {
    console.log(`  tracksLoaded=${loaded}, totalTracks=${total}`);
  }
  console.log("");

  if (!result.ok) {
    console.error("❌ FATAL: fetchUserLibrary returned an error:", result.error.message);
    process.exit(1);
  }

  const syncResult: LibrarySyncResult = result.value;

  console.log("── Sync Report ──");
  console.log(`  Spotify reported total:  ${syncResult.spotifyReportedTotal}`);
  console.log(`  Successfully normalized: ${syncResult.tracks.length}`);
  console.log(`  Skipped:                 ${syncResult.spotifyReportedTotal - syncResult.tracks.length}`);
  console.log(`  Pages fetched:           ${syncResult.pagesFetched}`);
  console.log(`  Success rate:            ${Math.round((syncResult.tracks.length / syncResult.spotifyReportedTotal) * 100)}%`);
  console.log("");

  console.log("── Normalized Tracks ──");
  for (const track of syncResult.tracks) {
    const dims = track.album.images[0] !== undefined
      ? `${track.album.images[0].width ?? "null"}×${track.album.images[0].height ?? "null"}`
      : "no images";
    console.log(
      `  ✅ ${track.name} — duration=${track.durationMs}ms, pop=${track.popularity}, ` +
      `album_imgs=${dims}, genres=[${track.genres.join(",")}]`,
    );
  }
  console.log("");

  // Assertions
  const expectedNormalized = 5; // normal, undefined dims, floats, null genres, missing deprecated popularity
  const expectedSkipped = 2;     // null track wrapper + raw null item

  let failures = 0;

  if (syncResult.tracks.length !== expectedNormalized) {
    console.error(`❌ Expected ${expectedNormalized} normalized tracks, got ${syncResult.tracks.length}`);
    failures += 1;
  }

  const skipped = syncResult.spotifyReportedTotal - syncResult.tracks.length;
  if (skipped !== expectedSkipped) {
    console.error(`❌ Expected ${expectedSkipped} skipped items, got ${skipped}`);
    failures += 1;
  }

  // Verify float values were accepted
  const floatTrack: SpotifyTrack | undefined = syncResult.tracks.find((t) => t.id === ("track_float_3" as typeof t.id));
  if (floatTrack === undefined) {
    console.error("❌ Float-value track was not normalized (should have been accepted)");
    failures += 1;
  }

  // Verify undefined-dimension images were coerced to null
  const noDimsTrack: SpotifyTrack | undefined = syncResult.tracks.find((t) => t.id === ("track_nodims_2" as typeof t.id));
  if (noDimsTrack === undefined) {
    console.error("❌ Undefined-dims track was not normalized");
    failures += 1;
  } else if (noDimsTrack.album.images[0] !== undefined) {
    if (noDimsTrack.album.images[0].width !== null || noDimsTrack.album.images[0].height !== null) {
      console.error("❌ Undefined image dimensions were not coerced to null");
      failures += 1;
    }
  }

  console.log("══════════════════════════════════════════════════════");
  if (failures > 0) {
    console.error(`❌ ${failures} assertion(s) failed.`);
    process.exit(1);
  } else {
    console.log("✅ All sync diagnostic assertions passed!");
    console.log("");
    console.log("💡 Developer tips for testing with a real Spotify account:");
    console.log("   1. Open your Spotify app → Library → Liked Songs → note the total count");
    console.log("   2. Run the sync on your dashboard and compare the Sync Report numbers");
    console.log("   3. Skipped tracks are usually songs removed from Spotify's catalog");
    console.log("   4. Check your npm run dev terminal for [normalize] skip warnings");
    console.log("   5. Use browser DevTools → Application → Local Storage to inspect cached session");
  }
}

void main();
