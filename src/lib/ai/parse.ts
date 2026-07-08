/**
 * Robust validation and parsing pipeline for LLM categorization outputs.
 *
 * This module is the `parse.ts` node described in ARCHITECTURE.md §3, §5:
 * it takes the raw `unknown` JSON string (or object) from the LLM, validates its
 * structural integrity against the expected schema using custom type-guards (zero `any`),
 * and translates integer `ref` IDs back into canonical branded `SpotifyTrackId` strings
 * via the lookup map generated during compression.
 *
 * On schema mismatch or referential integrity failure (e.g. non-existent ref ID),
 * throws an AppError with code `ai/invalid-response`.
 */
import type {
  AppError,
  AppErrorCode,
  CategoryId,
  ClusteringStrategy,
  ClusterRecommendation,
  IsoDateTimeString,
  LlmTokenUsage,
  PlaylistCategory,
  SpotifyTrackId,
} from "@/types";

/* -------------------------------------------------------------------------- */
/*  Error Helper                                                               */
/* -------------------------------------------------------------------------- */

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
/*  Custom Type Guards                                                         */
/* -------------------------------------------------------------------------- */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNumberArray(value: unknown): value is readonly number[] {
  return Array.isArray(value) && value.every(isFiniteNumber);
}

/* -------------------------------------------------------------------------- */
/*  String Cleaning Helper                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Strips markdown code fences (e.g., ```json ... ```) that LLMs sometimes
 * wrap around raw JSON responses despite prompt instructions.
 * Also handles trailing non-JSON text after a valid JSON object by extracting
 * just the root `{...}` block via brace-depth counting.
 */
export function stripMarkdownFences(input: string): string {
  let trimmed = input.trim();

  // Handle markdown code fences
  const fenceRegex = /^```(?:json)?\s*([\s\S]*?)\s*```$/i;
  const match = trimmed.match(fenceRegex);
  if (match && match[1]) {
    trimmed = match[1].trim();
  }

  // If the string starts with '{', extract the root JSON object by counting
  // brace depth to handle LLMs that append trailing conversational text.
  if (trimmed.startsWith("{")) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    let endIndex = -1;

    for (let i = 0; i < trimmed.length; i++) {
      const ch = trimmed[i];

      if (escaped) {
        escaped = false;
        continue;
      }

      if (ch === "\\") {
        if (inString) {
          escaped = true;
        }
        continue;
      }

      if (ch === '"') {
        inString = !inString;
        continue;
      }

      if (inString) {
        continue;
      }

      if (ch === "{") {
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0) {
          endIndex = i;
          break;
        }
      }
    }

    if (endIndex > 0 && endIndex < trimmed.length - 1) {
      // There IS trailing content after the JSON object — strip it
      trimmed = trimmed.substring(0, endIndex + 1);
    }
  }

  return trimmed;
}

/* -------------------------------------------------------------------------- */
/*  Public Interfaces & Parser                                                 */
/* -------------------------------------------------------------------------- */

export interface ParseRecommendationOptions {
  readonly id?: string;
  readonly model?: string;
  readonly usage?: LlmTokenUsage;
  readonly createdAt?: IsoDateTimeString;
  readonly idGenerator?: () => string;
  readonly allowOverlaps?: boolean;
}

/**
 * Parses and validates the raw LLM JSON response against the ClusterRecommendation schema,
 * mapping integer `ref` indices back to canonical SpotifyTrackId strings using the lookup table.
 *
 * Throws AppError with code 'ai/invalid-response' on syntax errors, schema mismatch, or
 * referential integrity violations (e.g., referencing a non-existent track ref ID).
 */
