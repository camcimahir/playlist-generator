/**
 * Category consolidation for multi-batch categorization runs.
 *
 * Large libraries are categorized in independent LLM batches; even with
 * cross-batch name seeding, the merged result can exceed the user's target
 * playlist count. This module enforces the cap:
 *
 *   1. `parseConsolidationPlan` validates the LLM consolidation response
 *      (a grouping plan over category keys — no track refs involved).
 *   2. `applyConsolidationPlan` maps the plan back onto real categories,
 *      merging track lists and deterministically absorbing any keys the
 *      model forgot to place.
 *   3. `deterministicConsolidate` is the no-LLM fallback: keeps the largest
 *      `targetCount` categories as seeds and merges the rest into the most
 *      name-similar seed.
 */
import type { CategoryId, PlaylistCategory, SpotifyTrackId } from "@/types";

/** Words ignored when comparing category names for similarity. */
const NAME_STOPWORDS: ReadonlySet<string> = new Set([
  "the", "and", "for", "with", "mix", "music", "songs", "tracks", "playlist", "vibes",
]);

function nameTokens(name: string): ReadonlySet<string> {
  return new Set(
    name
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((token) => token.length > 2 && !NAME_STOPWORDS.has(token))
  );
}

/** Overlap coefficient between two token sets: |A ∩ B| / min(|A|, |B|). */
function nameSimilarity(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) {
    return 0;
  }
  let shared = 0;
  for (const token of a) {
    if (b.has(token)) {
      shared += 1;
    }
  }
  return shared / Math.min(a.size, b.size);
}

function newCategoryId(index: number): CategoryId {
  return `cat_final_${index + 1}_${Math.random().toString(36).substring(2, 9)}` as CategoryId;
}

function mergedConfidence(categories: readonly PlaylistCategory[]): number {
  let weightedSum = 0;
  let totalTracks = 0;
  for (const category of categories) {
    weightedSum += category.confidence * category.trackIds.length;
    totalTracks += category.trackIds.length;
  }
  if (totalTracks === 0) {
    return 0;
  }
  return Number((weightedSum / totalTracks).toFixed(2));
}

function mergedTrackIds(categories: readonly PlaylistCategory[]): readonly SpotifyTrackId[] {
  const seen = new Set<SpotifyTrackId>();
  const result: SpotifyTrackId[] = [];
  for (const category of categories) {
    for (const trackId of category.trackIds) {
      if (!seen.has(trackId)) {
        seen.add(trackId);
        result.push(trackId);
      }
    }
  }
  return result;
}

/* -------------------------------------------------------------------------- */
/*  Deterministic fallback                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Merges `categories` down to at most `targetCount` without any LLM call.
 * The `targetCount` largest categories become seeds; every remaining category
 * is absorbed into the seed with the most similar name (largest seed on ties
 * or zero similarity).
 */
export function deterministicConsolidate(
  categories: readonly PlaylistCategory[],
  targetCount: number
): PlaylistCategory[] {
  const safeTarget = Math.max(1, targetCount);
  if (categories.length <= safeTarget) {
    return Array.from(categories);
  }

  const sorted = [...categories].sort((a, b) => b.trackIds.length - a.trackIds.length);
  const seeds = sorted.slice(0, safeTarget);
  const rest = sorted.slice(safeTarget);

  const seedTokens = seeds.map((seed) => nameTokens(seed.name));
  const absorbed = new Map<number, PlaylistCategory[]>();

  for (const category of rest) {
    const tokens = nameTokens(category.name);
    let bestIndex = 0;
    let bestScore = -1;
    for (let i = 0; i < seeds.length; i++) {
      const score = nameSimilarity(tokens, seedTokens[i] ?? new Set());
      if (score > bestScore) {
        bestScore = score;
        bestIndex = i;
      }
    }
    const bucket = absorbed.get(bestIndex) ?? [];
    bucket.push(category);
    absorbed.set(bestIndex, bucket);
  }

  return seeds.map((seed, index) => {
    const extras = absorbed.get(index) ?? [];
    if (extras.length === 0) {
      return seed;
    }
    const group = [seed, ...extras];
    return {
      ...seed,
      trackIds: mergedTrackIds(group),
      confidence: mergedConfidence(group),
    };
  });
}

/* -------------------------------------------------------------------------- */
/*  LLM consolidation plan parsing & application                               */
/* -------------------------------------------------------------------------- */

/** A validated grouping plan returned by the consolidation LLM pass. */
export interface ConsolidationPlan {
  readonly playlists: readonly {
    readonly name: string;
    readonly description: string;
    readonly accentColor: string | null;
    readonly sourceKeys: readonly string[];
  }[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validates the raw (already fence-stripped) JSON text of a consolidation
 * response. Returns `null` when the payload is unusable so the caller can
 * fall back to `deterministicConsolidate` — consolidation must never fail
 * the whole categorization run.
 */
export function parseConsolidationPlan(
  rawJson: string,
  validKeys: ReadonlySet<string>
): ConsolidationPlan | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return null;
  }

