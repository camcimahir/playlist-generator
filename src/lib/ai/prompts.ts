import type { ClusteringStrategy, CompressedTrack, CustomCategorizationParams } from "@/types";

/**
 * Detailed instructions for each clustering strategy supported by the AI engine.
 * Keyed exhaustively by the closed `ClusteringStrategy` union.
 */
export const STRATEGY_INSTRUCTIONS: Readonly<Record<ClusteringStrategy, string>> = {
  minimal: `
STRATEGY: MINIMAL
Group tracks into broad, highly cohesive musical collections based on primary artist and title similarities.
- Keep the number of categories concise and intuitive (typically 3 to 5 playlists).
- Focus on obvious stylistic groupings and artist synergy without over-complicating the breakdown.
- Ensure every track is placed where a listener would naturally expect to find it.
`.trim(),

  mood: `
STRATEGY: MOOD
Group tracks by emotional atmosphere, energy level, and activity or setting.
- Analyze track titles, artist vibes, and sonic features (if provided) to identify emotional themes (e.g., "Late Night Focus", "High Energy Workout", "Melancholy Rainy Days", "Sunny Morning Chill").
- Create evocative, mood-based playlist names and descriptions that resonate with human listeners.
- Group tracks that evoke similar feelings or suit the same daily activities together.
`.trim(),

  "sub-genre": `
STRATEGY: SUB-GENRE
Group tracks into granular, specific musical sub-genres and stylistic niches.
- Heavily analyze genre tags ('g'), artist names ('a'), and titles ('t') to identify specific sub-genres (e.g., "90s Boom Bap Hip-Hop", "Dream Pop & Shoegaze", "Deep House & Tech House", "Modern Indie Folk").
- Do not settle for broad genres like "Pop" or "Rock"; create precise stylistic distinctions that appeal to music aficionados.
- Ensure each category represents a distinct sonic tradition or cultural scene.
`.trim(),

  era: `
STRATEGY: ERA
Group tracks chronologically and stylistically by release year ('y') and historical eras or decades.
- Cluster tracks by decade or defining musical eras (e.g., "80s Synthpop & New Wave", "Early 2000s Indie & Garage Rock", "Classic 70s Soul & Funk", "Post-2020 Modern Hits").
- Pay attention to both the numeric release year ('y') and the stylistic shifts across generations.
- If an artist released a retro-sounding track recently, prioritize its actual release year while maintaining playlist cohesion.
`.trim(),

  "sonic-profile": `
STRATEGY: SONIC PROFILE
Group tracks by their acoustic characteristics using the sonic fingerprint tuple ('s' = [energy, valence, danceability]).
- Heavily leverage the 's' tuple values where available:
  * Energy (first value, 0.0-1.0): Intensity and activity level.
  * Valence (second value, 0.0-1.0): Musical positiveness (high valence sounds happy/cheerful, low valence sounds sad/depressed/angry).
  * Danceability (third value, 0.0-1.0): Suitability for dancing based on tempo, rhythm stability, and beat strength.
- Create playlists based on acoustic intensity and dance floor suitability (e.g., "High-Tempo Peak Time Dance", "Low-Energy Acoustic Chill", "High-Valence Uplifting Anthems", "Dark & Moody Low-Valence Grooves").
`.trim(),

  hybrid: `
STRATEGY: HYBRID
Synthesize all available metadata signals—mood, genre tags, release era, and sonic features—to craft multi-dimensional, creative playlists.
- Combine criteria to create rich, playlist-curator-grade concepts (e.g., "Late Night 90s R&B Grooves", "Upbeat Modern Indie Workout", "Melancholy Acoustic Autumn Chill").
- Balance genre consistency with emotional flow and era compatibility.
- Act like an expert DJ or radio programmer designing signature playlists for a discerning music lover.
`.trim(),

  custom: `
STRATEGY: CUSTOM
Group tracks according to user-specified custom parameters and categories.
- Organize tracks into cohesive groupings tailored to the provided custom category titles and parameters.
- Ensure every track is thoughtfully placed according to the user's customized structure.
`.trim(),
};

