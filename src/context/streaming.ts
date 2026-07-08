/**
 * Minimal NDJSON (newline-delimited JSON) stream reader for the dashboard's
 * long-running API calls (`/api/library?stream=1`, `/api/categorize?stream=1`).
 *
 * Each line the server writes is parsed as `unknown` and handed to `onLine`;
 * callers narrow the payload with their own type guards per the strict-typing
 * contract (no `any`).
 */

/**
 * Reads a streamed NDJSON response body to completion, invoking `onLine` for
 * every parsed line. Malformed lines are skipped rather than aborting the
 * stream. Throws only on network/reader failures.
 */
export async function readNdjsonStream(
  response: Response,
  onLine: (payload: unknown) => void,
): Promise<void> {
  if (response.body === null) {
    throw new Error("Response has no readable body stream.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const emit = (line: string): void => {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      return;
    }
    try {
      onLine(JSON.parse(trimmed) as unknown);
    } catch {
      // Skip malformed partial lines; the final result line is always complete.
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });

    let newlineIndex = buffer.indexOf("\n");
    while (newlineIndex !== -1) {
      emit(buffer.slice(0, newlineIndex));
      buffer = buffer.slice(newlineIndex + 1);
      newlineIndex = buffer.indexOf("\n");
    }
  }

  buffer += decoder.decode();
  emit(buffer);
}
