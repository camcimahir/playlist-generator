/**
 * Standalone Verification Script for AI Parsing & Validation Pipeline.
 *
 * Verifies that `src/lib/ai/parse.ts` correctly:
 * 1. Setup Mock Data: Maps refs 1..10 to branded SpotifyTrackId strings ('spotify:track:mock_id_01'..'10').
 * 2. Test Case A: Cleanly strips markdown code fences, validates schema, and translates refs to branded IDs.
 * 3. Test Case B: Intercepts hallucinations (e.g. non-existent ref 999) by throwing AppError 'ai/invalid-response'.
 * 4. Test Case C: Guarantees 100% library accounting by placing dropped refs (8, 9, 10) into unassignedTrackIds.
 *
 * Run via: npx tsx src/lib/ai/__tests__/parse.test.ts
 */
import { parseClusterRecommendation } from "../parse";
import type { SpotifyTrackId } from "../../../types";

console.log("🚀 Initiating Verification of AI Parsing & Validation Pipeline (Step 11)...\n");

// 1. Setup Mock Data: 10 tracks (refs 1..10 mapped to spotify:track:mock_id_01..10)
const mockLookup = new Map<number, SpotifyTrackId>();
const inputRefs = new Set<number>();
for (let i = 1; i <= 10; i++) {
  const numStr = i < 10 ? `0${i}` : `${i}`;
  mockLookup.set(i, `spotify:track:mock_id_${numStr}` as SpotifyTrackId);
  inputRefs.add(i);
}

let failed = false;

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`❌ [FAILED] ${message}`);
    failed = true;
  } else {
    console.log(`   ✅ [PASSED] ${message}`);
  }
}

// --- TEST CASE A: Valid Markdown-Fenced JSON ---
console.log("🧪 Test Case A: Valid Markdown-Fenced JSON (Categorizing all 10 refs)...");
const fencedJson = `\`\`\`json
{
  "categories": [
    {
      "name": "High Energy Workout",
      "description": "Upbeat tracks for cardio",
      "trackRefs": [1, 2, 3, 4, 5],
      "confidenceScore": 0.95,
      "accentColor": "#FF5733"
    },
    {
      "name": "Late Night Chill",
      "description": "Mellow vibes for evening relaxation",
      "trackRefs": [6, 7, 8, 9, 10],
      "confidenceScore": 0.92,
      "accentColor": "#33C1FF"
    }
  ],
  "unassignedTrackRefs": [],
  "summary": "Categorized 10 tracks into Workout and Chill playlists."
}
\`\`\``;

try {
  const result = parseClusterRecommendation(fencedJson, mockLookup, "mood");
  assert(result.categories.length === 2, "Cleanly stripped markdown and parsed 2 categories");
  assert(result.categories[0]?.name === "High Energy Workout", "Validated schema and extracted category name");
  assert(
    result.categories[0]?.trackIds.length === 5 &&
      result.categories[0]?.trackIds[0] === ("spotify:track:mock_id_01" as SpotifyTrackId),
    "Translated integer refs [1..5] to branded Spotify IDs ('spotify:track:mock_id_01'...)"
  );
  assert(
    result.categories[1]?.trackIds.length === 5 &&
      result.categories[1]?.trackIds[4] === ("spotify:track:mock_id_10" as SpotifyTrackId),
    "Translated integer refs [6..10] to branded Spotify IDs ('spotify:track:mock_id_10')"
  );
} catch (err: unknown) {
  assert(false, `Test Case A failed unexpectedly: ${err instanceof Error ? err.message : String(err)}`);
}

// --- TEST CASE B: Hallucination Interception ---
console.log("\n🧪 Test Case B: Hallucination Interception (Non-existent ref: 999)...");
const hallucinatedJson = JSON.stringify({
  categories: [
    {
      name: "Hallucinated Playlist",
      trackRefs: [1, 2, 999],
      confidenceScore: 0.80,
    },
  ],
  unassignedTrackRefs: [],
  summary: "Includes non-existent ref 999.",
});

