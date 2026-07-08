/**
 * End-to-end subsystem boundary verification for the AI playlist pipeline.
 *
 * Run with:  npx tsx src/scripts/verifyPipeline.ts
 *
 * Exercises, in order (see ARCHITECTURE.md §3, §5, §6):
 *   1. NORMALIZATION  — 500 mocked raw Spotify saved-track payloads narrowed
 *      through `lib/spotify/normalize` (plus rejection of malformed payloads
 *      and graceful pagination-envelope skipping).
 *   2. COMPRESSION    — `SpotifyTrack[]` → `CompressedTrack[]` projection,
 *      ref/lookup integrity, strategy-conditional fields, token estimation,
 *      and context-window chunking.
 *   3. PARSE          — a simulated LLM JSON response (fenced + trailing
 *      prose variants) validated by `lib/ai/parse`, ref → SpotifyTrackId
 *      mapping, duplicate skipping, 100% library accounting, and
 *      `ai/invalid-response` rejection paths.
 *   4. EXPORT         — `lib/spotify/playlists` against a mocked global
 *      `fetch`: ≤100-URI batches, canonical `/items` endpoint (never
 *      `/tracks`), `POST /me/playlists` with `public: true`, URI formatting.
 *
 * Logs strict [PASS]/[FAIL] checkpoints and exits 0 only if every check passes.
 * No network access, no secrets — `fetch` is fully mocked.
 */
import type {
  AppError,
  CategoryId,
  CompressedTrack,
  PlaylistCategory,
  SpotifyTrack,
  SpotifyTrackId,
} from "@/types";
import {
  normalizePaginated,
  normalizeSpotifyTrack,
} from "@/lib/spotify/normalize";
import {
  chunkCompressedTracks,
  compressTracks,
  estimateTokens,
  getReleaseYear,
} from "@/lib/ai/compression";
import { parseClusterRecommendation } from "@/lib/ai/parse";
import {
  addTracksToPlaylist,
  createPlaylist,
  exportPlaylistCategory,
} from "@/lib/spotify/playlists";

/* -------------------------------------------------------------------------- */
/*  Checkpoint harness                                                         */
/* -------------------------------------------------------------------------- */

let passCount = 0;
let failCount = 0;

function check(label: string, condition: boolean, detail?: string): void {
  if (condition) {
    passCount += 1;
    console.log(`[PASS] ${label}`);
  } else {
    failCount += 1;
    console.error(`[FAIL] ${label}${detail !== undefined ? ` — ${detail}` : ""}`);
  }
}

function section(title: string): void {
  console.log(`\n───── ${title} ─────`);
}

