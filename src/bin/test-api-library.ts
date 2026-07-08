/**
 * Diagnostic test harness for `GET /api/library?mode=sources` and `POST /api/library`.
 * Tests the full server-side route handler, authentication resolution, and response serialization.
 *
 * Run with: npx tsx src/bin/test-api-library.ts
 */
import { NextRequest } from "next/server";
import { GET, POST } from "../app/api/library/route";
import { signCookieValue, SESSION_TOKENS_COOKIE } from "../lib/spotify/auth";
import { SPOTIFY_API_BASE_URL } from "../lib/spotify/config";

console.log("🚀 Initiating API Route Handler Diagnostics (/api/library?mode=sources)...\n");

const originalFetch = globalThis.fetch;

async function runTests(): Promise<void> {
  const secret = process.env.SPOTIFY_CLIENT_SECRET ?? "test_secret_key_at_least_32_chars_long_for_hmac";
  process.env.SPOTIFY_CLIENT_SECRET = secret;

  const mockTokens = {
    accessToken: "mock_access_token",
    refreshToken: "mock_refresh_token",
    tokenType: "Bearer",
    expiresAt: Date.now() + 3600000,
    scopes: ["user-library-read", "playlist-read-private", "playlist-read-collaborative"],
  };

  const signedCookie = await signCookieValue(JSON.stringify(mockTokens), secret);

  // Test Case A: GET /api/library?mode=sources
  console.log("🧪 Test Case A: Testing GET /api/library?mode=sources route handler...");
  globalThis.fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = input.toString();
    if (url.startsWith(`${SPOTIFY_API_BASE_URL}/me/tracks`)) {
      return new Response(
        JSON.stringify({ items: [], limit: 1, offset: 0, total: 350, next: null }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.startsWith(`${SPOTIFY_API_BASE_URL}/me/playlists`)) {
      return new Response(
        JSON.stringify({
          items: [
            { id: "pl_1", name: "AI Vibes", tracks: { total: 25 }, images: [] },
            { id: "pl_2", name: "Coding Beats", tracks: { total: 40 }, images: [] },
          ],
          limit: 50,
          offset: 0,
          total: 2,
          next: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(null, { status: 404 });
  };

  const getReq = new NextRequest("http://localhost:3000/api/library?mode=sources", {
    method: "GET",
    headers: { Cookie: `${SESSION_TOKENS_COOKIE}=${signedCookie}` },
  });

  const getRes = await GET(getReq);
  const getData = (await getRes.json()) as { ok?: boolean; value?: Array<{ id: string; name: string; trackCount: number }> };

  if (getRes.status !== 200 || !getData.ok || !Array.isArray(getData.value)) {
    console.error("❌ Test Case A failed: unexpected response", getRes.status, getData);
    process.exit(1);
  }

  if (getData.value.length !== 3 || getData.value[0]?.id !== "liked-songs" || getData.value[1]?.id !== "pl_1") {
    console.error("❌ Test Case A failed: unexpected payload data", getData.value);
    process.exit(1);
  }
  console.log("✅ Test Case A passed! (GET /api/library?mode=sources returns 200 with Liked Songs and Playlists)\n");

  // Test Case B: POST /api/library with { mode: "sources" }
  console.log("🧪 Test Case B: Testing POST /api/library with { mode: 'sources' } body...");
  const postReq = new NextRequest("http://localhost:3000/api/library", {
    method: "POST",
    headers: {
      Cookie: `${SESSION_TOKENS_COOKIE}=${signedCookie}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ mode: "sources" }),
  });

  const postRes = await POST(postReq);
  const postData = (await postRes.json()) as { ok?: boolean; value?: Array<{ id: string; name: string }> };

  if (postRes.status !== 200 || !postData.ok || !Array.isArray(postData.value) || postData.value.length !== 3) {
    console.error("❌ Test Case B failed: unexpected response", postRes.status, postData);
    process.exit(1);
  }
  console.log("✅ Test Case B passed! (POST /api/library handles mode=sources correctly)\n");

  // Test Case C: GET /api/library?mode=sources when Spotify returns 403 Forbidden
  console.log("🧪 Test Case C: Testing error surfacing when Spotify returns 403 Forbidden...");
  globalThis.fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = input.toString();
    if (url.startsWith(`${SPOTIFY_API_BASE_URL}/me/tracks`)) {
      return new Response(
        JSON.stringify({ error: { message: "Insufficient client scope", status: 403 } }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.startsWith(`${SPOTIFY_API_BASE_URL}/me/playlists`)) {
      return new Response(
        JSON.stringify({ error: { message: "Insufficient client scope for playlists", status: 403 } }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(null, { status: 404 });
  };

  const errReq = new NextRequest("http://localhost:3000/api/library?mode=sources", {
    method: "GET",
    headers: { Cookie: `${SESSION_TOKENS_COOKIE}=${signedCookie}` },
  });

  const errRes = await GET(errReq);
  const errData = (await errRes.json()) as { ok?: boolean; error?: { code?: string; message?: string; httpStatus?: number } };

  if (errRes.status !== 403 || errData.ok !== false || errData.error?.httpStatus !== 403) {
    console.error("❌ Test Case C failed: expected 403 error response, got", errRes.status, errData);
    process.exit(1);
  }
  console.log("✅ Test Case C passed! (Route handler cleanly surfaces 403 error status to client)\n");

  console.log("🎉 All API Route Handler Diagnostics Passed Cleanly!");
}

runTests()
  .catch((err: unknown) => {
    console.error("❌ Unhandled diagnostic test failure:", err);
    process.exit(1);
  })
  .finally(() => {
    globalThis.fetch = originalFetch;
  });