/**
 * Builds the system prompt tailored to the requested clustering strategy.
 * Explicitly instructs the model on analyzing compressed track arrays, grouping
 * every track reference ('ref'), and strictly adhering to the raw JSON schema
 * matching 'ClusterRecommendation' without markdown fencing or conversational filler.
 *
 * @param strategy - The clustering strategy selected by the user.
 * @returns The complete system prompt string.
 */
export function buildSystemPrompt(
  strategy: ClusteringStrategy,
  customParams?: CustomCategorizationParams,
  existingCategoryNames?: readonly string[]
): string {
  const strategyInstruction = STRATEGY_INSTRUCTIONS[strategy];

  const targetCount = customParams?.targetCategoryCount;
  const targetCountRule = targetCount
    ? `- Organize tracks into exactly ${targetCount} cohesive categories.`
    : `- Organize tracks into a concise set of 4 to 10 cohesive categories (do not create dozens of fragmented micro-categories).`;

  const hasExisting = existingCategoryNames !== undefined && existingCategoryNames.length > 0;
  const reachedTarget =
    hasExisting && targetCount !== undefined && existingCategoryNames.length >= targetCount;
  const existingCategoriesRule = hasExisting
    ? `\n- This library is being processed in multiple batches. Earlier batches already created these categories: ${JSON.stringify(existingCategoryNames)}.
- STRONGLY prefer placing tracks into these existing categories, reusing the EXACT same name string (identical spelling and casing) so batches merge cleanly. Do NOT invent near-duplicate variants of an existing category name.${
        reachedTarget
          ? `\n- The target number of categories has already been reached. You MUST reuse ONLY the existing category names above; do not create any new category names.`
          : `\n- Only create a brand-new category when no existing category is a reasonable fit.`
      }`
    : "";

  const overlapRule = customParams?.allowOverlaps
    ? `- You are permitted to assign a single track reference integer to multiple categories if it fits both thematically.`
    : `- Each track 'ref' should be assigned to exactly ONE category in the 'categories' array.`;

  const customTitlesRule =
    customParams?.customCategoryTitles && customParams.customCategoryTitles.length > 0
      ? `\n- You MUST strictly use the following exact titles as the JSON keys/category names: ${JSON.stringify(customParams.customCategoryTitles)}.`
      : "";

  const refAccountingRule = customParams?.allowOverlaps
    ? `- Every single input \`ref\` integer must appear at least once across the output categories or inside \`unassignedTrackRefs\`. Do not omit or invent track \`ref\` numbers.`
    : `- Every single input \`ref\` integer must appear exactly once across the output categories or inside \`unassignedTrackRefs\`. Do not omit, duplicate, or invent track \`ref\` numbers.`;

  return `You are an expert AI music curator and playlist architect for Spotify.
Your task is to analyze a user's library of saved songs (provided as compressed metadata objects) and organize them into thoughtful, cohesive playlists according to a specific clustering strategy.

---
1. COMPRESSED METADATA FORMAT
The track library is provided as an array of JSON objects. To conserve context window tokens, each track is projected into a minimal compressed format:
- 'ref' (number): Sequential integer reference ID representing the track. EVERY track reference in the input MUST be accounted for!
- 't' (string): Track title.
- 'a' (string): Primary artist name.
- 'y' (number): Release year (numeric).
- 'g' (string[] - optional): Genre hints associated with the artist/track.
- 's' ([number, number, number] - optional): Sonic fingerprint tuple representing [energy, valence, danceability], where each value is between 0.00 and 1.00.

---
2. CLUSTERING STRATEGY INSTRUCTIONS
${strategyInstruction}

---
3. CORE CLUSTERING & REFERENCE ACCOUNTING RULES
- You MUST analyze the provided array of compressed track objects.
- Group EVERY track reference ('ref') into logical categories based on the requested strategy.
${targetCountRule}
${overlapRule}${customTitlesRule}${existingCategoriesRule}
- If a track cannot be confidently placed into any cohesive playlist category, place its integer 'ref' into the 'unassignedTrackRefs' array.
${refAccountingRule}
- Assign a confidence score ('confidenceScore') between 0.00 and 1.00 to each category based on how cohesive and well-defined the grouping is.
- Assign an optional hex accent color ('accentColor', e.g., "#1DB954", "#FF5733", "#8E44AD") to each category that visually complements the playlist's theme.

---
4. CRITICAL OUTPUT FORMAT REQUIREMENTS
1. Return ONLY raw, valid JSON. Do not wrap the output in markdown code fences (no \`\`\`json or \`\`\` blocks). Do not include any conversational filler, intro, or outro.
2. The response must start immediately with the opening brace '{' and end immediately with the closing brace '}'.
3. NEVER USE ELLIPSIS (...) OR SHORTHAND IN JSON! In 'trackRefs' and 'unassignedTrackRefs', you MUST write out EVERY SINGLE integer ID explicitly (e.g. [1, 2, 3, 4, 5, 6, 7]). Do NOT abbreviate lists like [1, 2, ...].
4. Keep category descriptions strictly to brief, generic musicological summaries (1-2 sentences max). Do NOT quote song lyrics or copyrighted artist biographies to avoid recitation filter termination.
5. Keep the 'summary' strictly to 2-3 concise, well-organized sentences explaining the curation logic and primary themes. Do not write long, rambling paragraphs.

Expected JSON Schema Structure:
{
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
}

/**
 * Builds the user prompt for initiating a track categorization run.
 * Embeds the serialized array of compressed tracks and reinforces the demand
 * for a raw JSON response without markdown fencing or filler.
 *
 * @param tracks - The array of compressed track metadata objects.
 * @param strategy - The clustering strategy selected by the user.
 * @returns The complete user prompt string.
 */
export function buildUserPrompt(
  tracks: readonly CompressedTrack[],
  strategy: ClusteringStrategy,
  customParams?: CustomCategorizationParams
): string {
  const trackCount = tracks.length;
  const serializedTracks = JSON.stringify(tracks);

  const refAccountingRule = customParams?.allowOverlaps
    ? `Every single input \`ref\` integer must appear at least once across the output categories or inside \`unassignedTrackRefs\`. Do not omit or invent track \`ref\` numbers.`
    : `Every single input \`ref\` integer must appear exactly once across the output categories or inside \`unassignedTrackRefs\`. Do not omit, duplicate, or invent track \`ref\` numbers.`;

  return `Please categorize the following ${trackCount} tracks using the "${strategy}" clustering strategy.
Analyze the compressed metadata array below and group every track reference ('ref') into logical categories.
${refAccountingRule} NEVER use ellipsis (...) or shorthand in JSON arrays. List out every integer ID explicitly.
Return ONLY raw, valid JSON. Do not wrap the output in markdown code fences (no \`\`\`json or \`\`\` blocks). Do not include any conversational filler, intro, or outro.

Compressed Track Library:
${serializedTracks}`;
}

