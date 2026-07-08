/**
 * LLM categorization execution loop and orchestration layer.
 *
 * This module is the `categorize.ts` node described in ARCHITECTURE.md §3, §5, §6.5:
 * it receives a library of Spotify tracks, compresses and chunks them to fit model
 * context windows, generates system and user prompts, invokes the LLM via the official
 * SDK (using server secrets passed from the route handler), parses and validates the
 * JSON responses, and reassembles per-chunk results into a unified `ClusterRecommendation`.
 *
 * Returns explicit `Result<ClusterRecommendation, AppError>` without throwing.
 */
import type {
  AppError,
  AppErrorCode,
  ClusteringStrategy,
  ClusterRecommendation,
  CustomCategorizationParams,
  IsoDateTimeString,
  LlmTokenUsage,
  PlaylistCategory,
  Result,
  SpotifyTrack,
  SpotifyTrackId,
} from "@/types";
import OpenAI from "openai";
import { chunkCompressedTracks, compressTracks } from "./compression";
import {
  applyConsolidationPlan,
  deterministicConsolidate,
  parseConsolidationPlan,
} from "./consolidate";
import { parseClusterRecommendation, stripMarkdownFences } from "./parse";
import { applyPreClusteringFilter, type PreClusteringFilters } from "./precluster";
import {
  buildConsolidationSystemPrompt,
  buildConsolidationUserPrompt,
  buildSystemPrompt,
  buildUserPrompt,
  type ConsolidationInputCategory,
} from "./prompts";

/** Google Gemini keys (`AIza…`) use the OpenAI-compatible Gemini REST surface. */
const GEMINI_OPENAI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/";

/** Ordered waterfall of free-tier Gemini models for automatic mid-run rate-limit / quota fallback. */
const GEMINI_MODEL_CASCADE: readonly string[] = [
  "gemini-3.1-flash-lite",
  "gemini-2.0-flash",
  "gemini-2.5-flash-lite",
  "gemini-3.5-flash",
  "gemini-2.5-flash",
];

const LLM_MAX_RETRIES = 8;
const LLM_BASE_BACKOFF_MS = 2000;
const LLM_MAX_BACKOFF_MS = 30000;
const LLM_JITTER_RATIO = 0.25;

