/**
 * `GET /api/mock/rate-limit`
 *
 * Simulates an overloaded Spotify API server that rejects requests 1 and 2 with
 * HTTP 429 and Retry-After: "3", then succeeds on request 3.
 */
import { NextResponse, type NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

let attemptCount = 0;

export async function GET(request: NextRequest): Promise<NextResponse> {
  void request;
  attemptCount += 1;

  if (attemptCount <= 2) {
    console.warn(`[Mock Server] Rejecting request #${attemptCount} with 429. Instructing 3s wait.`);
    return NextResponse.json(
      { error: "Too Many Requests" },
      {
        status: 429,
        headers: {
          "Retry-After": "3",
        },
      },
    );
  }

  console.log(`[Mock Server] Request #${attemptCount} succeeded!`);
  attemptCount = 0;
  return NextResponse.json(
    { success: true, message: "Mock track data retrieved!" },
    { status: 200 },
  );
}
