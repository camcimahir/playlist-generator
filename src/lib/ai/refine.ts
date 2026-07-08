/**
 * LLM categorization refinement execution loop and orchestration layer.
 *
 * This module is the `refine.ts` node described in ARCHITECTURE.md §3, §5:
 * it receives a library of Spotify tracks along with an existing ClusterRecommendation
 * and a natural-language instruction (e.g., "Merge all hip-hop and R&B into a single
 * 'Late Night Vibes' category"). It compresses the tracks, maps current track IDs to
 * numeric refs, invokes the LLM via official SDKs, and parses the response back into a
 * new revision of ClusterRecommendation.
 *
 * For large libraries (>500 tracks), uses a delta-based protocol where the LLM outputs
 * only the structural changes (rename, merge, move_refs, create, delete) rather than
 * re-emitting all track refs, avoiding output token overflow.
 *
 * Returns explicit `Result<ClusterRecommendation, AppError>` without throwing.
 */
import type {
  AppError,
  AppErrorCode,
  CategoryId,
  ClusterRecommendation,
  IsoDateTimeString,
  LlmTokenUsage,
  PlaylistCategory,
  Result,
  SpotifyTrack,
  SpotifyTrackId,
} from "@/types";
import OpenAI from "openai";
import { compressTracks } from "./compression";
import { parseClusterRecommendation } from "./parse";
import { buildRefinementSystemPrompt, buildRefinementUserPrompt } from "./prompts";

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

/**
 * Threshold for switching from full-output to delta-based refinement protocol.
 * Libraries with more than this many refs will use the delta protocol to avoid
 * output token overflow.
 */
const DELTA_PROTOCOL_THRESHOLD = 500;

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
/*  Delta Operations Application Engine                                        */
/* -------------------------------------------------------------------------- */

interface DeltaOperation {
  readonly op: string;
  readonly [key: string]: unknown;
}

interface DeltaResponse {
  readonly operations: readonly DeltaOperation[];
  readonly summary: string;
}

function isDeltaResponse(value: unknown): value is DeltaResponse {
  if (!isRecord(value)) {
    return false;
  }
  return Array.isArray(value["operations"]) && typeof value["summary"] === "string";
}

/**
 * Applies a list of delta operations to a ClusterRecommendation, producing a new one.
 * Operations are applied in order. Unknown operations are silently skipped.
 */