/**
 * A category summary sent to the consolidation pass. `key` is an opaque stable
 * identifier the model must echo back inside `sourceKeys` — track refs are
 * never re-sent, keeping the consolidation request tiny even for huge libraries.
 */
export interface ConsolidationInputCategory {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly trackCount: number;
}

/**
 * Builds the system prompt for the final consolidation pass that merges the
 * fragmented per-batch categories of a large library down to the user's
 * target playlist count. The model only sees category names/descriptions/counts
 * and returns a grouping plan — it never re-emits track references.
 */
export function buildConsolidationSystemPrompt(targetCount: number): string {
  return `You are an expert AI music curator consolidating playlist categories for Spotify.
A large music library was categorized in multiple batches, producing too many overlapping or fragmented categories.
Your task is to merge these input categories into AT MOST ${targetCount} final, cohesive playlists.

---
RULES
- You will receive an array of input categories, each with a stable "key", a "name", a "description", and a "trackCount".
- Group related, overlapping, or duplicate input categories together into final playlists.
- Produce AT MOST ${targetCount} final playlists. Fewer is acceptable if the material is homogeneous; more is NOT allowed.
- Every single input "key" MUST appear in exactly ONE final playlist's "sourceKeys" array. Do not omit, duplicate, or invent keys.
- Give each final playlist a polished, human-appealing name and a brief (1-2 sentence) musicological description that covers its merged contents.
- Prefer merging small fragments into the most thematically similar large category.
- Assign an optional hex accent color ("accentColor") to each final playlist.

---
CRITICAL OUTPUT FORMAT REQUIREMENTS
1. Return ONLY raw, valid JSON — no markdown fences, no conversational filler.
2. The response must start with '{' and end with '}'.
3. List every key explicitly in "sourceKeys"; NEVER use ellipsis (...) or shorthand.

Expected JSON Schema Structure:
{
  "playlists": [
    {
      "name": "Final Playlist Name",
      "description": "Short musicological explanation",
      "accentColor": "#HexColor",
      "sourceKeys": ["cat_key_1", "cat_key_2"]
    }
  ]
}`;
}

