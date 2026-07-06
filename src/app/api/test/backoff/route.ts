/**
 * `GET /api/test/backoff`
 *
 * Test trigger endpoint that executes our `spotifyFetch` wrapper against
 * the local mock rate-limit endpoint (`/api/mock/rate-limit`) and records
 * duration and final result.
 */
import { NextResponse, type NextRequest } from "next/server";
import { spotifyFetch } from "@/lib/spotify/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface MockRateLimitPayload {
  readonly success: boolean;
  readonly message: string;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  void request;
  console.log("[Test Backoff] Starting rate limit backoff test...");
  const startTime = Date.now();

  const result = await spotifyFetch<MockRateLimitPayload>(
    "http://127.0.0.1:3000/api/mock/rate-limit",
    { method: "GET" },
  );

  const durationSeconds = ((Date.now() - startTime) / 1000).toFixed(2);
  console.log(`[Test Backoff] Test completed in ${durationSeconds}s`);

  return NextResponse.json(
    {
      durationSeconds,
      result,
    },
    { status: 200 },
  );
}
