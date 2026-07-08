/**
 * Unit tests for Delta-based AI Refinement Protocol (Step 15.5 / Large Library Support).
 *
 * Verifies that `applyDeltaOperations` correctly executes all 7 supported operations:
 * 1. rename
 * 2. update_description
 * 3. merge
 * 4. move_refs
 * 5. create
 * 6. delete
 * 7. update_color
 *
 * Run via: npx tsx src/lib/ai/__tests__/refine-delta.test.ts
 */
import type {
  CategoryId,
  ClusterRecommendation,
  IsoDateTimeString,
  SpotifyTrackId,
} from "../../../types";
import { applyDeltaOperations } from "../refine";

console.log("🚀 Initiating Verification of Delta-based AI Refinement Protocol...\n");

let failed = false;

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`❌ [FAILED] ${message}`);
    failed = true;
  } else {
    console.log(`   ✅ [PASSED] ${message}`);
  }
}

// Build mock initial state
const t1 = "spotify:track:1" as SpotifyTrackId;
const t2 = "spotify:track:2" as SpotifyTrackId;
const t3 = "spotify:track:3" as SpotifyTrackId;
const t4 = "spotify:track:4" as SpotifyTrackId;
const t5 = "spotify:track:5" as SpotifyTrackId;

const baseRecommendation: ClusterRecommendation = {
  id: "rec_mock_base",
  strategy: "mood",
  categories: [
    {
      id: "cat_1" as CategoryId,
      name: "Chill Vibes",
      description: "Relaxing tunes",
      trackIds: [t1, t2],
      strategy: "mood",
      confidence: 0.9,
      color: "#000000",
      isConfirmed: false,
      exportedPlaylistId: null,
    },
    {
      id: "cat_2" as CategoryId,
      name: "Workout Energy",
      description: "High energy beats",
      trackIds: [t3, t4],
      strategy: "mood",
      confidence: 0.85,
      color: "#111111",
      isConfirmed: false,
      exportedPlaylistId: null,
    },
  ],
  unassignedTrackIds: [t5],
  summary: "Initial 2 categories plus 1 unassigned",
  model: "gemini-3.1-pro",
  usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
  createdAt: "2026-07-06T12:00:00.000Z" as IsoDateTimeString,
};

const lookup = new Map<number, SpotifyTrackId>([
  [1, t1],
  [2, t2],
  [3, t3],
  [4, t4],
  [5, t5],
]);

const reverseLookup = new Map<SpotifyTrackId, number>([
  [t1, 1],
  [t2, 2],
  [t3, 3],
  [t4, 4],
  [t5, 5],
]);

console.log("🧪 Test Case 1: Rename & Update Description & Update Color...");
const res1 = applyDeltaOperations(
  baseRecommendation,
  [
    { op: "rename", from: "Chill Vibes", to: "Late Night Chill" },
    { op: "update_description", category: "Late Night Chill", description: "Deep night relaxation" },
    { op: "update_color", category: "Late Night Chill", accentColor: "#9B59B6" },
  ],
  "Renamed and styled Chill Vibes",
  reverseLookup,
  lookup,
  "gemini-3.1-pro",
  { promptTokens: 10, completionTokens: 10, totalTokens: 20 }
);

const cat1Refined = res1.categories.find((c) => c.name === "Late Night Chill");
assert(cat1Refined !== undefined, "Category successfully renamed to 'Late Night Chill'");
assert(cat1Refined?.description === "Deep night relaxation", "Description updated correctly");
assert(cat1Refined?.color === "#9B59B6", "Accent color updated correctly");
assert(res1.summary === "Renamed and styled Chill Vibes", "Summary updated correctly");

console.log("\n🧪 Test Case 2: Move track refs (between categories and unassigned)...");
const res2 = applyDeltaOperations(
  baseRecommendation,
  [
    { op: "move_refs", refs: [2], from: "Chill Vibes", to: "Workout Energy" },
    { op: "move_refs", refs: [5], from: "unassigned", to: "Chill Vibes" },
  ],
  "Moved track 2 to Workout and track 5 from unassigned to Chill",
  reverseLookup,
  lookup,
  "gemini-3.1-pro",
  { promptTokens: 10, completionTokens: 10, totalTokens: 20 }
);

const chillCat = res2.categories.find((c) => c.name === "Chill Vibes");
const workoutCat = res2.categories.find((c) => c.name === "Workout Energy");
assert(chillCat?.trackIds.includes(t1) === true && chillCat?.trackIds.includes(t5) === true && !chillCat?.trackIds.includes(t2), "Chill Vibes now contains t1 and t5, but not t2");
assert(workoutCat?.trackIds.includes(t3) === true && workoutCat?.trackIds.includes(t4) === true && workoutCat?.trackIds.includes(t2) === true, "Workout Energy now contains t2, t3, t4");
assert(res2.unassignedTrackIds.length === 0, "Unassigned pool is now empty");

console.log("\n🧪 Test Case 3: Merge Categories...");
const res3 = applyDeltaOperations(
  baseRecommendation,
  [
    { op: "merge", sources: ["Chill Vibes", "Workout Energy"], target: "All Day Mix", description: "Merged chill and workout" },
  ],
  "Merged two playlists into All Day Mix",
  reverseLookup,
  lookup,
  "gemini-3.1-pro",
  { promptTokens: 10, completionTokens: 10, totalTokens: 20 }
);

assert(res3.categories.length === 1, "Categories merged into exactly 1 category");
assert(res3.categories[0]?.name === "All Day Mix", "Merged category named 'All Day Mix'");
assert(res3.categories[0]?.trackIds.length === 4, "Merged category contains all 4 assigned tracks");
assert(res3.unassignedTrackIds.length === 1 && res3.unassignedTrackIds[0] === t5, "Unassigned pool remains unchanged");

console.log("\n🧪 Test Case 4: Create & Delete Categories...");
const res4 = applyDeltaOperations(
  baseRecommendation,
  [
    { op: "create", name: "Focus Flow", description: "Deep focus music", accentColor: "#2ECC71" },
    { op: "delete", category: "Workout Energy" },
  ],
  "Created Focus Flow and deleted Workout Energy",
  reverseLookup,
  lookup,
  "gemini-3.1-pro",
  { promptTokens: 10, completionTokens: 10, totalTokens: 20 }
);

const focusCat = res4.categories.find((c) => c.name === "Focus Flow");
assert(focusCat !== undefined && focusCat.description === "Deep focus music", "Created 'Focus Flow' category");
assert(res4.categories.find((c) => c.name === "Workout Energy") === undefined, "Deleted 'Workout Energy' category");
assert(res4.unassignedTrackIds.includes(t3) && res4.unassignedTrackIds.includes(t4) && res4.unassignedTrackIds.includes(t5), "Tracks from deleted category (t3, t4) moved to unassigned pool");

if (failed) {
  console.error("\n❌ Delta Refinement verification failed!");
  process.exit(1);
} else {
  console.log("\n✨ All Delta Refinement Protocol unit tests passed successfully!");
}
