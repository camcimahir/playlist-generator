/**
 * `POST /api/categorize`
 *
 * Route handler for the AI playlist categorization engine (`src/lib/ai/categorize.ts`).
 *
 * - Reads server-only secrets (`LLM_API_KEY`, `LLM_MODEL`) from the environment,
 *   never exposing them to the client bundle (per ARCHITECTURE.md §3 and §8).
 * - Accepts `{ tracks: SpotifyTrack[], strategy: ClusteringStrategy }` from the frontend.
 * - Invokes the categorization orchestrator and returns a normalized
 *   `Result<ClusterRecommendation, AppError>` envelope.
 */
import { NextResponse, type NextRequest } from "next/server";
import { createAppError } from "@/lib/spotify/auth";
import { categorizeTracks, isPlaceholderLlmApiKey } from "@/lib/ai/categorize";
import type {
  AppError,
  ClusteringStrategy,
  SpotifyTrack,
} from "@/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VALID_STRATEGIES: ReadonlySet<ClusteringStrategy> = new Set<ClusteringStrategy>([
  "minimal",
  "mood",
  "sub-genre",
  "era",
  "sonic-profile",
  "hybrid",
]);

/* -------------------------------------------------------------------------- */
/*  Helper Functions                                                           */
/* -------------------------------------------------------------------------- */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isClusteringStrategy(value: unknown): value is ClusteringStrategy {
  return typeof value === "string" && VALID_STRATEGIES.has(value as ClusteringStrategy);
}

function appErrorResponse(error: AppError, status: number): NextResponse {
  return NextResponse.json({ ok: false, error }, { status });
}

/* -------------------------------------------------------------------------- */
/*  POST Handler                                                               */
/* -------------------------------------------------------------------------- */

export async function POST(request: NextRequest): Promise<NextResponse> {
  const apiKey = process.env.LLM_API_KEY;
  const model = process.env.LLM_MODEL ?? "gemini-2.5-flash-lite";

  if (!apiKey || apiKey.trim().length === 0) {
    return appErrorResponse(
      createAppError("Missing LLM_API_KEY environment variable on server.", "ai/request-failed", {
        httpStatus: 500,
      }),
      500
    );
  }

  if (isPlaceholderLlmApiKey(apiKey)) {
    return appErrorResponse(
      createAppError(
        "LLM_API_KEY is a placeholder or mock value (mock_sk_* / your_llm_api_key_here). " +
          "Set your real provider key in .env.local and restart the dev server. See ARCHITECTURE.md §11.4.",
        "ai/request-failed",
        { httpStatus: 500 },
      ),
      500
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch (err: unknown) {
    return appErrorResponse(
      createAppError("Request body is not valid JSON.", "ai/invalid-response", {
        cause: err,
        httpStatus: 400,
      }),
      400
    );
  }

  if (!isRecord(body)) {
    return appErrorResponse(
      createAppError("Request body must be a JSON object.", "ai/invalid-response", {
        httpStatus: 400,
      }),
      400
    );
  }

  const tracksVal = body["tracks"];
  if (!Array.isArray(tracksVal)) {
    return appErrorResponse(
      createAppError("Request body missing required 'tracks' array.", "ai/invalid-response", {
        httpStatus: 400,
      }),
      400
    );
  }

  const strategyVal = body["strategy"];
  if (!isClusteringStrategy(strategyVal)) {
    return appErrorResponse(
      createAppError(
        `Invalid or missing clustering strategy. Must be one of: ${Array.from(VALID_STRATEGIES).join(", ")}`,
        "ai/invalid-response",
        { httpStatus: 400 }
      ),
      400
    );
  }

  const tracks = tracksVal as readonly SpotifyTrack[];

  const result = await categorizeTracks(tracks, {
    apiKey,
    model,
    strategy: strategyVal,
  });

  if (!result.ok) {
    const status = result.error.httpStatus ?? 500;
    return appErrorResponse(result.error, status);
  }

  return NextResponse.json({ ok: true, value: result.value }, { status: 200 });
}
