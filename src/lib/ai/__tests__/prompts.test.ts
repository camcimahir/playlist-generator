/**
 * Standalone Physical Verification Script for AI Prompt Engineering & Guardrails.
 *
 * Inspects generated prompt layouts across all clustering strategies and verifies
 * strict adherence to architectural guardrails:
 * 1. No Markdown Fencing
 * 2. Strict Reference (ref) Accounting
 * 3. Strict Output Schema
 *
 * Run with: npm run test:prompts  or  npx tsx src/lib/ai/__tests__/prompts.test.ts
 */
import {
  buildRefinementSystemPrompt,
  buildRefinementUserPrompt,
  buildSystemPrompt,
  buildUserPrompt,
  STRATEGY_INSTRUCTIONS,
} from "../prompts";
import type {
  ClusteringStrategy,
  CompressedTrack,
} from "../../../types";

console.log("🚀 Initiating Physical Verification of AI Prompt Templates & Guardrails...\n");

const STRATEGIES: readonly ClusteringStrategy[] = [
  "minimal",
  "mood",
  "sub-genre",
  "era",
  "sonic-profile",
  "hybrid",
];

const GUARDRAIL_1_NO_MARKDOWN =
  "Return ONLY raw, valid JSON. Do not wrap the output in markdown code fences (no ```json or ``` blocks). Do not include any conversational filler, intro, or outro.";

const GUARDRAIL_2_REF_ACCOUNTING =
  "Every single input `ref` integer must appear exactly once across the output categories or inside `unassignedTrackRefs`. Do not omit, duplicate, or invent track `ref` numbers.";

const GUARDRAIL_3_SCHEMA_SNIPPET = `{
  "categories": [
    {
      "name": "Category Name",
      "description": "Short musicological explanation",
      "trackRefs": [1, 2, 3],
      "confidenceScore": 0.95,
      "accentColor": "#HexColor"
    }
  ],
  "unassignedTrackRefs": [],
  "summary": "Concise 2-3 sentence executive summary of curation logic and key themes"
}`;

const mockCompressedTracks: readonly CompressedTrack[] = [
  { ref: 1, t: "Bohemian Rhapsody", a: "Queen", y: 1975, g: ["classic rock", "glam rock"] },
  { ref: 2, t: "Stairway to Heaven", a: "Led Zeppelin", y: 1971, g: ["classic rock", "hard rock"] },
  { ref: 3, t: "Blinding Lights", a: "The Weeknd", y: 2019, s: [0.73, 0.33, 0.51] },
];

let failed = false;

function assertContains(promptName: string, content: string, expectedSubstr: string, guardrailName: string): void {
  if (!content.includes(expectedSubstr)) {
    console.error(`❌ [FAIL] ${promptName} does not contain required ${guardrailName}!`);
    console.error(`   Missing substring: "${expectedSubstr}"`);
    failed = true;
  } else {
    console.log(`   ✅ Verified ${guardrailName} in ${promptName}`);
  }
}

// --- STEP 1: Verify System Prompts Across All Strategies ---
console.log("🧪 Step 1: Inspecting & Verifying System Prompts for all strategies...");