export function applyDeltaOperations(
  base: ClusterRecommendation,
  operations: readonly DeltaOperation[],
  summary: string,
  _reverseLookup: ReadonlyMap<SpotifyTrackId, number>,
  lookup: ReadonlyMap<number, SpotifyTrackId>,
  model: string,
  usage: LlmTokenUsage,
): ClusterRecommendation {
  // Build mutable working copies keyed by lowercase category name
  const catMap = new Map<string, PlaylistCategory>();
  for (const cat of base.categories) {
    catMap.set(cat.name.toLowerCase().trim(), { ...cat, trackIds: [...cat.trackIds] });
  }
  let unassigned: SpotifyTrackId[] = [...base.unassignedTrackIds];

  // Helper to find a category by name (case-insensitive)
  function findCat(name: string): PlaylistCategory | undefined {
    return catMap.get(name.toLowerCase().trim());
  }

  for (const op of operations) {
    switch (op.op) {
      case "rename": {
        const fromName = typeof op["from"] === "string" ? op["from"] : "";
        const toName = typeof op["to"] === "string" ? op["to"] : "";
        const cat = findCat(fromName);
        if (cat && toName.length > 0) {
          catMap.delete(fromName.toLowerCase().trim());
          const updated = { ...cat, name: toName };
          catMap.set(toName.toLowerCase().trim(), updated);
        }
        break;
      }

      case "update_description": {
        const catName = typeof op["category"] === "string" ? op["category"] : "";
        const desc = typeof op["description"] === "string" ? op["description"] : "";
        const cat = findCat(catName);
        if (cat) {
          catMap.set(catName.toLowerCase().trim(), { ...cat, description: desc });
        }
        break;
      }

      case "merge": {
        const sources = Array.isArray(op["sources"]) ? (op["sources"] as string[]) : [];
        const targetName = typeof op["target"] === "string" ? op["target"] : "";
        const desc = typeof op["description"] === "string" ? op["description"] : "";
        if (targetName.length === 0) break;

        // Collect all refs from source categories
        const mergedTrackIds: SpotifyTrackId[] = [];
        // If target already exists, start with its tracks
        const existingTarget = findCat(targetName);
        if (existingTarget) {
          mergedTrackIds.push(...existingTarget.trackIds);
        }

        for (const src of sources) {
          if (typeof src !== "string") continue;
          const srcCat = findCat(src);
          if (srcCat) {
            mergedTrackIds.push(...srcCat.trackIds);
            catMap.delete(src.toLowerCase().trim());
          }
        }

        // Deduplicate
        const deduped = Array.from(new Set(mergedTrackIds));
        const targetCat: PlaylistCategory = existingTarget
          ? { ...existingTarget, name: targetName, description: desc || existingTarget.description, trackIds: deduped }
          : {
              id: `cat_merged_${Math.random().toString(36).substring(2, 9)}` as CategoryId,
              name: targetName,
              description: desc,
              trackIds: deduped,
              strategy: base.strategy,
              confidence: 0.85,
              color: null,
              isConfirmed: false,
              exportedPlaylistId: null,
            };

        // Remove old target key if renamed
        if (existingTarget) {
          catMap.delete(existingTarget.name.toLowerCase().trim());
        }
        catMap.set(targetName.toLowerCase().trim(), targetCat);
        break;
      }

      case "move_refs": {
        const refs = Array.isArray(op["refs"]) ? (op["refs"] as number[]) : [];
        const fromName = typeof op["from"] === "string" ? op["from"] : "";
        const toName = typeof op["to"] === "string" ? op["to"] : "";

        // Convert refs to track IDs
        const trackIdsToMove: SpotifyTrackId[] = [];
        for (const ref of refs) {
          if (typeof ref !== "number") continue;
          const tid = lookup.get(ref);
          if (tid !== undefined) {
            trackIdsToMove.push(tid);
          }
        }

        const moveSet = new Set<string>(trackIdsToMove.map((t) => t as string));

        // Remove from source
        if (fromName.toLowerCase() === "unassigned") {
          unassigned = unassigned.filter((tid) => !moveSet.has(tid as string));
        } else {
          const srcCat = findCat(fromName);
          if (srcCat) {
            catMap.set(fromName.toLowerCase().trim(), {
              ...srcCat,
              trackIds: srcCat.trackIds.filter((tid) => !moveSet.has(tid as string)),
            });
          }
        }

        // Add to target
        if (toName.toLowerCase() === "unassigned") {
          for (const tid of trackIdsToMove) {
            if (!unassigned.includes(tid)) {
              unassigned.push(tid);
            }
          }
        } else {
          const tgtCat = findCat(toName);
          if (tgtCat) {
            const existing = new Set<string>(tgtCat.trackIds.map((t) => t as string));
            const newIds = trackIdsToMove.filter((t) => !existing.has(t as string));
            catMap.set(toName.toLowerCase().trim(), {
              ...tgtCat,
              trackIds: [...tgtCat.trackIds, ...newIds],
            });
          }
        }
        break;
      }

      case "create": {
        const name = typeof op["name"] === "string" ? op["name"] : "";
        const desc = typeof op["description"] === "string" ? op["description"] : "";
        const color = typeof op["accentColor"] === "string" ? op["accentColor"] : null;
        if (name.length === 0) break;

        const newCat: PlaylistCategory = {
          id: `cat_new_${Math.random().toString(36).substring(2, 9)}` as CategoryId,
          name,
          description: desc,
          trackIds: [],
          strategy: base.strategy,
          confidence: 0.80,
          color,
          isConfirmed: false,
          exportedPlaylistId: null,
        };
        catMap.set(name.toLowerCase().trim(), newCat);
        break;
      }

      case "delete": {
        const catName = typeof op["category"] === "string" ? op["category"] : "";
        const cat = findCat(catName);
        if (cat) {
          // Move all tracks to unassigned
          for (const tid of cat.trackIds) {
            if (!unassigned.includes(tid)) {
              unassigned.push(tid);
            }
          }
          catMap.delete(catName.toLowerCase().trim());
        }
        break;
      }

      case "update_color": {
        const catName = typeof op["category"] === "string" ? op["category"] : "";
        const color = typeof op["accentColor"] === "string" ? op["accentColor"] : null;
        const cat = findCat(catName);
        if (cat) {
          catMap.set(catName.toLowerCase().trim(), { ...cat, color });
        }
        break;
      }

      default:
        // Unknown operation — skip silently
        break;
    }
  }

  return {
    id: `rec_${Math.random().toString(36).substring(2, 11)}`,
    strategy: base.strategy,
    categories: Array.from(catMap.values()).filter((cat) => cat.trackIds.length > 0),
    unassignedTrackIds: unassigned,
    summary: summary || base.summary,
    model,
    usage,
    createdAt: new Date().toISOString() as IsoDateTimeString,
  };
}

/* -------------------------------------------------------------------------- */
/*  Public Interfaces & Orchestrator                                           */
/* -------------------------------------------------------------------------- */

export interface RefineOptions {
  /** Server-side LLM API key (e.g. process.env.LLM_API_KEY). */
  readonly apiKey: string;
  /** LLM model identifier (e.g. "gemini-2.5-flash"). */
  readonly model: string;
  /** Natural-language instruction describing desired modifications. */
  readonly instruction: string;
  /** The base ClusterRecommendation state before refinement. */
  readonly currentState: ClusterRecommendation;
  /** Whether strict mode is enabled for categorization filtering. */
  readonly strictMode?: boolean;
}

