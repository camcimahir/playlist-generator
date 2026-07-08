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
import {
  createAppError,
  SESSION_TOKENS_COOKIE,
  verifySessionTokenCookie,
} from "@/lib/spotify/auth";
import {
  categorizeTracks,
  isPlaceholderLlmApiKey,
  type CategorizeProgress,
} from "@/lib/ai/categorize";
import type {
  AppError,
  ClusteringStrategy,
  CustomCategorizationParams,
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
  "custom",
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

function isCustomCategorizationParams(value: unknown): value is CustomCategorizationParams {
  if (!isRecord(value)) {
    return false;
  }
  if (value["targetCategoryCount"] !== undefined && typeof value["targetCategoryCount"] !== "number") {
    return false;
  }
  if (value["customCategoryTitles"] !== undefined) {
    if (
      !Array.isArray(value["customCategoryTitles"]) ||
      !value["customCategoryTitles"].every((item) => typeof item === "string")
    ) {
      return false;
    }
  }
  if (value["allowOverlaps"] !== undefined && typeof value["allowOverlaps"] !== "boolean") {
    return false;
  }
  if (value["strictMode"] !== undefined && typeof value["strictMode"] !== "boolean") {
    return false;
  }
  return true;
}

function appErrorResponse(error: AppError, status: number): NextResponse {
  return NextResponse.json({ ok: false, error }, { status });
}

/* -------------------------------------------------------------------------- */
/*  POST Handler                                                               */
/* -------------------------------------------------------------------------- */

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

  const customParamsObj = body["customParams"];
  let customParams: CustomCategorizationParams | undefined;
  if (customParamsObj !== undefined) {
    if (!isCustomCategorizationParams(customParamsObj)) {
      return appErrorResponse(
        createAppError("Invalid 'customParams' object in request body.", "ai/invalid-response", {
          httpStatus: 400,
        }),
        400
      );
    }
    customParams = {
      targetCategoryCount:
        typeof customParamsObj["targetCategoryCount"] === "number"
          ? customParamsObj["targetCategoryCount"]
          : undefined,
      customCategoryTitles: Array.isArray(customParamsObj["customCategoryTitles"])
        ? (customParamsObj["customCategoryTitles"] as string[])
        : undefined,
      allowOverlaps:
        typeof customParamsObj["allowOverlaps"] === "boolean"
          ? customParamsObj["allowOverlaps"]
          : false,
      strictMode:
        typeof customParamsObj["strictMode"] === "boolean"
          ? customParamsObj["strictMode"]
          : true,
    };
  }

  // Streaming mode (opt-in): emits NDJSON progress lines while the multi-batch
  // run executes, then a final `{"type":"result",...}` line. The default JSON
  // response is preserved for existing clients and `npm run test:api`.
  const wantsStream =
    request.nextUrl.searchParams.get("stream") === "1" ||
    (request.headers.get("accept") ?? "").includes("application/x-ndjson");

  if (wantsStream) {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller): void {
        const writeLine = (payload: unknown): void => {
          controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
        };

        void (async (): Promise<void> => {
          try {
            const result = await categorizeTracks(tracks, {
              apiKey,
              model,
              strategy: strategyVal,
              customParams,
              onProgress: (progress: CategorizeProgress): void => {
                writeLine({ type: "progress", ...progress });
              },
            });
            writeLine({ type: "result", ...result });
          } catch (err: unknown) {
            writeLine({
              type: "result",
              ok: false,
              error: createAppError(
                "Unexpected server error during AI categorization.",
                "ai/request-failed",
                { cause: err instanceof Error ? err.message : String(err), httpStatus: 500 },
              ),
            });
          } finally {
            controller.close();
          }
        })();
      },
    });

    return new NextResponse(stream, {
      status: 200,
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  }

  const result = await categorizeTracks(tracks, {
    apiKey,
    model,
    strategy: strategyVal,
    customParams,
  });

  if (!result.ok) {
    const status = result.error.httpStatus ?? 500;
    return appErrorResponse(result.error, status);
  }

  return NextResponse.json({ ok: true, value: result.value }, { status: 200 });
}