function calculateLlmBackoffMs(attempt: number): number {
  const exponential = LLM_BASE_BACKOFF_MS * Math.pow(2, attempt);
  const capped = Math.min(exponential, LLM_MAX_BACKOFF_MS);
  const jitter = capped * LLM_JITTER_RATIO * Math.random();
  return Math.min(capped + jitter, LLM_MAX_BACKOFF_MS);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createLlmClient(apiKey: string): OpenAI {
  if (apiKey.startsWith("AIza") || apiKey.startsWith("AQ.") || !apiKey.startsWith("sk-")) {
    return new OpenAI({ apiKey, baseURL: GEMINI_OPENAI_BASE_URL, maxRetries: 0 });
  }
  return new OpenAI({ apiKey, maxRetries: 0 });
}

/** Rejects placeholder keys agents sometimes write during debugging. */
export function isPlaceholderLlmApiKey(apiKey: string): boolean {
  const trimmed = apiKey.trim();
  return (
    trimmed.length === 0 ||
    trimmed.startsWith("mock_sk") ||
    trimmed === "your_llm_api_key_here"
  );
}

/* -------------------------------------------------------------------------- */
/*  Error & Type Guard Helpers                                                 */
/* -------------------------------------------------------------------------- */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAppError(value: unknown): value is AppError {
  if (!isRecord(value)) {
    return false;
  }
  return typeof value["code"] === "string" && typeof value["message"] === "string";
}

function createAppError(
  message: string,
  code: AppErrorCode,
  options: {
    readonly cause?: unknown;
    readonly httpStatus?: number | null;
    readonly retryAfterSeconds?: number | null;
    readonly retryable?: boolean;
  } = {}
): AppError {
  return {
    code,
    message,
    httpStatus: options.httpStatus ?? null,
    retryAfterSeconds: options.retryAfterSeconds ?? null,
    retryable: options.retryable ?? false,
    cause: options.cause,
    occurredAt: new Date().toISOString() as IsoDateTimeString,
  };
}

/* -------------------------------------------------------------------------- */
/*  Public Interfaces & Orchestrator                                           */
/* -------------------------------------------------------------------------- */

/** Hard ceiling on final playlist count when the user does not specify one. */
const DEFAULT_MAX_CATEGORIES = 10;

/** Max number of already-created category names seeded into follow-up batch prompts. */
const MAX_SEEDED_CATEGORY_NAMES = 40;

/**
 * Live progress snapshot emitted while a categorization run executes.
 * Surfaced to the UI (via a streaming route handler) so users see how far
 * along a long multi-batch run is.
 */
export interface CategorizeProgress {
  readonly stage: "preparing" | "categorizing" | "consolidating" | "finalizing";
  readonly batchesCompleted: number;
  readonly totalBatches: number;
}

export interface CategorizeOptions {
  /** Server-side LLM API key (e.g. process.env.LLM_API_KEY). */
  readonly apiKey: string;
  /** LLM model identifier (e.g. "gpt-4.1-mini"). */
  readonly model: string;
  /** The clustering strategy selected by the user. */
  readonly strategy: ClusteringStrategy;
  /** Optional token limit per chunk (defaults to 3500). */
  readonly maxTokensEstimate?: number;
  /** Optional pre-clustering physical filters applied before LLM execution. */
  readonly customFilters?: PreClusteringFilters;
  /** Optional advanced AI categorization customization parameters. */
  readonly customParams?: CustomCategorizationParams;
  /** Optional callback reporting batch-level progress during the run. */
  readonly onProgress?: (progress: CategorizeProgress) => void;
}

/**
 * Orchestrates the full AI categorization execution loop over a user's track library.
 *
 * - Compresses SpotifyTrack objects into token-efficient CompressedTrack objects.
 * - Safely chunks large libraries (1,000+ tracks) to respect LLM context limits.
 * - Invokes the LLM via official SDKs for each chunk.
 * - Validates structural integrity and reassembles per-chunk outputs into one recommendation.
 *
 * @param tracks - Full array of canonical SpotifyTrack objects.
 * @param options - Configuration containing API key, model, and strategy.
 * @returns A clean `Result<ClusterRecommendation, AppError>` wrapper.
 */
export async function categorizeTracks(
  tracks: readonly SpotifyTrack[],
  options: CategorizeOptions
): Promise<Result<ClusterRecommendation, AppError>> {
  if (!options.apiKey || options.apiKey.trim().length === 0) {
    return {
      ok: false,
      error: createAppError("Missing required LLM_API_KEY server secret", "ai/request-failed"),
    };
  }

  if (!options.model || options.model.trim().length === 0) {
    return {
      ok: false,
      error: createAppError("Missing required LLM_MODEL server secret", "ai/request-failed"),
    };
  }

  if (tracks.length === 0) {
    return {
      ok: true,
      value: {
        id: `rec_${Math.random().toString(36).substring(2, 11)}`,
        strategy: options.strategy,
        categories: [],
        unassignedTrackIds: [],
        summary: "No tracks provided for categorization.",
        model: options.model,
        usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
        createdAt: new Date().toISOString() as IsoDateTimeString,
      },
    };
  }

  const { candidates, bypassedIds } = applyPreClusteringFilter(
    tracks,
    options.strategy,
    options.customFilters
  );

  if (candidates.length === 0) {
    return {
      ok: true,
      value: {
        id: `rec_${Math.random().toString(36).substring(2, 11)}`,
        strategy: options.strategy,
        categories: [],
        unassignedTrackIds: Array.from(new Set(bypassedIds)),
        summary: "All tracks were bypassed by the active pre-clustering filters.",
        model: options.model,
        usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
        createdAt: new Date().toISOString() as IsoDateTimeString,
      },
    };
  }

  options.onProgress?.({ stage: "preparing", batchesCompleted: 0, totalBatches: 0 });

  const { compressed, lookup } = compressTracks(candidates, options.strategy);
  const maxTokens = options.maxTokensEstimate ?? 3500;
  const chunks = chunkCompressedTracks(compressed, maxTokens);

  const openai = createLlmClient(options.apiKey);
  const chunkResults: ClusterRecommendation[] = [];

  const modelCascade: string[] = options.model.startsWith("gemini-")
    ? [options.model, ...GEMINI_MODEL_CASCADE.filter((m) => m !== options.model)]
    : [options.model];
  let currentModelIndex = 0;

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    if (!chunk || chunk.length === 0) {
      continue;
    }

    console.log(`[AI Categorize] Processing sequential batch ${i + 1}/${chunks.length}...`);
    options.onProgress?.({
      stage: "categorizing",
      batchesCompleted: i,
      totalBatches: chunks.length,
    });

    // Create a chunk-specific lookup map so parseClusterRecommendation only validates this chunk's refs
    const chunkLookup = new Map<number, SpotifyTrackId>();
    for (const track of chunk) {
      const trackId = lookup.get(track.ref);
      if (trackId !== undefined) {
        chunkLookup.set(track.ref, trackId);
      }
    }

    // Seed follow-up batches with the category names created so far so the
    // model reuses them instead of inventing near-duplicates per batch —
    // without this, a 10-playlist target multiplies across every batch.
    const existingCategoryNames =
      i === 0
        ? undefined
        : Array.from(
            new Set(chunkResults.flatMap((rec) => rec.categories.map((cat) => cat.name)))
          ).slice(0, MAX_SEEDED_CATEGORY_NAMES);

    const systemPrompt = buildSystemPrompt(options.strategy, options.customParams, existingCategoryNames);
    const userPrompt = buildUserPrompt(chunk, options.strategy, options.customParams);

    let rawContent = "";
    let usage: LlmTokenUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
    let attempt = 0;

    while (true) {
      try {
        const activeModel = modelCascade[currentModelIndex] ?? options.model;
        const completion = await openai.chat.completions.create({
          model: activeModel,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
          response_format: { type: "json_object" },
          temperature: 0.2,
          max_tokens: 8192,
        });

        rawContent = completion.choices[0]?.message?.content ?? "";
        if (completion.usage) {
          usage = {
            promptTokens: completion.usage.prompt_tokens ?? 0,
            completionTokens: completion.usage.completion_tokens ?? 0,
            totalTokens: completion.usage.total_tokens ?? 0,
          };
        }

        const parsedChunk = parseClusterRecommendation(rawContent, chunkLookup, options.strategy, {
          model: activeModel,
          usage,
          allowOverlaps: options.customParams?.allowOverlaps ?? false,
        });
        chunkResults.push(parsedChunk);
        break;
      } catch (err: unknown) {
        const status = isRecord(err) && typeof err["status"] === "number" ? err["status"] : null;
        const isAppErr = isAppError(err);
        const isSyntaxErr = err instanceof SyntaxError;

        const shouldCascade = status === 429 || status === 404 || (status !== null && status >= 500);
        if (shouldCascade && currentModelIndex < modelCascade.length - 1) {
          currentModelIndex += 1;
          const nextModel = modelCascade[currentModelIndex];
          if (typeof console !== "undefined") {
            const activeModel = modelCascade[currentModelIndex - 1] ?? options.model;
            console.warn(
              `[AI Categorize] Model ${activeModel} rate/server limited (HTTP ${status}). Cascading fallback to next free model: ${nextModel}...`
            );
          }
          await sleep(1000);
          attempt += 1;
          continue;
        }

        const isRetryable = status === 429 || (status !== null && status >= 500) || isAppErr || isSyntaxErr;

        if (isRetryable && attempt < LLM_MAX_RETRIES) {
          const waitMs = calculateLlmBackoffMs(attempt);
          if (typeof console !== "undefined") {
            const errMsg = err instanceof Error ? err.message : isAppErr ? err.message : String(err);
            console.warn(
              `[AI Categorize] Batch ${i + 1}/${chunks.length} failed (attempt ${attempt + 1}/${LLM_MAX_RETRIES}): ${errMsg}. Retrying in ${Math.round(waitMs)}ms...`
            );
          }
          await sleep(waitMs);
          attempt += 1;
          continue;
        }

        const message = err instanceof Error ? err.message : "LLM API request failed";
        return {
          ok: false,
          error: isAppErr
            ? err
            : createAppError(
                `AI categorization request failed on batch ${i + 1}/${chunks.length}: ${message}`,
                "ai/request-failed",
                {
                  cause: err,
                  httpStatus: status,
                  retryable: isRetryable,
                }
              ),
        };
      }
    }

    if (i < chunks.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, 3500));
    }
  }