for (const strategy of STRATEGIES) {
  console.log(`\n--- Inspecting Strategy: [${strategy.toUpperCase()}] ---`);
  const sysPrompt = buildSystemPrompt(strategy);

  // Verify strategy instruction inclusion
  const expectedInstruction = STRATEGY_INSTRUCTIONS[strategy];
  if (!sysPrompt.includes(expectedInstruction)) {
    console.error(`❌ [FAIL] buildSystemPrompt(${strategy}) is missing STRATEGY_INSTRUCTIONS[${strategy}]`);
    failed = true;
  } else {
    console.log(`   ✅ Verified strategy instruction block for "${strategy}"`);
  }

  // Verify Guardrail 1 (No Markdown Fencing)
  assertContains(`buildSystemPrompt(${strategy})`, sysPrompt, GUARDRAIL_1_NO_MARKDOWN, "Guardrail 1 (No Markdown Fencing)");

  // Verify Guardrail 2 (Strict Ref Accounting)
  assertContains(`buildSystemPrompt(${strategy})`, sysPrompt, GUARDRAIL_2_REF_ACCOUNTING, "Guardrail 2 (Strict Ref Accounting)");

  // Verify Guardrail 3 (Strict Output Schema)
  assertContains(`buildSystemPrompt(${strategy})`, sysPrompt, GUARDRAIL_3_SCHEMA_SNIPPET, "Guardrail 3 (Strict Output Schema)");

  // Inspect layout for one strategy (e.g., mood) as a representative sample
  if (strategy === "mood") {
    console.log("\n📋 Representative System Prompt Layout (Mood Strategy Preview):");
    console.log("--------------------------------------------------------------------------------");
    console.log(sysPrompt);
    console.log("--------------------------------------------------------------------------------\n");
  }
}

// --- STEP 2: Verify User Prompts ---
console.log("\n🧪 Step 2: Inspecting & Verifying User Prompts...");
for (const strategy of STRATEGIES) {
  const userPrompt = buildUserPrompt(mockCompressedTracks, strategy);
  
  assertContains(`buildUserPrompt(..., ${strategy})`, userPrompt, GUARDRAIL_1_NO_MARKDOWN, "Guardrail 1 (No Markdown Fencing)");
  assertContains(`buildUserPrompt(..., ${strategy})`, userPrompt, GUARDRAIL_2_REF_ACCOUNTING, "Guardrail 2 (Strict Ref Accounting)");

  // Verify serialized tracks are embedded
  const serialized = JSON.stringify(mockCompressedTracks);
  if (!userPrompt.includes(serialized)) {
    console.error(`❌ [FAIL] buildUserPrompt(..., ${strategy}) failed to embed serialized track library!`);
    failed = true;
  } else {
    console.log(`   ✅ Verified embedded track library payload in buildUserPrompt(..., ${strategy})`);
  }
}

// Inspect representative user prompt layout
console.log("\n📋 Representative User Prompt Layout (Sub-Genre Strategy Preview):");
console.log("--------------------------------------------------------------------------------");
console.log(buildUserPrompt(mockCompressedTracks, "sub-genre"));
console.log("--------------------------------------------------------------------------------\n");

// --- STEP 3: Verify Refinement System & User Prompts ---
console.log("🧪 Step 3: Inspecting & Verifying Refinement Prompts...");

const refSysPrompt = buildRefinementSystemPrompt(3);
assertContains("buildRefinementSystemPrompt(3)", refSysPrompt, GUARDRAIL_1_NO_MARKDOWN, "Guardrail 1 (No Markdown Fencing)");
assertContains("buildRefinementSystemPrompt(3)", refSysPrompt, GUARDRAIL_2_REF_ACCOUNTING, "Guardrail 2 (Strict Ref Accounting)");
assertContains("buildRefinementSystemPrompt(3)", refSysPrompt, GUARDRAIL_3_SCHEMA_SNIPPET, "Guardrail 3 (Strict Output Schema)");

const deltaSysPrompt = buildRefinementSystemPrompt(1000);
assertContains("buildRefinementSystemPrompt(1000)", deltaSysPrompt, "SUPPORTED OPERATIONS", "Delta Protocol Supported Operations");
assertContains("buildRefinementSystemPrompt(1000)", deltaSysPrompt, '"operations": [', "Delta Protocol Operations Schema");


const mockRecommendation = {
  categories: [
    {
      name: "70s Rock Classics",
      description: "Iconic rock anthems from the 1970s",
      trackRefs: [1, 2],
      confidenceScore: 0.98,
      accentColor: "#E74C3C",
    },
  ],
  unassignedTrackRefs: [3],
  summary: "Initial grouping separated 70s rock from modern synthpop/R&B.",
};

const refInstruction = "Please create a new category for modern tracks and put ref 3 into it.";
const refUserPrompt = buildRefinementUserPrompt(refInstruction, mockRecommendation, mockCompressedTracks);

