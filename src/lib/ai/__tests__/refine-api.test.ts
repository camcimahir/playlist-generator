/**
 * Standalone Live API Integration Test for AI Refinement (Step 12).
 *
 * Sends real HTTP POST requests to `http://127.0.0.1:3000/api/refine` with 20 realistic
 * mock SpotifyTrack objects and a before-state ClusterRecommendation.
 *
 * Verifies:
 * 1. HTTP status 200 OK.
 * 2. Category Consolidation Check: The returned ClusterRecommendation successfully destroyed
 *    the two old categories ("Hip-Hop Hits" and "Smooth R&B") and created a new consolidated category.
 * 3. Zero Hallucinations: Every returned string inside categories[].trackIds and unassignedTrackIds
 *    must exist in the original 20 input track IDs.
 * 4. 100% Accounting: The total number of unique track IDs across all categories plus
 *    unassignedTrackIds must equal exactly 20.
 *
 * Run via: npx tsx src/lib/ai/__tests__/refine-api.test.ts
 */
import fs from "fs";
import path from "path";
import { signCookieValue, SESSION_TOKENS_COOKIE } from "../../spotify/auth";
import type {
  CategoryId,
  ClusterRecommendation,
  IsoDateTimeString,
  SpotifyAlbumId,
  SpotifyArtistId,
  SpotifyTrack,
  SpotifyTrackId,
  SpotifyUri,
} from "../../../types";