/**
 * Synthesizes summaries from multiple chunks into a concise, organized executive summary.
 * Deduplicates redundant sentences and limits output to the top 3 unique takeaways.
 */
function synthesizeMultiChunkSummary(summaries: readonly string[]): string {
  if (summaries.length === 0) {
    return "Library categorized into cohesive playlists.";
  }
  if (summaries.length === 1) {
    return summaries[0] ?? "Library categorized into cohesive playlists.";
  }

  const uniqueSentences = new Set<string>();
  const cleaned: string[] = [];

  for (const sum of summaries) {
    const sentences = sum.split(/(?<=[.!?])\s+/);
    for (const s of sentences) {
      const trimmed = s.trim();
      if (trimmed.length === 0) {
        continue;
      }
      const lower = trimmed.toLowerCase();
      if (!uniqueSentences.has(lower)) {
        uniqueSentences.add(lower);
        cleaned.push(trimmed);
      }
    }
  }

  return (
    cleaned.slice(0, 3).join(" ") ||
    "Library categorized into cohesive playlists."
  );
}

  // Reassemble per-chunk recommendations into a unified ClusterRecommendation
  const categoryMap = new Map<string, PlaylistCategory>();
  const allUnassigned: SpotifyTrackId[] = [];
  const summaries: string[] = [];
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let totalTokens = 0;

  for (const rec of chunkResults) {
    for (const cat of rec.categories) {
      const key = cat.name.toLowerCase().trim();
      const existing = categoryMap.get(key);
      if (existing) {
        // Merge track lists and average confidence when categories share a name across chunks
        categoryMap.set(key, {
          ...existing,
          trackIds: Array.from(new Set([...existing.trackIds, ...cat.trackIds])),
          confidence: Number(((existing.confidence + cat.confidence) / 2).toFixed(2)),
          description: existing.description || cat.description,
        });
      } else {
        categoryMap.set(key, cat);
      }
    }
    allUnassigned.push(...rec.unassignedTrackIds);
    if (rec.summary && rec.summary.trim().length > 0) {
      summaries.push(rec.summary.trim());
    }
    totalPromptTokens += rec.usage.promptTokens;
    totalCompletionTokens += rec.usage.completionTokens;
    totalTokens += rec.usage.totalTokens;
  }

  allUnassigned.push(...bypassedIds);

  // ── Consolidation pass: enforce the final playlist-count cap ──
  // Per-batch runs merge only on exact name matches, so large libraries can
  // still exceed the user's target. When they do, one cheap LLM call groups
  // the category names down to the cap (deterministic fallback on failure).
  let finalCategories: PlaylistCategory[] = Array.from(categoryMap.values());
  const customTitleCount = options.customParams?.customCategoryTitles?.length ?? 0;
  const targetCategoryCap =
    options.customParams?.targetCategoryCount ??
    (customTitleCount > 0 ? customTitleCount : DEFAULT_MAX_CATEGORIES);

  if (finalCategories.length > targetCategoryCap) {
    console.log(
      `[AI Categorize] ${finalCategories.length} categories exceed the cap of ${targetCategoryCap}; running consolidation pass...`
    );
    options.onProgress?.({
      stage: "consolidating",
      batchesCompleted: chunks.length,
      totalBatches: chunks.length,
    });

    const consolidation = await runConsolidationPass(
      openai,
      modelCascade[currentModelIndex] ?? options.model,
      finalCategories,
      targetCategoryCap,
      options.strategy
    );
    finalCategories = consolidation.categories;
    if (consolidation.usage !== null) {
      totalPromptTokens += consolidation.usage.promptTokens;
      totalCompletionTokens += consolidation.usage.completionTokens;
      totalTokens += consolidation.usage.totalTokens;
    }
  }

  options.onProgress?.({
    stage: "finalizing",
    batchesCompleted: chunks.length,
    totalBatches: chunks.length,
  });

  // Ensure 100% library accounting across all chunks combined
  const assignedSet = new Set<SpotifyTrackId>();
  for (const cat of finalCategories) {
    for (const tid of cat.trackIds) {
      assignedSet.add(tid);
    }
  }
  const finalUnassigned = new Set<SpotifyTrackId>();
  for (const tid of allUnassigned) {
    if (!assignedSet.has(tid)) {
      finalUnassigned.add(tid);
    }
  }
  for (const track of tracks) {
    if (!assignedSet.has(track.id)) {
      finalUnassigned.add(track.id);
    }
  }

  const finalRecommendation: ClusterRecommendation = {
    id: `rec_${Math.random().toString(36).substring(2, 11)}`,
    strategy: options.strategy,
    categories: finalCategories,
    unassignedTrackIds: Array.from(finalUnassigned),
    summary: synthesizeMultiChunkSummary(summaries),
    model: Array.from(new Set(chunkResults.map((c) => c.model))).join(" -> ") || options.model,
    usage: {
      promptTokens: totalPromptTokens,
      completionTokens: totalCompletionTokens,
      totalTokens: totalTokens,
    },
    createdAt: new Date().toISOString() as IsoDateTimeString,
  };

  return { ok: true, value: finalRecommendation };
}