  if (!isRecord(parsed) || !Array.isArray(parsed["playlists"])) {
    return null;
  }

  const seenKeys = new Set<string>();
  const playlists: {
    name: string;
    description: string;
    accentColor: string | null;
    sourceKeys: string[];
  }[] = [];

  for (const entry of parsed["playlists"]) {
    if (!isRecord(entry) || typeof entry["name"] !== "string" || entry["name"].trim().length === 0) {
      return null;
    }
    if (!Array.isArray(entry["sourceKeys"])) {
      return null;
    }
    const sourceKeys: string[] = [];
    for (const key of entry["sourceKeys"]) {
      if (typeof key !== "string") {
        return null;
      }
      // Ignore invented keys and duplicates rather than rejecting the plan;
      // unplaced keys are absorbed deterministically afterwards.
      if (validKeys.has(key) && !seenKeys.has(key)) {
        seenKeys.add(key);
        sourceKeys.push(key);
      }
    }
    playlists.push({
      name: entry["name"].trim(),
      description: typeof entry["description"] === "string" ? entry["description"].trim() : "",
      accentColor:
        typeof entry["accentColor"] === "string" && /^#[0-9a-fA-F]{3,8}$/.test(entry["accentColor"].trim())
          ? entry["accentColor"].trim()
          : null,
      sourceKeys,
    });
  }

  // A usable plan must place at least half of the input categories; otherwise
  // the deterministic fallback will do a better job than a mostly-empty plan.
  if (playlists.length === 0 || seenKeys.size < Math.ceil(validKeys.size / 2)) {
    return null;
  }

  return { playlists };
}

/**
 * Applies a validated consolidation plan to the real categories.
 *
 * - Union-merges track ids per final playlist (order-preserving, deduplicated).
 * - Keys the model failed to place are absorbed into the most name-similar
 *   final playlist so no track is ever dropped by consolidation.
 * - If the model still returned more than `targetCount` playlists, the result
 *   is passed through `deterministicConsolidate` to enforce the hard cap.
 */
export function applyConsolidationPlan(
  plan: ConsolidationPlan,
  categoriesByKey: ReadonlyMap<string, PlaylistCategory>,
  targetCount: number
): PlaylistCategory[] {
  const placedKeys = new Set<string>();
  for (const playlist of plan.playlists) {
    for (const key of playlist.sourceKeys) {
      placedKeys.add(key);
    }
  }

  const finalGroups: { name: string; description: string; accentColor: string | null; members: PlaylistCategory[] }[] =
    plan.playlists
      .map((playlist) => ({
        name: playlist.name,
        description: playlist.description,
        accentColor: playlist.accentColor,
        members: playlist.sourceKeys
          .map((key) => categoriesByKey.get(key))
          .filter((category): category is PlaylistCategory => category !== undefined),
      }))
      .filter((group) => group.members.length > 0);

  if (finalGroups.length === 0) {
    return deterministicConsolidate(Array.from(categoriesByKey.values()), targetCount);
  }

  // Absorb any category the model forgot to place into the most similar group.
  const groupTokens = finalGroups.map((group) => nameTokens(group.name));
  for (const [key, category] of categoriesByKey) {
    if (placedKeys.has(key)) {
      continue;
    }
    const tokens = nameTokens(category.name);
    let bestIndex = 0;
    let bestScore = -1;
    for (let i = 0; i < finalGroups.length; i++) {
      let score = nameSimilarity(tokens, groupTokens[i] ?? new Set());
      // Also compare against member names — the group may have been renamed.
      for (const member of finalGroups[i]?.members ?? []) {
        score = Math.max(score, nameSimilarity(tokens, nameTokens(member.name)));
      }
      if (score > bestScore) {
        bestScore = score;
        bestIndex = i;
      }
    }
    finalGroups[bestIndex]?.members.push(category);
  }

  const consolidated: PlaylistCategory[] = finalGroups.map((group, index) => {
    const first = group.members[0] as PlaylistCategory;
    return {
      id: newCategoryId(index),
      name: group.name,
      description: group.description.length > 0 ? group.description : first.description,
      trackIds: mergedTrackIds(group.members),
      strategy: first.strategy,
      confidence: mergedConfidence(group.members),
      color: group.accentColor ?? first.color,
      isConfirmed: false,
      exportedPlaylistId: null,
    };
  });

  return consolidated.length > targetCount
    ? deterministicConsolidate(consolidated, targetCount)
    : consolidated;
}
