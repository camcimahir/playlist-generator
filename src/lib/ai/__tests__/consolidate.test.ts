/**
 * Standalone Verification Script for the Category Consolidation Layer.
 *
 * Verifies that `src/lib/ai/consolidate.ts` correctly:
 * 1. Test Case A: deterministicConsolidate enforces the target cap and preserves every track id.
 * 2. Test Case B: deterministicConsolidate merges name-similar fragments into the right seed.
 * 3. Test Case C: parseConsolidationPlan accepts valid plans and rejects unusable ones.
 * 4. Test Case D: applyConsolidationPlan merges tracks, absorbs unplaced keys, and re-caps oversized plans.
 *
 * Run via: npx tsx src/lib/ai/__tests__/consolidate.test.ts
 */
import {
  applyConsolidationPlan,
  deterministicConsolidate,
  parseConsolidationPlan,
} from "../consolidate";
import type { CategoryId, PlaylistCategory, SpotifyTrackId } from "../../../types";

console.log("🚀 Initiating Verification of Category Consolidation Layer...\n");

let failed = false;

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`❌ [FAILED] ${message}`);
    failed = true;
  } else {
    console.log(`   ✅ [PASSED] ${message}`);
  }
}

let trackCounter = 0;
function makeCategory(name: string, trackCount: number, confidence = 0.9): PlaylistCategory {
  const trackIds: SpotifyTrackId[] = [];
  for (let i = 0; i < trackCount; i++) {
    trackCounter += 1;
    trackIds.push(`track_${trackCounter}` as SpotifyTrackId);
  }
  return {
    id: `cat_${name.replace(/\s+/g, "_").toLowerCase()}` as CategoryId,
    name,
    description: `${name} description`,
    trackIds,
    strategy: "mood",
    confidence,
    color: null,
    isConfirmed: false,
    exportedPlaylistId: null,
  };
}

function allTrackIds(categories: readonly PlaylistCategory[]): Set<string> {
  const set = new Set<string>();
  for (const cat of categories) {
    for (const tid of cat.trackIds) {
      set.add(tid as string);
    }
  }
  return set;
}

/* ── Test Case A: hard cap + zero track loss ── */
console.log("Test Case A: deterministic cap enforcement");
const fragmented: PlaylistCategory[] = [];
for (let i = 0; i < 30; i++) {
  fragmented.push(makeCategory(`Genre Cluster ${i}`, 5 + (i % 7)));
}
const inputIds = allTrackIds(fragmented);
const capped = deterministicConsolidate(fragmented, 10);
assert(capped.length === 10, `30 categories capped to 10 (got ${capped.length})`);
const outputIds = allTrackIds(capped);
assert(
  outputIds.size === inputIds.size && [...inputIds].every((id) => outputIds.has(id)),
  "every input track id survives consolidation"
);
assert(
  deterministicConsolidate(fragmented.slice(0, 4), 10).length === 4,
  "under-cap input is returned unchanged"
);

/* ── Test Case B: name-similar fragments land in the right seed ── */
console.log("\nTest Case B: name-similarity merging");
const lofiSeed = makeCategory("Lo-fi Chill Beats", 40);
const rockSeed = makeCategory("Classic Rock Anthems", 35);
const lofiFragment = makeCategory("Chill Lo-fi Study", 3);
const merged = deterministicConsolidate([lofiSeed, rockSeed, lofiFragment], 2);
const mergedLofi = merged.find((cat) => cat.id === lofiSeed.id);
assert(merged.length === 2, "3 categories merged down to 2");
assert(
  mergedLofi !== undefined && lofiFragment.trackIds.every((tid) => mergedLofi.trackIds.includes(tid)),
  "lo-fi fragment merged into the lo-fi seed, not the rock seed"
);

/* ── Test Case C: plan parsing ── */
console.log("\nTest Case C: consolidation plan parsing");
const validKeys = new Set(["k1", "k2", "k3", "k4"]);
const goodPlan = parseConsolidationPlan(
  JSON.stringify({
    playlists: [
      { name: "Merged A", description: "d", accentColor: "#1DB954", sourceKeys: ["k1", "k2", "k999"] },
      { name: "Merged B", description: "d", sourceKeys: ["k3", "k4", "k1"] },
    ],
  }),
  validKeys
);
assert(goodPlan !== null, "valid plan parses");
assert(
  goodPlan !== null && goodPlan.playlists[0]?.sourceKeys.length === 2,
  "invented key k999 is dropped from sourceKeys"
);
assert(
  goodPlan !== null && goodPlan.playlists[1]?.sourceKeys.length === 2,
  "duplicate key k1 is dropped from the second playlist"
);
assert(parseConsolidationPlan("not json at all", validKeys) === null, "malformed JSON rejected");
assert(
  parseConsolidationPlan(
    JSON.stringify({ playlists: [{ name: "Tiny", description: "", sourceKeys: ["k1"] }] }),
    validKeys
  ) === null,
  "plan placing fewer than half the keys rejected"
);

/* ── Test Case D: plan application ── */
console.log("\nTest Case D: plan application");
const catA = makeCategory("Synthwave Nights", 10);
const catB = makeCategory("Retro Synth Pop", 8);
const catC = makeCategory("Acoustic Morning", 12);
const catD = makeCategory("Synthwave Drive", 4);
const byKey = new Map<string, PlaylistCategory>([
  ["k1", catA],
  ["k2", catB],
  ["k3", catC],
  ["k4", catD],
]);
const plan = parseConsolidationPlan(
  JSON.stringify({
    playlists: [
      { name: "Synth Collection", description: "All synth", accentColor: "#8E44AD", sourceKeys: ["k1", "k2"] },
      { name: "Acoustic Morning", description: "Calm starts", sourceKeys: ["k3"] },
    ],
  }),
  new Set(byKey.keys())
);
assert(plan !== null, "application-test plan parses");
if (plan !== null) {
  const applied = applyConsolidationPlan(plan, byKey, 2);
  assert(applied.length === 2, `plan applied to 2 final playlists (got ${applied.length})`);
  const synth = applied.find((cat) => cat.name === "Synth Collection");
  assert(
    synth !== undefined && synth.trackIds.length === catA.trackIds.length + catB.trackIds.length + catD.trackIds.length,
    "unplaced 'Synthwave Drive' (k4) absorbed into the name-similar synth playlist"
  );
  const appliedIds = allTrackIds(applied);
  const expectedIds = allTrackIds([catA, catB, catC, catD]);
  assert(
    appliedIds.size === expectedIds.size,
    "no track ids lost while applying the plan"
  );
  assert(synth !== undefined && synth.color === "#8E44AD", "accent color carried through");
}

console.log("");
if (failed) {
  console.error("❌ Consolidation verification FAILED.");
  process.exit(1);
} else {
  console.log("🎉 All consolidation verification checks PASSED.");
}