/**
 * Runs the LLM consolidation pass that merges an over-fragmented category set
 * down to `targetCount`. Only category names/descriptions/counts are sent —
 * never track refs — so this call stays small even for 5,000-track libraries.
 *
 * Never throws and never fails the run: after two bad attempts it falls back
 * to the deterministic name-similarity merge.
 */
async function runConsolidationPass(
  openai: OpenAI,
  model: string,
  categories: readonly PlaylistCategory[],
  targetCount: number,
  strategy: ClusteringStrategy
): Promise<{ categories: PlaylistCategory[]; usage: LlmTokenUsage | null }> {
  const categoriesByKey = new Map<string, PlaylistCategory>();
  const inputs: ConsolidationInputCategory[] = categories.map((cat, index) => {
    const key = `k${index + 1}`;
    categoriesByKey.set(key, cat);
    return {
      key,
      name: cat.name,
      description: cat.description.slice(0, 160),
      trackCount: cat.trackIds.length,
    };
  });

  const systemPrompt = buildConsolidationSystemPrompt(targetCount);
  const userPrompt = buildConsolidationUserPrompt(inputs, targetCount, strategy);
  const validKeys: ReadonlySet<string> = new Set(categoriesByKey.keys());

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const completion = await openai.chat.completions.create({
        model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        response_format: { type: "json_object" },
        temperature: 0.1,
        max_tokens: 8192,
      });

      const rawContent = completion.choices[0]?.message?.content ?? "";
      const usage: LlmTokenUsage | null = completion.usage
        ? {
            promptTokens: completion.usage.prompt_tokens ?? 0,
            completionTokens: completion.usage.completion_tokens ?? 0,
            totalTokens: completion.usage.total_tokens ?? 0,
          }
        : null;

      const plan = parseConsolidationPlan(stripMarkdownFences(rawContent), validKeys);
      if (plan !== null) {
        return {
          categories: applyConsolidationPlan(plan, categoriesByKey, targetCount),
          usage,
        };
      }
      console.warn(
        `[AI Categorize] Consolidation attempt ${attempt + 1} returned an unusable plan; retrying...`
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(
        `[AI Categorize] Consolidation attempt ${attempt + 1} failed: ${message}. Retrying...`
      );
      await sleep(1500);
    }
  }

  console.warn(
    "[AI Categorize] Consolidation LLM pass failed; applying deterministic name-similarity merge."
  );
  return { categories: deterministicConsolidate(categories, targetCount), usage: null };
}

/**
 * Alias for `categorizeTracks` to support flexible importing.
 */
export const categorize = categorizeTracks;