assertContains("buildRefinementUserPrompt(...)", refUserPrompt, GUARDRAIL_1_NO_MARKDOWN, "Guardrail 1 (No Markdown Fencing)");
assertContains("buildRefinementUserPrompt(...)", refUserPrompt, GUARDRAIL_2_REF_ACCOUNTING, "Guardrail 2 (Strict Ref Accounting)");

if (!refUserPrompt.includes(refInstruction)) {
  console.error("❌ [FAIL] buildRefinementUserPrompt failed to embed natural language instruction!");
  failed = true;
} else {
  console.log("   ✅ Verified embedded natural-language instruction in buildRefinementUserPrompt");
}

if (!refUserPrompt.includes("70s Rock Classics")) {
  console.error("❌ [FAIL] buildRefinementUserPrompt failed to embed current recommendation structure!");
  failed = true;
} else {
  console.log("   ✅ Verified embedded current recommendation structure in buildRefinementUserPrompt");
}

console.log("\n📋 Representative Refinement User Prompt Layout:");
console.log("--------------------------------------------------------------------------------");
console.log(refUserPrompt);
console.log("--------------------------------------------------------------------------------\n");

// --- STEP 4: Verify Strict Exclusion Mode vs High Recall Mode ---
console.log("🧪 Step 4: Inspecting & Verifying Strict Exclusion Mode (strictMode: true vs false)...");

const strictSys = buildSystemPrompt("mood", { strictMode: true });
const recallSys = buildSystemPrompt("mood", { strictMode: false });

assertContains("buildSystemPrompt(mood, { strictMode: true })", strictSys, "uncompromisingly strict, highly conservative music archivist", "Strict Archivist Persona");
assertContains("buildSystemPrompt(mood, { strictMode: true })", strictSys, "at least 90% certainty, you MUST REJECT IT", "90% Certainty Rule");

assertContains("buildSystemPrompt(mood, { strictMode: false })", recallSys, "comprehensive library distributor. Your goal is high recall", "High Recall Persona");
assertContains("buildSystemPrompt(mood, { strictMode: false })", recallSys, "place it in the closest matching category instead of leaving it unassigned", "Forced Distribution Rule");

const strictUser = buildUserPrompt(mockCompressedTracks, "mood", { strictMode: true });
const recallUser = buildUserPrompt(mockCompressedTracks, "mood", { strictMode: false });

assertContains("buildUserPrompt(..., { strictMode: true })", strictUser, "with extreme selectivity and precision", "Strict Selectivity User Prompt Rule");
assertContains("buildUserPrompt(..., { strictMode: false })", recallUser, "with the goal of high recall", "High Recall User Prompt Rule");

const strictRefSys = buildRefinementSystemPrompt(3, true);
const recallRefSys = buildRefinementSystemPrompt(3, false);

assertContains("buildRefinementSystemPrompt(3, true)", strictRefSys, "any track that does not match a category with at least 90% certainty must be left unassigned", "Strict Refinement System Rule");
assertContains("buildRefinementSystemPrompt(3, false)", recallRefSys, "comprehensive library distributor. Your goal is high recall", "High Recall Refinement System Rule");

const strictRefUser = buildRefinementUserPrompt(refInstruction, mockRecommendation, mockCompressedTracks, true);
const recallRefUser = buildRefinementUserPrompt(refInstruction, mockRecommendation, mockCompressedTracks, false);

assertContains("buildRefinementUserPrompt(..., true)", strictRefUser, "only place tracks into categories if they match with at least 90% certainty", "Strict Refinement User Rule");
assertContains("buildRefinementUserPrompt(..., false)", recallRefUser, "Your goal is high recall", "High Recall Refinement User Rule");

if (failed) {
  console.error("❌ Physical verification failed: One or more guardrails were violated.");
  process.exit(1);
} else {
  console.log("✨ All 4 Critical Guardrails & Layout Inspections Passed Successfully!");
}