/**
 * Orchestrates an AI refinement loop over an existing ClusterRecommendation.
 *
 * - Compresses SpotifyTrack objects into token-efficient CompressedTrack models.
 * - Translates current category track IDs into numeric ref indices.
 * - For libraries >500 tracks, uses a delta protocol (operations-only output).
 * - For libraries ≤500 tracks, uses full-output protocol.
 * - Invokes the LLM via official SDKs with the refinement system and user prompts.
 * - Validates structural integrity and returns an updated ClusterRecommendation.
 *
 * @param tracks - Canonical array of SpotifyTrack objects in the library.
 * @param options - Configuration containing API key, model, instruction, and current state.
 * @returns A clean `Result<ClusterRecommendation, AppError>` wrapper.
 */
export async function refineClusters(
  tracks: readonly SpotifyTrack[],
  options: RefineOptions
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

  if (!options.instruction || options.instruction.trim().length === 0) {
    return {
      ok: false,
      error: createAppError("Missing required natural-language refinement instruction", "ai/invalid-response"),
    };
  }

  if (tracks.length === 0) {
    return {
      ok: true,
      value: options.currentState,
    };
  }

  const { compressed, lookup } = compressTracks(tracks, options.currentState.strategy);
  const useDeltaProtocol = compressed.length > DELTA_PROTOCOL_THRESHOLD;

  // Build a reverse lookup from SpotifyTrackId to numeric ref index
  const reverseLookup = new Map<SpotifyTrackId, number>();
  for (const [ref, trackId] of lookup.entries()) {
    reverseLookup.set(trackId, ref);
  }

  // Construct a representation of current state with numeric refs instead of track IDs for LLM consumption
  const llmCurrentState = {
    categories: options.currentState.categories.map((cat) => ({
      name: cat.name,
      description: cat.description,
      trackRefs: cat.trackIds
        .map((id) => reverseLookup.get(id))
        .filter((ref): ref is number => ref !== undefined),
      confidenceScore: cat.confidence,
      accentColor: cat.color ?? undefined,
    })),
    unassignedTrackRefs: options.currentState.unassignedTrackIds
      .map((id) => reverseLookup.get(id))
      .filter((ref): ref is number => ref !== undefined),
    summary: options.currentState.summary,
  };

  const totalRefs = compressed.length;
  const systemPrompt = buildRefinementSystemPrompt(totalRefs, options.strictMode);

  // For delta protocol on large libraries, omit full compressed track metadata
  // to save input tokens — category names + ref lists give sufficient context
  const userPrompt = useDeltaProtocol
    ? buildRefinementUserPrompt(options.instruction, llmCurrentState, undefined, options.strictMode)
    : buildRefinementUserPrompt(options.instruction, llmCurrentState, compressed, options.strictMode);

  const openai = createLlmClient(options.apiKey);
  let rawContent = "";
  let usage: LlmTokenUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  let attempt = 0;

  // Scale max_tokens based on library size, capped at 16384
  const maxOutputTokens = useDeltaProtocol ? 4096 : Math.min(16384, Math.max(8192, Math.ceil(totalRefs * 8)));

  const modelCascade: string[] = options.model.startsWith("gemini-")
    ? [options.model, ...GEMINI_MODEL_CASCADE.filter((m) => m !== options.model)]
    : [options.model];
  let currentModelIndex = 0;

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
        max_tokens: maxOutputTokens,
      });

      rawContent = completion.choices[0]?.message?.content ?? "";
      if (completion.usage) {
        usage = {
          promptTokens: completion.usage.prompt_tokens ?? 0,
          completionTokens: completion.usage.completion_tokens ?? 0,
          totalTokens: completion.usage.total_tokens ?? 0,
        };
      }

      if (useDeltaProtocol) {
        // Parse the delta response and apply operations
        let parsed: unknown = rawContent;
        if (typeof rawContent === "string") {
          // Strip markdown fences and trailing text (reuse the same cleaning logic)
          let cleaned = rawContent.trim();
          const fenceRegex = /^```(?:json)?\s*([\s\S]*?)\s*```$/i;
          const fenceMatch = cleaned.match(fenceRegex);
          if (fenceMatch && fenceMatch[1]) {
            cleaned = fenceMatch[1].trim();
          }
          parsed = JSON.parse(cleaned);
        }

        if (!isDeltaResponse(parsed)) {
          throw createAppError(
            "LLM delta refinement response missing required 'operations' array or 'summary' string",
            "ai/invalid-response",
            { cause: parsed }
          );
        }

        const refined = applyDeltaOperations(
          options.currentState,
          parsed.operations,
          parsed.summary,
          reverseLookup,
          lookup,
          activeModel,
          usage,
        );
        return { ok: true, value: refined };
      } else {
        // Full-output protocol for small libraries
        const parsedRecommendation = parseClusterRecommendation(
          rawContent,
          lookup,
          options.currentState.strategy,
          {
            model: activeModel,
            usage,
          }
        );
        return { ok: true, value: parsedRecommendation };
      }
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
            `[AI Refine] Model ${activeModel} rate/server limited (HTTP ${status}). Cascading fallback to next free model: ${nextModel}...`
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
            `[AI Refine] Request failed (attempt ${attempt + 1}/${LLM_MAX_RETRIES}): ${errMsg}. Retrying in ${Math.round(waitMs)}ms...`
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
              `AI refinement request failed: ${message}`,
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
}
