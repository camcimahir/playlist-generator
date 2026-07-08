/**
 * Standalone Security Verification Test for AI Endpoints.
 *
 * Verifies that unauthenticated requests to `/api/categorize` are physically blocked
 * with a 401 Unauthorized HTTP status and an AppError payload with code 'auth/unauthorized'.
 *
 * Run via: npx tsx src/lib/ai/__tests__/security-api.test.ts
 * or: npm run test:security
 */
import type { AppErrorCode } from "../../../types";

console.log("🚀 Initiating Security Verification Test for AI Endpoints...\n");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function runSecurityTest(): Promise<void> {
  const targetUrl = "http://127.0.0.1:3000/api/categorize";
  const payload = {
    tracks: [{ id: "test", name: "test" }],
    strategy: "mood",
  };

  console.log(`📡 Sending unauthenticated POST request to ${targetUrl}...`);
  console.log("   Crucially: No cookies or Authorization headers are attached.\n");

  const startTime = performance.now();
  let response: Response;

  try {
    response = await fetch(targetUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
  } catch (err: unknown) {
    console.error(
      "❌ [FAILED] Network request failed. Is the Next.js development server running ('npm run dev')?"
    );
    console.error("   Error details:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  const durationSeconds = ((performance.now() - startTime) / 1000).toFixed(2);
  console.log(
    `⏱️ Request completed in ${durationSeconds}s with HTTP status ${response.status} ${response.statusText}\n`
  );

  let responseText: string;
  let responseJson: unknown = null;
  try {
    responseText = await response.text();
    try {
      responseJson = JSON.parse(responseText);
    } catch {}
  } catch (err: unknown) {
    console.error("❌ [FAILED] Could not read response body:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  let failed = false;

  function assert(condition: boolean, message: string): void {
    if (!condition) {
      console.error(`❌ [FAILED] ${message}`);
      failed = true;
    } else {
      console.log(`   ✅ [PASSED] ${message}`);
    }
  }

  console.log("🔍 Running Security Shield & Error Payload Assertions...\n");

  // HTTP Check
  if (response.status !== 401) {
    console.error(`❌ [FAILED] HTTP Status Check: Expected status exactly 401, got ${response.status}.`);
    if (response.status === 200) {
      console.error("   🚨 CRITICAL: Security shield failed! Unauthenticated request returned 200 OK.");
    }
    failed = true;
  } else {
    console.log(`   ✅ [PASSED] HTTP Status Check: Response status is exactly 401 Unauthorized.`);
  }

  // Error Payload Check
  if (!isRecord(responseJson)) {
    console.error("❌ [FAILED] Error Payload Check: Response is not a valid JSON object.");
    failed = true;
  } else {
    const rawError = responseJson["error"];
    const errorObj: Record<string, unknown> = isRecord(rawError) ? rawError : responseJson;

    assert(
      errorObj["code"] === ("auth/unauthorized" as AppErrorCode),
      `Error code is exactly 'auth/unauthorized' (got: '${String(errorObj["code"])}')`
    );

    assert(
      typeof errorObj["message"] === "string" && (errorObj["message"] as string).length > 0,
      "Error payload includes a descriptive 'message' string"
    );

    assert(
      "httpStatus" in errorObj && (errorObj["httpStatus"] === 401 || errorObj["httpStatus"] === null),
      "Error payload matches AppError interface ('httpStatus' field present)"
    );

    assert(
      "retryAfterSeconds" in errorObj,
      "Error payload matches AppError interface ('retryAfterSeconds' field present)"
    );

    assert(
      typeof errorObj["retryable"] === "boolean",
      "Error payload matches AppError interface ('retryable' boolean present)"
    );

    assert(
      !("cause" in errorObj) || errorObj["cause"] !== undefined,
      "Error payload matches AppError interface ('cause' field present or omitted if undefined)"
    );

    assert(
      typeof errorObj["occurredAt"] === "string",
      "Error payload matches AppError interface ('occurredAt' timestamp string present)"
    );
  }

  console.log();

  if (failed) {
    console.error("❌ Security Verification Test failed.");
    console.error("   Actual HTTP Status:", response.status);
    console.error(
      "   Actual Payload Returned:",
      responseJson !== null ? JSON.stringify(responseJson, null, 2) : responseText
    );
    process.exit(1);
  } else {
    console.log("✨ Security Verification Test completed successfully! Unauthenticated requests are properly blocked.");
  }
}

void runSecurityTest();
