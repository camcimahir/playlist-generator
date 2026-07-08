/**
 * `POST /api/refine`
 *
 * Route handler for the AI playlist categorization refinement engine (`src/lib/ai/refine.ts`).
 *
 * - Reads server-only secrets (`LLM_API_KEY`, `LLM_MODEL`) from the environment,
 *   never exposing them to the client bundle (per ARCHITECTURE.md §3 and §8).
 * - Accepts `{ tracks: SpotifyTrack[], currentState: ClusterRecommendation, instruction: string }` from the frontend.
 * - Invokes the refinement orchestrator and returns a normalized
 *   `Result<ClusterRecommendation, AppError>` envelope.
 */
import { NextResponse, type NextRequest } from "next/server";
import {
  createAppError,
  SESSION_TOKENS_COOKIE,
  verifySessionTokenCookie,
} from "@/lib/spotify/auth";
import { isPlaceholderLlmApiKey } from "@/lib/ai/categorize";
import { refineClusters } from "@/lib/ai/refine";
import type {
  AppError,
  ClusterRecommendation,
  SpotifyTrack,
} from "@/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function appErrorResponse(error: AppError, status: number): NextResponse {
  return NextResponse.json({ ok: false, error }, { status });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const cookieSecret = process.env.SPOTIFY_CLIENT_SECRET;
  if (!cookieSecret || cookieSecret.trim().length === 0) {
    return appErrorResponse(
      createAppError("Missing SPOTIFY_CLIENT_SECRET environment variable on server.", "unknown", {
        httpStatus: 500,
      }),
      500
    );
  }

  const sessionResult = await verifySessionTokenCookie(
    request.cookies.get(SESSION_TOKENS_COOKIE)?.value,
    cookieSecret,
  );
  if (!sessionResult.ok) {
    return appErrorResponse(sessionResult.error, sessionResult.error.httpStatus ?? 401);
  }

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
        { httpStatus: 500 }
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

  const currentStateVal = body["currentState"];
  if (!isRecord(currentStateVal)) {
    return appErrorResponse(
      createAppError("Request body missing required 'currentState' object.", "ai/invalid-response", {
        httpStatus: 400,
      }),
      400
    );
  }

  const instructionVal = body["instruction"];
  if (typeof instructionVal !== "string" || instructionVal.trim().length === 0) {
    return appErrorResponse(
      createAppError("Request body missing required 'instruction' string.", "ai/invalid-response", {
        httpStatus: 400,
      }),
      400
    );
  }

  const strictModeVal = body["strictMode"];
  if (strictModeVal !== undefined && typeof strictModeVal !== "boolean") {
    return appErrorResponse(
      createAppError("Optional 'strictMode' in request body must be a boolean.", "ai/invalid-response", {
        httpStatus: 400,
      }),
      400
    );
  }
  const strictMode = typeof strictModeVal === "boolean" ? strictModeVal : true;

  const tracks = tracksVal as readonly SpotifyTrack[];
  const currentState = currentStateVal as unknown as ClusterRecommendation;

  const result = await refineClusters(tracks, {
    apiKey,
    model,
    instruction: instructionVal,
    currentState,
    strictMode,
  });

  if (!result.ok) {
    const status = result.error.httpStatus ?? 500;
    return appErrorResponse(result.error, status);
  }

  return NextResponse.json({ ok: true, value: result.value }, { status: 200 });
}