console.log("🚀 Initiating Live API Integration Test for AI Refinement (Step 12)...\n");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function getSignedTestCookie(): Promise<string> {
  let secret = process.env.SPOTIFY_CLIENT_SECRET ?? "";
  if (secret.length === 0) {
    try {
      const envContent = fs.readFileSync(path.resolve(process.cwd(), ".env.local"), "utf8");
      for (const line of envContent.split("\n")) {
        if (line.startsWith("SPOTIFY_CLIENT_SECRET=")) {
          secret = line.split("=")[1]?.trim().replace(/^["']|["']$/g, "") ?? secret;
        }
      }
    } catch {}
  }
  if (secret.length === 0) {
    secret = "fallback_test_secret_for_cookie_signing";
  }
  const mockTokens = {
    accessToken: "mock_access_token",
    refreshToken: "mock_refresh_token",
    tokenType: "Bearer",
    expiresAt: Date.now() + 3600000,
    scopes: ["user-library-read", "playlist-read-private", "playlist-read-collaborative"],
  };
  return signCookieValue(JSON.stringify(mockTokens), secret);
}

/**
 * Synthesizes 20 realistic SpotifyTrack objects with deep metadata.
 * First 10 tracks assigned "hip hop" genre hints; last 10 tracks assigned "r&b" genre hints.
 */
function generateMockTracks(): SpotifyTrack[] {
  const tracks: SpotifyTrack[] = [];

  for (let i = 1; i <= 20; i++) {
    const numStr = i < 10 ? `0${i}` : `${i}`;
    const id = `spotify:track:test_${numStr}` as SpotifyTrackId;
    const uri = `spotify:track:test_${numStr}` as SpotifyUri;
    const artistId = `spotify:artist:artist_${(i % 5) + 1}` as SpotifyArtistId;
    const artistUri = `spotify:artist:artist_${(i % 5) + 1}` as SpotifyUri;
    const albumId = `spotify:album:album_${(i % 5) + 1}` as SpotifyAlbumId;
    const albumUri = `spotify:album:album_${(i % 5) + 1}` as SpotifyUri;
    const isHipHop = i <= 10;
    const genres = isHipHop ? ["hip hop", "rap", "trap"] : ["r&b", "soul", "contemporary r&b"];

    tracks.push({
      id,
      uri,
      name: `Test Track ${numStr} - ${genres[0]}`,
      artists: [
        {
          id: artistId,
          name: `Artist ${(i % 5) + 1}`,
          uri: artistUri,
        },
      ],
      album: {
        id: albumId,
        name: `Album ${(i % 5) + 1}`,
        uri: albumUri,
        releaseDate: "2024-05-15",
        releaseDatePrecision: "day",
        images: [
          {
            url: `https://i.scdn.co/image/mock_${numStr}`,
            width: 640,
            height: 640,
          },
        ],
      },
      durationMs: 180_000 + i * 5000,
      popularity: 50 + (i % 50),
      explicit: i % 4 === 0,
      isLocal: false,
      addedAt: "2026-07-01T12:00:00.000Z" as IsoDateTimeString,
      genres,
      audioFeatures: {
        acousticness: 0.1 + (i % 8) * 0.1,
        danceability: 0.4 + (i % 6) * 0.1,
        energy: 0.5 + (i % 5) * 0.1,
        instrumentalness: i % 3 === 0 ? 0.8 : 0.05,
        liveness: 0.15,
        loudness: -6.5 + (i % 4) * 0.5,
        speechiness: 0.04,
        valence: 0.3 + (i % 7) * 0.1,
        tempo: 110 + i * 2,
        key: i % 12,
        mode: i % 2 === 0 ? 1 : 0,
        timeSignature: 4,
      },
    });
  }
  return tracks;
}

function constructMockCurrentState(tracks: readonly SpotifyTrack[]): ClusterRecommendation {
  const hipHopIds = tracks.slice(0, 10).map((t) => t.id);
  const rnbIds = tracks.slice(10, 20).map((t) => t.id);

  return {
    id: "rec_mock_before_01",
    strategy: "sub-genre",
    categories: [
      {
        id: "cat_before_1" as CategoryId,
        name: "Hip-Hop Hits",
        description: "Hard-hitting hip hop and rap anthems.",
        trackIds: hipHopIds,
        strategy: "sub-genre",
        confidence: 0.95,
        color: "#1DB954",
        isConfirmed: false,
        exportedPlaylistId: null,
      },
      {
        id: "cat_before_2" as CategoryId,
        name: "Smooth R&B",
        description: "Soulful and smooth contemporary R&B vibes.",
        trackIds: rnbIds,
        strategy: "sub-genre",
        confidence: 0.9,
        color: "#9B59B6",
        isConfirmed: false,
        exportedPlaylistId: null,
      },
    ],
    unassignedTrackIds: [],
    summary: "Initial categorization of library into Hip-Hop Hits and Smooth R&B.",
    model: "mock-model",
    usage: { promptTokens: 200, completionTokens: 100, totalTokens: 300 },
    createdAt: "2026-07-01T12:00:00.000Z" as IsoDateTimeString,
  };
}

async function runIntegrationTest(): Promise<void> {
  const targetUrl = "http://127.0.0.1:3000/api/refine";
  const mockTracks = generateMockTracks();
  const mockCurrentState = constructMockCurrentState(mockTracks);
  const instruction =
    "Merge all hip-hop and R&B into a single 'Late Night Vibes' category. Do not leave any tracks unassigned.";
  const signedCookie = await getSignedTestCookie();

  console.log("📋 Before State (Current Recommendation):");
  for (const cat of mockCurrentState.categories) {
    console.log(`   🎵 [${cat.name}] (${cat.trackIds.length} tracks | Confidence: ${cat.confidence})`);
  }
  console.log(`   📁 Unassigned Tracks: ${mockCurrentState.unassignedTrackIds.length}\n`);

  console.log(`📡 Sending POST request to ${targetUrl}...`);
  console.log(`   Instruction: "${instruction}"\n`);
  const startTime = performance.now();

  let response: Response;
  try {
    response = await fetch(targetUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `${SESSION_TOKENS_COOKIE}=${signedCookie}`,
      },
      body: JSON.stringify({
        tracks: mockTracks,
        currentState: mockCurrentState,
        instruction,
      }),
    });
  } catch (err: unknown) {
    console.error(
      "❌ [FAILED] Network request failed. Is the Next.js development server running ('npm run dev')?"
    );
    console.error("   Error details:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  const durationSeconds = ((performance.now() - startTime) / 1000).toFixed(2);
  console.log(
    `⏱️ Execution completed in ${durationSeconds}s with HTTP status ${response.status} ${response.statusText}\n`
  );

  if (response.status !== 200) {
    const errBody = await response.text();
    console.error(`❌ [FAILED] Expected HTTP status 200 OK, got ${response.status}`);
    console.error("   Response Body:", errBody);
    if (response.status === 401) {
      console.error(
        "\n💡 Hint: A 401 error could be from an invalid SESSION_TOKENS_COOKIE or from the LLM provider.",
      );
      console.error(
        "   Ensure SPOTIFY_CLIENT_SECRET and LLM_API_KEY in .env.local are set correctly,",
      );
      console.error("   then restart the dev server: npm run dev\n");
    }
    process.exit(1);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch (err: unknown) {
    console.error(
      "❌ [FAILED] Failed to parse HTTP response as JSON:",
      err instanceof Error ? err.message : String(err)
    );
    process.exit(1);
  }

  if (!isRecord(payload) || payload["ok"] !== true || !isRecord(payload["value"])) {
    console.error("❌ [FAILED] API response indicates failure or malformed payload envelope:", payload);
    process.exit(1);
  }

  const recommendation = payload["value"] as unknown as ClusterRecommendation;

  console.log("📊 After State (Refined Recommendation):");
  console.log(`   Model Used: ${recommendation.model}`);
  console.log(
    `   Total Tokens: ${recommendation.usage.totalTokens} (Prompt: ${recommendation.usage.promptTokens}, Completion: ${recommendation.usage.completionTokens})`
  );
  console.log(`   Summary: "${recommendation.summary}"\n`);

  console.log("📑 Updated Playlists:");
  if (recommendation.categories.length === 0) {
    console.log("   (No playlists created)");
  } else {
    for (const cat of recommendation.categories) {
      console.log(`   🎵 [${cat.name}] (${cat.trackIds.length} tracks | Confidence: ${cat.confidence})`);
      if (cat.description) {
        console.log(`      Description: ${cat.description}`);
      }
    }
  }
  console.log(`   📁 Unassigned Tracks: ${recommendation.unassignedTrackIds.length}\n`);

  const inputIdSet = new Set<string>(mockTracks.map((t) => t.id));
  let failed = false;

  function assert(condition: boolean, message: string): void {
    if (!condition) {
      console.error(`❌ [FAILED] ${message}`);
      failed = true;
    } else {
      console.log(`   ✅ [PASSED] ${message}`);
    }
  }

  console.log("🔍 Running Integrity, Accounting & Consolidation Assertions...\n");

  // Zero Hallucinations Check
  let hasHallucination = false;
  const allAssignedIds: string[] = [];

  for (const cat of recommendation.categories) {
    for (const tid of cat.trackIds) {
      allAssignedIds.push(tid);
      if (!inputIdSet.has(tid)) {
        console.error(`❌ [HALLUCINATION DETECTED] Category '${cat.name}' contains unknown track ID: ${tid}`);
        hasHallucination = true;
      }
    }
  }

  for (const tid of recommendation.unassignedTrackIds) {
    allAssignedIds.push(tid);
    if (!inputIdSet.has(tid)) {
      console.error(`❌ [HALLUCINATION DETECTED] unassignedTrackIds contains unknown track ID: ${tid}`);
      hasHallucination = true;
    }
  }

  assert(
    !hasHallucination,
    "Zero Hallucinations Check: All returned track IDs exist in the original 20 input tracks"
  );

  // 100% Accounting Check
  const uniqueAssignedSet = new Set<string>(allAssignedIds);
  assert(
    uniqueAssignedSet.size === 20,
    `100% Accounting Check: Unique track IDs across all categories + unassigned equals exactly 20 (found: ${uniqueAssignedSet.size})`
  );

  // Category Consolidation Check
  const oldCategoryNames = new Set(["Hip-Hop Hits", "Smooth R&B"]);
  const hasOldCategories = recommendation.categories.some((c) => oldCategoryNames.has(c.name));
  assert(
    !hasOldCategories,
    "Category Consolidation Check (Old Categories Destroyed): Returned categories no longer include 'Hip-Hop Hits' or 'Smooth R&B'"
  );

  const hasNewConsolidatedCategory = recommendation.categories.some(
    (c) =>
      c.name.toLowerCase().includes("late night") ||
      c.name.toLowerCase().includes("vibes") ||
      c.trackIds.length === 20 ||
      recommendation.categories.length === 1
  );
  assert(
    hasNewConsolidatedCategory,
    `Category Consolidation Check (New Category Created): Successfully consolidated into new category (found ${recommendation.categories.length} category)`
  );

  if (failed) {
    console.error("\n❌ Live API Integration Test failed.");
    process.exit(1);
  } else {
    console.log("\n✨ Live API Integration Test completed successfully!");
  }
}

void runIntegrationTest();