try {
  parseClusterRecommendation(hallucinatedJson, mockLookup, "mood");
  assert(false, "Expected parser to throw AppError on non-existent ref 999");
} catch (err: unknown) {
  const isAppError =
    typeof err === "object" && err !== null && "code" in err && (err as { code: string }).code === "ai/invalid-response";
  assert(isAppError, "Immediately threw AppError with code 'ai/invalid-response' upon encountering ref 999");
}

// --- TEST CASE C: 100% Library Accounting / Dropped Refs ---
console.log("\n🧪 Test Case C: 100% Library Accounting / Dropped Refs (Omitting refs 8, 9, 10)...");
const droppedRefsJson = JSON.stringify({
  categories: [
    {
      name: "Partial Playlist",
      description: "Only categorized refs 1 through 7",
      trackRefs: [1, 2, 3, 4, 5, 6, 7],
      confidenceScore: 0.88,
    },
  ],
  unassignedTrackRefs: [],
  summary: "Omitted refs 8, 9, and 10.",
});

try {
  const result = parseClusterRecommendation(droppedRefsJson, mockLookup, "mood");
  assert(result.categories[0]?.trackIds.length === 7, "Successfully parsed 7 assigned tracks");
  assert(result.unassignedTrackIds.length === 3, "Automatically placed 3 omitted tracks into unassignedTrackIds");
  assert(
    result.unassignedTrackIds.includes("spotify:track:mock_id_08" as SpotifyTrackId) &&
      result.unassignedTrackIds.includes("spotify:track:mock_id_09" as SpotifyTrackId) &&
      result.unassignedTrackIds.includes("spotify:track:mock_id_10" as SpotifyTrackId),
    "Verified unassignedTrackIds contains exactly 'spotify:track:mock_id_08', '09', and '10'"
  );
} catch (err: unknown) {
  assert(false, `Test Case C failed unexpectedly: ${err instanceof Error ? err.message : String(err)}`);
}

// --- EXTRA TEST: Duplicate Ref Assignment Prevention ---
console.log("\n🧪 Extra Test: Duplicate Ref Assignment Prevention...");
const duplicateRefJson = JSON.stringify({
  categories: [
    { name: "Playlist A", trackRefs: [1, 2] },
    { name: "Playlist B", trackRefs: [2, 3] }, // Ref 2 is duplicated across categories!
  ],
  unassignedTrackRefs: [],
});

try {
  const result = parseClusterRecommendation(duplicateRefJson, mockLookup, "mood");
  assert(result.categories[0]?.trackIds.length === 2, "Playlist A received tracks 1 and 2");
  assert(
    result.categories[1]?.trackIds.length === 1 &&
      result.categories[1]?.trackIds[0] === ("spotify:track:mock_id_03" as SpotifyTrackId),
    "Playlist B correctly skipped duplicate ref 2 and only received track 3"
  );
} catch (err: unknown) {
  assert(false, `Extra Test failed unexpectedly: ${err instanceof Error ? err.message : String(err)}`);
}

// --- TEST CASE D: Overlapping Track Assignments (allowOverlaps: true) ---
console.log("\n🧪 Test Case D: Overlapping Track Assignments (allowOverlaps: true)...");
const overlapJson = JSON.stringify({
  categories: [
    { name: "Playlist A", trackRefs: [1, 2, 3] },
    { name: "Playlist B", trackRefs: [2, 3, 4] }, // Refs 2 and 3 are in both playlists!
  ],
  unassignedTrackRefs: [5, 6, 7, 8, 9, 10],
});

try {
  const result = parseClusterRecommendation(overlapJson, mockLookup, "custom", {
    allowOverlaps: true,
  });
  assert(result.categories[0]?.trackIds.length === 3, "Playlist A received tracks 1, 2, 3");
  assert(result.categories[1]?.trackIds.length === 3, "Playlist B received tracks 2, 3, 4 with allowOverlaps: true");
  assert(
    result.categories[0]?.trackIds[1] === result.categories[1]?.trackIds[0],
    "Track 2 is shared between Playlist A and Playlist B"
  );
} catch (err: unknown) {
  assert(false, `Test Case D failed unexpectedly: ${err instanceof Error ? err.message : String(err)}`);
}

console.log();
if (failed) {
  console.error("❌ One or more verification checks failed.");
  process.exit(1);
} else {
  console.log("✨ All AI Parsing & Validation Pipeline tests passed successfully!");
}
