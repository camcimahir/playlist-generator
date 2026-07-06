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
 * Returns explicit `Result<ClusterRecommendation, AppError>` without throwing.
 */
import type {
  AppError,
  AppErrorCode,
  ClusterRecommendation,
  IsoDateTimeString,
  LlmTokenUsage,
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
  "gemini-1.5-flash",
  "gemini-1.5-flash-8b",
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

export interface RefineOptions {
  /** Server-side LLM API key (e.g. process.env.LLM_API_KEY). */
  readonly apiKey: string;
  /** LLM model identifier (e.g. "gemini-2.5-flash"). */
  readonly model: string;
  /** Natural-language instruction describing desired modifications. */
  readonly instruction: string;
  /** The base ClusterRecommendation state before refinement. */
  readonly currentState: ClusterRecommendation;
}

/**
 * Orchestrates an AI refinement loop over an existing ClusterRecommendation.
 *
 * - Compresses SpotifyTrack objects into token-efficient CompressedTrack models.
 * - Translates current category track IDs into numeric ref indices.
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

  const systemPrompt = buildRefinementSystemPrompt();
  const userPrompt = buildRefinementUserPrompt(options.instruction, llmCurrentState, compressed);

  const openai = createLlmClient(options.apiKey);
  let rawContent = "";
  let usage: LlmTokenUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  let attempt = 0;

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
    } catch (err: unknown) {
      const status = isRecord(err) && typeof err["status"] === "number" ? err["status"] : null;
      const isAppErr = isAppError(err);
      const isSyntaxErr = err instanceof SyntaxError;

      const shouldCascade = status === 429 || (status !== null && status >= 500);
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