export function parseClusterRecommendation(
  raw: unknown,
  lookup: ReadonlyMap<number, SpotifyTrackId>,
  strategy: ClusteringStrategy,
  options: ParseRecommendationOptions = {}
): ClusterRecommendation {
  let parsed: unknown = raw;

  if (typeof raw === "string") {
    const cleaned = stripMarkdownFences(raw);
    try {
      parsed = JSON.parse(cleaned);
    } catch (err) {
      throw createAppError(
        "Failed to parse LLM response as JSON: " + (err instanceof Error ? err.message : String(err)),
        "ai/invalid-response",
        { cause: err }
      );
    }
  }

  if (!isRecord(parsed)) {
    throw createAppError(
      "LLM response must be a JSON object, received " + typeof parsed,
      "ai/invalid-response",
      { cause: parsed }
    );
  }

  const rawCategories = parsed["categories"];
  if (!isUnknownArray(rawCategories)) {
    throw createAppError(
      "LLM response missing required 'categories' array",
      "ai/invalid-response",
      { cause: parsed }
    );
  }

  const rawUnassigned =
    parsed["unassignedTrackRefs"] ??
    parsed["unassignedTrackIds"] ??
    parsed["unassignedRefs"] ??
    [];

  if (!isNumberArray(rawUnassigned)) {
    throw createAppError(
      "'unassignedTrackRefs' must be an array of numeric ref IDs",
      "ai/invalid-response",
      { cause: rawUnassigned }
    );
  }

  const summaryVal = parsed["summary"];
  const summary: string = isString(summaryVal) ? summaryVal.trim() : "Playlist categorization summary.";

  const seenRefs = new Set<number>();
  const categories: PlaylistCategory[] = [];

  for (let i = 0; i < rawCategories.length; i++) {
    const rawCat = rawCategories[i];
    if (!isRecord(rawCat)) {
      throw createAppError(
        `Category item at index ${i} is not an object`,
        "ai/invalid-response",
        { cause: rawCat }
      );
    }

    const nameVal = rawCat["name"];
    if (!isString(nameVal) || nameVal.trim().length === 0) {
      throw createAppError(
        `Category item at index ${i} missing valid 'name'`,
        "ai/invalid-response",
        { cause: rawCat }
      );
    }

    const descVal = rawCat["description"];
    const description: string = isString(descVal) ? descVal.trim() : "";

    const refsVal =
      rawCat["trackRefs"] ?? rawCat["trackIds"] ?? rawCat["refs"] ?? [];
    if (!isNumberArray(refsVal)) {
      throw createAppError(
        `Category '${nameVal}' has invalid 'trackRefs' (must be array of numbers)`,
        "ai/invalid-response",
        { cause: rawCat }
      );
    }

    const confVal = rawCat["confidenceScore"] ?? rawCat["confidence"];
    let confidence = 0.8;
    if (isFiniteNumber(confVal)) {
      confidence = Math.min(1, Math.max(0, confVal));
    }

    const colorVal = rawCat["accentColor"] ?? rawCat["color"];
    const color: string | null =
      isString(colorVal) && colorVal.trim().length > 0 ? colorVal.trim() : null;

    const categorySeenRefs = new Set<number>();
    const trackIds: SpotifyTrackId[] = [];
    for (const ref of refsVal) {
      if (categorySeenRefs.has(ref)) {
        // Always skip duplicate ref assignment within the same category
        continue;
      }
      if (!options.allowOverlaps && seenRefs.has(ref)) {
        // Skip duplicate ref assignment across categories when allowOverlaps is false
        continue;
      }
      const trackId = lookup.get(ref);
      if (trackId === undefined) {
        throw createAppError(
          `Category '${nameVal}' references non-existent track ref ID: ${ref}`,
          "ai/invalid-response",
          { cause: { ref, category: nameVal } }
        );
      }
      categorySeenRefs.add(ref);
      seenRefs.add(ref);
      trackIds.push(trackId);
    }

    const catIdStr = options.idGenerator
      ? options.idGenerator()
      : `cat_${i + 1}_${Math.random().toString(36).substring(2, 9)}`;

    categories.push({
      id: catIdStr as CategoryId,
      name: nameVal.trim(),
      description,
      trackIds,
      strategy,
      confidence,
      color,
      isConfirmed: false,
      exportedPlaylistId: null,
    });
  }

  const unassignedTrackIds: SpotifyTrackId[] = [];
  for (const ref of rawUnassigned) {
    if (seenRefs.has(ref)) {
      continue;
    }
    const trackId = lookup.get(ref);
    if (trackId === undefined) {
      throw createAppError(
        `'unassignedTrackRefs' references non-existent track ref ID: ${ref}`,
        "ai/invalid-response",
        { cause: { ref } }
      );
    }
    seenRefs.add(ref);
    unassignedTrackIds.push(trackId);
  }

  // Ensure 100% library accounting: if the model omitted any input track refs,
  // automatically place them into unassignedTrackIds so zero songs are lost.
  for (const [ref, trackId] of lookup.entries()) {
    if (!seenRefs.has(ref)) {
      seenRefs.add(ref);
      unassignedTrackIds.push(trackId);
    }
  }

  const recId = options.id ?? `rec_${Math.random().toString(36).substring(2, 11)}`;
  const model = options.model ?? "unknown";
  const usage: LlmTokenUsage = options.usage ?? {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
  };
  const createdAt = options.createdAt ?? (new Date().toISOString() as IsoDateTimeString);

  return {
    id: recId,
    strategy,
    categories: categories.filter((cat) => cat.trackIds.length > 0),
    unassignedTrackIds,
    summary,
    model,
    usage,
    createdAt,
  };
}

/**
 * Alias for `parseClusterRecommendation` to support flexible importing.
 */
export const parseRecommendation = parseClusterRecommendation;