function at<T>(items: readonly T[], index: number): T {
  const value = items[index];
  if (value === undefined) {
    throw new Error(`Expected element at index ${index} but array has ${items.length} items`);
  }
  return value;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAppErrorLike(value: unknown): value is AppError {
  return isObjectRecord(value) && typeof value.code === "string" && typeof value.message === "string";
}

function expectInvalidResponse(label: string, run: () => void): void {
  try {
    run();
    check(label, false, "expected an ai/invalid-response AppError to be thrown, but the call succeeded");
  } catch (err: unknown) {
    check(
      label,
      isAppErrorLike(err) && err.code === "ai/invalid-response",
      `threw an unexpected value: ${JSON.stringify(err)}`,
    );
  }
}

/* -------------------------------------------------------------------------- */
/*  Mock data generation (deterministic — no RNG)                              */
/* -------------------------------------------------------------------------- */

const TRACK_COUNT = 500;

const GENRE_POOL: readonly string[] = [
  "indie rock",
  "synthpop",
  "lo-fi",
  "jazz fusion",
  "techno",
  "folk",
  "hip hop",
  "ambient",
];

interface MockRawAudioFeatures {
  readonly acousticness: number | null;
  readonly danceability: number | null;
  readonly energy: number | null;
  readonly instrumentalness: number | null;
  readonly liveness: number | null;
  readonly loudness: number | null;
  readonly speechiness: number | null;
  readonly tempo: number | null;
  readonly key: number | null;
  readonly mode: 0 | 1 | null;
  readonly time_signature: number | null;
  readonly valence: number | null;
}

interface MockRawArtist {
  readonly id: string;
  readonly name: string;
  readonly uri: string;
  readonly genres?: readonly string[];
}

interface MockRawAlbum {
  readonly id: string;
  readonly name: string;
  readonly uri: string;
  readonly release_date: string;
  readonly release_date_precision: "year" | "month" | "day";
  readonly images?: readonly { url: string; width: number | null; height: number | null }[];
}

interface MockRawTrack {
  readonly id: string;
  readonly uri: string;
  readonly name: string;
  readonly artists: readonly MockRawArtist[];
  readonly album: MockRawAlbum;
  readonly duration_ms: number;
  readonly popularity?: number;
  readonly explicit: boolean;
  readonly is_local: boolean;
  readonly audio_features?: MockRawAudioFeatures;
}

interface MockRawSavedItem {
  readonly added_at: string;
  readonly track: MockRawTrack;
}

function pad4(value: number): string {
  return String(value).padStart(4, "0");
}

function buildAudioFeatures(i: number): MockRawAudioFeatures {
  return {
    acousticness: ((i * 3) % 100) / 100,
    danceability: ((i * 13) % 100) / 100,
    energy: (i % 100) / 100,
    instrumentalness: ((i * 5) % 100) / 100,
    liveness: ((i * 11) % 100) / 100,
    loudness: -((i % 40) + 1),
    speechiness: ((i * 17) % 100) / 100,
    tempo: i % 50 === 0 ? null : 60 + (i % 120),
    key: (i % 13) - 1,
    mode: 0,
    time_signature: 3 + (i % 5),
    valence: ((i * 7) % 100) / 100,
  };
}

function buildMockSavedItem(i: number): MockRawSavedItem {
  const year = 1960 + (i % 65);
  const precisionIndex = i % 3;
  const releaseDate =
    precisionIndex === 0 ? `${year}` : precisionIndex === 1 ? `${year}-06` : `${year}-03-15`;
  const precision: "year" | "month" | "day" =
    precisionIndex === 0 ? "year" : precisionIndex === 1 ? "month" : "day";

  const artist: MockRawArtist = {
    id: `art${pad4(i % 40)}`,
    name: `Artist ${i % 40}`,
    uri: `spotify:artist:art${pad4(i % 40)}`,
    genres: GENRE_POOL.slice(0, i % 7),
  };

  const album: MockRawAlbum = {
    id: `alb${pad4(i)}`,
    name: `Album ${i}`,
    uri: `spotify:album:alb${pad4(i)}`,
    release_date: releaseDate,
    release_date_precision: precision,
    ...(i % 10 === 0
      ? {}
      : { images: [{ url: `https://img.invalid/${i}.jpg`, width: 300, height: 300 }] }),
  };

  return {
    added_at: new Date(Date.UTC(2025, 0, 1 + i)).toISOString(),
    track: {
      id: `trk${pad4(i)}`,
      uri: `spotify:track:trk${pad4(i)}`,
      name: `Track ${pad4(i)}`,
      artists: [artist],
      album,
      duration_ms: 120_000 + i * 137,
      ...(i % 25 === 0 ? {} : { popularity: i % 101 }),
      explicit: i % 9 === 0,
      is_local: i % 100 === 0,
      ...(i % 2 === 0 ? { audio_features: buildAudioFeatures(i) } : {}),
    },
  };
}

/* -------------------------------------------------------------------------- */
/*  1. Normalization narrowing                                                 */
/* -------------------------------------------------------------------------- */

function runNormalizationChecks(): SpotifyTrack[] {
  section("1. NORMALIZATION — unknown payload → strict SpotifyTrack narrowing");

  const tracks: SpotifyTrack[] = [];
  let failures = 0;
  for (let i = 0; i < TRACK_COUNT; i += 1) {
    const result = normalizeSpotifyTrack(buildMockSavedItem(i));
    if (result.ok) {
      tracks.push(result.value);
    } else {
      failures += 1;
    }
  }

  check(
    `all ${TRACK_COUNT} mocked saved-track payloads narrow to SpotifyTrack`,
    failures === 0 && tracks.length === TRACK_COUNT,
    `${failures} payloads were rejected`,
  );

  const first = at(tracks, 0);
  check(
    "field mapping: id / uri / name / duration_ms → durationMs",
    first.id === "trk0000" &&
      first.uri === "spotify:track:trk0000" &&
      first.name === "Track 0000" &&
      first.durationMs === 120_000,
  );
  check(
    "field mapping: added_at → addedAt (ISO)",
    first.addedAt === "2025-01-01T00:00:00.000Z",
    `got ${first.addedAt}`,
  );
  check(
    "genre hydration from artist objects (i=13 → 6 genres)",
    at(tracks, 13).genres.length === 6,
    `got ${at(tracks, 13).genres.length}`,
  );
  check(
    "omitted popularity defaults to 0; present popularity preserved",
    at(tracks, 25).popularity === 0 && at(tracks, 26).popularity === 26,
  );
  const withFeatures = tracks.filter((t) => t.audioFeatures !== null).length;
  check(
    "audio features hydrated for exactly the 250 even-index tracks",
    withFeatures === 250,
    `got ${withFeatures}`,
  );

  const template = buildMockSavedItem(3);
  const emptyArtists: unknown = { added_at: template.added_at, track: { ...template.track, artists: [] } };
  check("narrowing rejects a track with an empty artists array", !normalizeSpotifyTrack(emptyArtists).ok);

  const nullTrack: unknown = { added_at: template.added_at, track: null };
  check("narrowing rejects a saved-track wrapper with a null (catalog-removed) track", !normalizeSpotifyTrack(nullTrack).ok);

  const badFeatures: unknown = {
    added_at: template.added_at,
    track: { ...template.track, audio_features: { ...buildAudioFeatures(4), key: 15 } },
  };
  check("narrowing rejects out-of-range audio features (key: 15)", !normalizeSpotifyTrack(badFeatures).ok);

  check("narrowing rejects a non-object payload", !normalizeSpotifyTrack(42).ok);

  const page: unknown = {
    items: [buildMockSavedItem(0), null, { added_at: "2025-01-01T00:00:00.000Z", track: { bad: true } }, buildMockSavedItem(1)],
    limit: 50,
    offset: 0,
    total: 4,
    next: "https://api.spotify.com/v1/me/tracks?offset=50",
  };
  const pageResult = normalizePaginated(page, (item) => normalizeSpotifyTrack(item));
  check(
    "normalizePaginated skips null/invalid items and preserves the envelope",
    pageResult.ok &&
      pageResult.value.items.length === 2 &&
      pageResult.value.total === 4 &&
      pageResult.value.limit === 50 &&
      pageResult.value.next === "https://api.spotify.com/v1/me/tracks?offset=50",
  );
  check("normalizePaginated rejects a malformed pagination envelope", !normalizePaginated({ items: "nope" }, (item) => normalizeSpotifyTrack(item)).ok);

  return tracks;
}

/* -------------------------------------------------------------------------- */
/*  2. Token compression + chunking                                            */
/* -------------------------------------------------------------------------- */

interface CompressionArtifacts {
  readonly compressed: readonly CompressedTrack[];
  readonly lookup: ReadonlyMap<number, SpotifyTrackId>;
}

function runCompressionChecks(tracks: readonly SpotifyTrack[]): CompressionArtifacts {
  section("2. COMPRESSION — SpotifyTrack[] → CompressedTrack[] + chunking");

  check(
    "getReleaseYear handles YYYY / YYYY-MM-DD / garbage",
    getReleaseYear("1999-05-01") === 1999 && getReleaseYear("2005") === 2005 && getReleaseYear("abc") === 0 && getReleaseYear("") === 0,
  );

  const { compressed, lookup } = compressTracks(tracks, "hybrid");
  check(
    `hybrid compression yields ${TRACK_COUNT} CompressedTracks and a full lookup table`,
    compressed.length === TRACK_COUNT && lookup.size === TRACK_COUNT,
  );
  check(
    "refs are sequential 1..500 and lookup maps refs back to branded track ids",
    compressed.every((c, idx) => c.ref === idx + 1) &&
      lookup.get(1) === "trk0000" &&
      lookup.get(500) === "trk0499",
  );

  const c0 = at(compressed, 0);
  check(
    "projection: t / a / y populated from name, primary artist, release year",
    c0.t === "Track 0000" && c0.a === "Artist 0" && c0.y === 1960 && at(compressed, 2).y === 1962,
  );

  const withSonic = compressed.filter((c) => c.s !== undefined).length;
  check(
    "sonic fingerprint `s` present only for tracks with audio features under hybrid (250)",
    withSonic === 250,
    `got ${withSonic}`,
  );
  check(
    "`s` omitted entirely under the mood strategy",
    compressTracks(tracks, "mood").compressed.every((c) => c.s === undefined),
  );
  check(
    "`g` omitted entirely under the minimal strategy",
    compressTracks(tracks, "minimal").compressed.every((c) => c.g === undefined),
  );
  const hybridG = at(compressed, 13).g;
  const subGenreG = at(compressTracks(tracks, "sub-genre").compressed, 13).g;
  check(
    "genre hints capped at 3 (hybrid) and 5 (sub-genre) for a 6-genre track",
    hybridG !== undefined && hybridG.length === 3 && subGenreG !== undefined && subGenreG.length === 5,
  );

  const singleEstimate = estimateTokens(c0);
  check(
    "estimateTokens matches ceil(jsonLength / 3) and is positive",
    singleEstimate > 0 && singleEstimate === Math.ceil(JSON.stringify(c0).length / 3),
  );

  const budget = 2500;
  const chunks = chunkCompressedTracks(compressed, budget);
  check("chunking splits 500 tracks into multiple context-window batches", chunks.length > 1, `got ${chunks.length} chunk(s)`);
  check(
    `every chunk's accumulated token estimate stays within the ${budget}-token budget`,
    chunks.every((chunk) => chunk.reduce((sum, item) => sum + estimateTokens(item), 0) <= budget),
  );
  const flat = chunks.flat();
  check(
    "chunking preserves track count and original ref order",
    flat.length === TRACK_COUNT && flat.every((c, idx) => c.ref === idx + 1),
  );
  check("chunking an empty list returns zero chunks", chunkCompressedTracks([], budget).length === 0);
  const clamped = chunkCompressedTracks(compressed, 0);
  check(
    "non-positive budget clamps to a safe floor without dropping tracks",
    clamped.length > 0 && clamped.every((chunk) => chunk.length > 0) && clamped.flat().length === TRACK_COUNT,
  );

  return { compressed, lookup };
}

/* -------------------------------------------------------------------------- */
/*  3. Simulated LLM response → parse/validation                               */
/* -------------------------------------------------------------------------- */

function runParseChecks(lookup: ReadonlyMap<number, SpotifyTrackId>): void {
  section("3. PARSE — simulated LLM JSON → validated ClusterRecommendation");

  const categoryNames: readonly string[] = [
    "High Energy Anthems",
    "Mellow Evenings",
    "Retro Gold",
    "Focus Flow",
    "Dancefloor Ready",
  ];

  // Five categories of 90 refs each covering refs 1..450. Category 2 also
  // sneaks in a cross-category duplicate (ref 1) and repeats its own first
  // ref, both of which the parser must silently skip. Refs 451..480 are
  // explicitly unassigned; 481..500 are omitted so the parser must
  // auto-account for them.
  const rawCategories: Record<string, unknown>[] = categoryNames.map((name, ci) => {
    const start = ci * 90 + 1;
    const refs: number[] = [];
    if (ci === 1) {
      refs.push(1);
    }
    for (let r = start; r < start + 90; r += 1) {
      refs.push(r);
    }
    if (ci === 1) {
      refs.push(start);
    }
    const cat: Record<string, unknown> = {
      name: ` ${name} `,
      description: `Auto-generated grouping ${ci + 1}.`,
    };
    if (ci === 4) {
      cat.refs = refs;
    } else if (ci === 3) {
      cat.trackIds = refs;
    } else {
      cat.trackRefs = refs;
    }
    if (ci === 2) {
      cat.confidence = 1.7;
    } else if (ci === 3) {
      cat.confidenceScore = 0.65;
    } else {
      cat.confidence = 0.9;
    }
    if (ci === 0) {
      cat.accentColor = "#ff5533";
    }
    return cat;
  });

  const unassignedRefs: number[] = [];
  for (let r = 451; r <= 480; r += 1) {
    unassignedRefs.push(r);
  }

  const mockResponse = {
    categories: rawCategories,
    unassignedTrackRefs: unassignedRefs,
    summary: "Organized 500 tracks into 5 cohesive playlists.",
  };
  const fencedLlmText = "```json\n" + JSON.stringify(mockResponse) + "\n```";

  const rec = parseClusterRecommendation(fencedLlmText, lookup, "hybrid", {
    model: "mock-llm",
    usage: { promptTokens: 1200, completionTokens: 800, totalTokens: 2000 },
  });

  check("markdown-fenced JSON response parses into a ClusterRecommendation", rec.strategy === "hybrid" && rec.model === "mock-llm");
  check("all 5 categories retained with exactly 90 tracks each (duplicates skipped)", rec.categories.length === 5 && rec.categories.every((cat) => cat.trackIds.length === 90));
  check(
    "refs map back to canonical branded SpotifyTrackIds via the compression lookup",
    at(at(rec.categories, 0).trackIds, 0) === lookup.get(1) && at(at(rec.categories, 4).trackIds, 89) === lookup.get(450),
  );

  const ref1Id = lookup.get(1);
  const ref1Occurrences = rec.categories.reduce(
    (count, cat) => count + cat.trackIds.filter((id) => id === ref1Id).length,
    0,
  );
  check("cross-category duplicate ref assigned exactly once (allowOverlaps: false)", ref1Occurrences === 1);
  check(
    "explicit (30) + model-omitted (20) refs land in unassignedTrackIds",
    rec.unassignedTrackIds.length === 50,
    `got ${rec.unassignedTrackIds.length}`,
  );

  const allIds = new Set<string>();
  for (const cat of rec.categories) {
    for (const id of cat.trackIds) {
      allIds.add(id);
    }
  }
  for (const id of rec.unassignedTrackIds) {
    allIds.add(id);
  }
  check("100% library accounting: every one of the 500 tracks appears exactly once", allIds.size === TRACK_COUNT);

  check("category name trimmed and accent color captured", at(rec.categories, 0).name === "High Energy Anthems" && at(rec.categories, 0).color === "#ff5533");
  check(
    "confidence clamped to [0,1] and confidenceScore alias honored",
    at(rec.categories, 2).confidence === 1 && at(rec.categories, 3).confidence === 0.65,
  );
  check("summary and token usage propagated", rec.summary === "Organized 500 tracks into 5 cohesive playlists." && rec.usage.totalTokens === 2000);

  const proseWrapped =
    JSON.stringify({ categories: [{ name: "Tiny", trackRefs: [1, 2, 3] }], summary: "ok" }) +
    "\n\nLet me know if you'd like any adjustments!";
  const proseRec = parseClusterRecommendation(proseWrapped, lookup, "mood");
  check(
    "trailing conversational prose after the JSON object is stripped before parsing",
    at(proseRec.categories, 0).trackIds.length === 3 && proseRec.unassignedTrackIds.length === TRACK_COUNT - 3,
  );

  expectInvalidResponse("non-existent track ref raises ai/invalid-response", () => {
    parseClusterRecommendation({ categories: [{ name: "Ghost", trackRefs: [9999] }] }, lookup, "mood");
  });
  expectInvalidResponse("malformed JSON string raises ai/invalid-response", () => {
    parseClusterRecommendation("{ this is not json", lookup, "mood");
  });
  expectInvalidResponse("non-object JSON root raises ai/invalid-response", () => {
    parseClusterRecommendation("[1,2,3]", lookup, "mood");
  });
  expectInvalidResponse("missing 'categories' array raises ai/invalid-response", () => {
    parseClusterRecommendation({ summary: "no categories here" }, lookup, "mood");
  });
}

/* -------------------------------------------------------------------------- */
/*  4. Export chunking against a mocked fetch                                  */
/* -------------------------------------------------------------------------- */

interface CapturedRequest {
  readonly url: string;
  readonly method: string;
  readonly body: string;
}

function parseUrisBody(body: string): readonly string[] | null {
  const parsed: unknown = JSON.parse(body);
  if (!isObjectRecord(parsed)) {
    return null;
  }
  const uris = parsed.uris;
  if (Array.isArray(uris) && uris.every((u): u is string => typeof u === "string")) {
    return uris;
  }
  return null;
}

async function runExportChecks(tracks: readonly SpotifyTrack[]): Promise<void> {
  section("4. EXPORT — playlist creation + ≤100-URI batch chunking (mocked fetch)");

  // Deliberately not a credential: the mocked fetch below never leaves the
  // process, so no real token is needed or read.
  const bearer = "not-a-real-token";
  const captured: CapturedRequest[] = [];

  const jsonResponse = (payload: unknown, status: number): Response =>
    new Response(JSON.stringify(payload), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  const mockFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : "";
    captured.push({ url, method, body });

    if (url.endsWith("/me/playlists") && method === "POST") {
      return jsonResponse({ id: "pl_mock_1", name: "Verification Export", uri: "spotify:playlist:pl_mock_1" }, 201);
    }
    if (/\/playlists\/[^/]+\/items$/.test(url) && method === "POST") {
      return jsonResponse({ snapshot_id: `snap_${captured.length}` }, 201);
    }
    return jsonResponse({ error: { status: 404, message: `verifyPipeline mock received unexpected request: ${method} ${url}` } }, 404);
  };

  const originalFetch = globalThis.fetch;
  const originalLog = console.log;
  globalThis.fetch = mockFetch as typeof globalThis.fetch;
  // spotifyFetch and the track batcher log verbosely on every request; keep
  // the checkpoint output readable while the mock is active.
  console.log = (): void => {};

  try {
    /* -- createPlaylist ---------------------------------------------------- */
    captured.length = 0;
    const createResult = await createPlaylist("user1", { name: "Verification Export" }, bearer);
    console.log = originalLog;
    check("createPlaylist targets POST /me/playlists and returns the normalized ref", createResult.ok && createResult.value.id === "pl_mock_1" && at(captured, 0).url.endsWith("/me/playlists") && at(captured, 0).method === "POST");
    const createBody: unknown = JSON.parse(at(captured, 0).body);
    check(
      "createPlaylist defaults to public: true when isPublic is omitted",
      isObjectRecord(createBody) && createBody.public === true && createBody.name === "Verification Export",
    );

    /* -- addTracksToPlaylist chunking -------------------------------------- */
    const rawIds: string[] = [];
    for (let i = 0; i < 244; i += 1) {
      rawIds.push(`vt${String(i).padStart(3, "0")}`);
    }
    const mixedInput: string[] = [
      ...rawIds,
      "spotify:track:pre000",
      "spotify:track:pre001",
      "spotify:track:pre002",
      "spotify:track:pre003",
      "spotify:track:pre004",
      "spotify:episode:ep001",
      "   ",
    ];

    captured.length = 0;
    console.log = (): void => {};
    const addResult = await addTracksToPlaylist("pl_mock_add", mixedInput, bearer);
    console.log = originalLog;

    check("250 valid URIs produce exactly 3 batched POST requests", captured.length === 3, `got ${captured.length}`);
    check(
      "every batch targets the canonical /items endpoint — never /tracks",
      captured.every((r) => /\/playlists\/pl_mock_add\/items$/.test(r.url)) && captured.every((r) => !r.url.includes("/tracks")),
    );

    const batches = captured.map((r) => parseUrisBody(r.body));
    const batchSizes = batches.map((b) => (b === null ? -1 : b.length));
    check(
      "batch sizes respect the 100-URI Spotify limit: [100, 100, 50]",
      batchSizes.length === 3 && batchSizes[0] === 100 && batchSizes[1] === 100 && batchSizes[2] === 50,
      `got [${batchSizes.join(", ")}]`,
    );

    const allUris = batches.flatMap((b) => b ?? []);
    check(
      "raw ids prefixed to spotify:track:, existing URIs untouched, whitespace filtered",
      allUris.length === 250 &&
        allUris.every((u) => u.startsWith("spotify:")) &&
        allUris.filter((u) => u.startsWith("spotify:track:")).length === 249 &&
        allUris.includes("spotify:track:vt000") &&
        allUris.includes("spotify:episode:ep001"),
    );
    check(
      "addTracksToPlaylist returns one snapshot id per batch",
      addResult.ok && addResult.value.length === 3 && addResult.value.every((s) => s.startsWith("snap_")),
    );

    /* -- empty input short-circuits ---------------------------------------- */
    captured.length = 0;
    const emptyResult = await addTracksToPlaylist("pl_mock_add", [], bearer);
    check("empty URI list short-circuits without any network request", emptyResult.ok && emptyResult.value.length === 0 && captured.length === 0);

    /* -- exportPlaylistCategory end-to-end ---------------------------------- */
    const category: PlaylistCategory = {
      id: "cat_export_1" as CategoryId,
      name: "Verification Export",
      description: "Category used to verify export chunking.",
      trackIds: tracks.slice(0, 150).map((t) => t.id),
      strategy: "hybrid",
      confidence: 0.95,
      color: null,
      isConfirmed: true,
      exportedPlaylistId: null,
    };

    captured.length = 0;
    console.log = (): void => {};
    const exportResult = await exportPlaylistCategory("user1", category, bearer);
    console.log = originalLog;

    check(
      "exportPlaylistCategory: 150 tracks → 1 create + 2 add-item requests",
      captured.length === 3 && at(captured, 0).url.endsWith("/me/playlists") && at(captured, 1).url.endsWith("/items") && at(captured, 2).url.endsWith("/items"),
      `got ${captured.length} request(s)`,
    );
    check(
      "exportPlaylistCategory stamps the exported playlist id onto the category",
      exportResult.ok && exportResult.value.exportedPlaylistId === "pl_mock_1",
    );
  } finally {
    console.log = originalLog;
    globalThis.fetch = originalFetch;
  }
}

/* -------------------------------------------------------------------------- */
/*  Entrypoint                                                                 */
/* -------------------------------------------------------------------------- */

async function main(): Promise<void> {
  console.log("verifyPipeline — subsystem boundary verification (500 mocked tracks)");

  const tracks = runNormalizationChecks();
  const { lookup } = runCompressionChecks(tracks);
  runParseChecks(lookup);
  await runExportChecks(tracks);

  console.log("\n==================== SUMMARY ====================");
  console.log(`PASS: ${passCount}   FAIL: ${failCount}   TOTAL: ${passCount + failCount}`);
  if (failCount === 0) {
    console.log("RESULT: ALL SUBSYSTEM BOUNDARIES PASS");
    process.exit(0);
  }
  console.error("RESULT: FAILURES DETECTED");
  process.exit(1);
}

main().catch((err: unknown) => {
  console.error("[FATAL] Unhandled error during verification:", err);
  process.exit(1);
});