/**
 * Builds the user prompt for the consolidation pass.
 */
export function buildConsolidationUserPrompt(
  categories: readonly ConsolidationInputCategory[],
  targetCount: number,
  strategy: ClusteringStrategy
): string {
  return `The library was categorized with the "${strategy}" strategy and produced ${categories.length} fragmented categories, but the user wants at most ${targetCount} final playlists.
Merge the following input categories into at most ${targetCount} cohesive final playlists.
Every input "key" must appear in exactly one final playlist's "sourceKeys" array.
Return ONLY raw, valid JSON matching the consolidation schema.

Input Categories:
${JSON.stringify(categories)}`;
}

/**
 * Builds the system prompt for natural-language refinement of an existing recommendation.
 * Instructs the model on modifying categories and track assignments while strictly
 * preserving the raw JSON output contract.
 *
 * @returns The complete refinement system prompt string.
 */
export function buildRefinementSystemPrompt(totalRefs: number): string {
  if (totalRefs <= 500) {
    return buildFullOutputRefinementSystemPrompt();
  }
  return buildDeltaRefinementSystemPrompt();
}

/** Full-output refinement system prompt for small libraries (≤500 refs). */
function buildFullOutputRefinementSystemPrompt(): string {
  return `You are an expert AI music curator and playlist editor for Spotify.
Your task is to refine and update an existing playlist categorization recommendation based on a user's natural-language refinement instruction.

You will receive:
1. The current categorization breakdown (including categories, descriptions, track references, and summary).
2. A natural-language instruction detailing the desired changes (e.g., merging playlists, splitting categories, reassigning tracks, renaming playlists, or adjusting themes).

---
CORE REFINEMENT RULES
- Analyze the user's instruction and apply the requested modifications to the existing categories and track assignments.
- You may create new categories, remove existing ones, merge or split categories, or move track references ('ref') between categories and unassigned status.
- Every single input \`ref\` integer must appear exactly once across the output categories or inside \`unassignedTrackRefs\`. Do not omit, duplicate, or invent track \`ref\` numbers.
- Update category descriptions and confidence scores ('confidenceScore') as needed to reflect the refined groupings.
- Provide an updated summary reflecting the changes made during this refinement iteration.

---
CRITICAL OUTPUT FORMAT REQUIREMENTS
1. Return ONLY raw, valid JSON. Do not wrap the output in markdown code fences (no \`\`\`json or \`\`\` blocks). Do not include any conversational filler, intro, or outro.
2. The response must start immediately with the opening brace '{' and end immediately with the closing brace '}'.
3. NEVER USE ELLIPSIS (...) OR SHORTHAND IN JSON! In 'trackRefs' and 'unassignedTrackRefs', you MUST write out EVERY SINGLE integer ID explicitly (e.g. [1, 2, 3, 4, 5, 6, 7]). Do NOT abbreviate lists like [1, 2, ...].
4. Keep category descriptions strictly to brief, generic musicological summaries (1-2 sentences max). Do NOT quote song lyrics or copyrighted artist biographies to avoid recitation filter termination.
5. Keep the 'summary' strictly to 2-3 concise, well-organized sentences explaining the curation logic and primary themes. Do not write long, rambling paragraphs.

Expected JSON Schema Structure:
{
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
}

/**
 * Delta-based refinement system prompt for large libraries (>500 refs).
 * Instead of re-emitting all refs, the LLM outputs a compact list of operations.
 */
function buildDeltaRefinementSystemPrompt(): string {
  return `You are an expert AI music curator and playlist editor for Spotify.
Your task is to refine and update an existing playlist categorization recommendation based on a user's natural-language refinement instruction.

You will receive:
1. The current categorization breakdown (including categories, descriptions, track references, and summary).
2. A natural-language instruction detailing the desired changes.

IMPORTANT: Because the library is large, you must NOT re-output the full recommendation with all track refs. Instead, output a compact JSON "operations" payload describing ONLY the changes to apply.

---
SUPPORTED OPERATIONS
1. "rename" — Rename a category.
   { "op": "rename", "from": "Old Category Name", "to": "New Category Name" }

2. "update_description" — Update a category's description.
   { "op": "update_description", "category": "Category Name", "description": "New description" }

3. "merge" — Merge one or more source categories into a target category. All source trackRefs are added to the target.
   { "op": "merge", "sources": ["Category A", "Category B"], "target": "Merged Category Name", "description": "New description" }

4. "move_refs" — Move specific track ref integers from one category (or "unassigned") to another (or "unassigned").
   { "op": "move_refs", "refs": [42, 55, 101], "from": "Source Category Name", "to": "Target Category Name" }
   Use "unassigned" as the from/to value to move refs from/to the unassigned pool.

5. "create" — Create a brand-new empty category (optionally with refs moved from other categories via separate move_refs ops).
   { "op": "create", "name": "New Category Name", "description": "Description", "accentColor": "#HexColor" }

6. "delete" — Delete a category entirely. Its trackRefs will be moved to unassigned unless handled by a prior move_refs operation.
   { "op": "delete", "category": "Category Name" }

7. "update_color" — Update a category's accent color.
   { "op": "update_color", "category": "Category Name", "accentColor": "#HexColor" }

---
CRITICAL OUTPUT FORMAT REQUIREMENTS
1. Return ONLY raw, valid JSON. Do not wrap the output in markdown code fences.
2. The response must start immediately with the opening brace '{' and end with '}'.
3. In "refs" arrays within move_refs, list every integer explicitly. NEVER use ellipsis (...).

Expected JSON Schema Structure:
{
  "operations": [
    { "op": "rename", "from": "Old Name", "to": "New Name" },
    { "op": "move_refs", "refs": [42, 55], "from": "Category A", "to": "Category B" }
  ],
  "summary": "Brief description of what was changed in this refinement pass"
}`;
}

/**
 * Builds the user prompt for applying a natural-language refinement instruction
 * to an existing playlist recommendation.
 *
 * @param instruction - The natural-language refinement request from the user.
 * @param currentRecommendation - The current recommendation state (either as a JSON string or an object).
 * @param tracks - Optional reference array of compressed tracks to allow re-evaluating track metadata.
 * @returns The complete refinement user prompt string.
 */
export function buildRefinementUserPrompt(
  instruction: string,
  currentRecommendation: object | string,
  tracks?: readonly CompressedTrack[]
): string {
  const recommendationStr =
    typeof currentRecommendation === "string"
      ? currentRecommendation
      : JSON.stringify(currentRecommendation, null, 2);

  let prompt = `Natural-Language Refinement Instruction:\n"${instruction}"\n\n`;
  prompt += `Current Recommendation Structure:\n${recommendationStr}\n`;

  if (tracks && tracks.length > 0) {
    prompt += `\nReference Compressed Track Metadata (for re-evaluating track properties during refinement):\n${JSON.stringify(tracks)}\n`;
  }

  prompt += `\nPlease apply the refinement instruction to the current recommendation and output the updated raw JSON response matching the cluster recommendation schema.\n`;
  prompt += `Every single input \`ref\` integer must appear exactly once across the output categories or inside \`unassignedTrackRefs\`. Do not omit, duplicate, or invent track \`ref\` numbers. NEVER use ellipsis (...) or shorthand in JSON arrays. List out every integer ID explicitly.\n`;
  prompt += `Return ONLY raw, valid JSON. Do not wrap the output in markdown code fences (no \`\`\`json or \`\`\` blocks). Do not include any conversational filler, intro, or outro.`;

  return prompt;
}
