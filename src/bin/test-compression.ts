/**
 * Physical Token Compression Sanity Checks & Byte Reduction Verification.
 *
 * Run with:  npm run test:compression
 */
import {
  chunkCompressedTracks,
  compressTracks,
  estimateTokens,
} from "../lib/ai/compression";
import type {
  ClusteringStrategy,
  IsoDateTimeString,
  SpotifyAlbumId,
  SpotifyArtistId,
  SpotifyTrack,
  SpotifyTrackId,
  SpotifyUri,
} from "../types";

console.log("🚀 Initiating Physical Token Compression Sanity Checks...\n");

// --- STEP 1: Generate 1,000 Realistic Mock Spotify Tracks ---
console.log("🧪 Step 1: Generating 1,000 realistic mock Spotify tracks...");

const mockTracks: SpotifyTrack[] = Array.from({ length: 1000 }, (_, i) => ({
  id: `track_${i}_${Math.random().toString(36).substring(2, 9)}` as SpotifyTrackId,
  uri: `spotify:track:track_${i}_${Math.random().toString(36).substring(2, 9)}` as SpotifyUri,
  name: `Super Long Track Title For Song Number ${i + 1} (Remastered Version 2024)`,
  artists: [
    {
      id: `artist_${i}` as SpotifyArtistId,
      name: `The Amazing Underground Artist ${i % 100}`,
      uri: `spotify:artist:artist_${i}` as SpotifyUri,
    },
    {
      id: `artist_feat_${i}` as SpotifyArtistId,
      name: `Featured Collaborator ${i % 50}`,
      uri: `spotify:artist:artist_feat_${i}` as SpotifyUri,
    },
  ],
  album: {
    id: `album_${i}` as SpotifyAlbumId,
    name: `An Incredible Album Title That Takes Up Space Vol. ${Math.floor(i / 10)}`,
    uri: `spotify:album:album_${i}` as SpotifyUri,
    releaseDate: `${1970 + (i % 55)}-06-15`,
    releaseDatePrecision: "day",
    images: [
      {
        url: "https://i.scdn.co/image/ab67616d0000b273abc1234567890abcdef12345",
        width: 640,
        height: 640,
      },
      {
        url: "https://i.scdn.co/image/ab67616d00001e02abc1234567890abcdef12345",
        width: 300,
        height: 300,
      },
    ],
  },
  durationMs: 210000 + ((i * 1500) % 180000),
  popularity: (i * 7) % 100,
  explicit: i % 3 === 0,
  isLocal: false,
  addedAt: "2026-07-05T21:00:00.000Z" as IsoDateTimeString,
  genres: [
    "indie rock",
    "modern alternative rock",
    "stomp and holler",
    "indietronica",
    "synthpop",
  ],
  audioFeatures: {
    acousticness: 0.123456789,
    danceability: 0.842391238,
    energy: 0.731238491,
    instrumentalness: 0.000123456,
    liveness: 0.152345678,
    loudness: -6.123456789,
    speechiness: 0.045678912,
    tempo: 124.005123456,
    key: i % 12,
    mode: i % 2 === 0 ? 1 : 0,
    timeSignature: 4,
    valence: 0.512345678,
  },
}));

const rawJson = JSON.stringify(mockTracks);
const rawBytes = Buffer.byteLength(rawJson, "utf8");
console.log(`✅ Generated 1,000 tracks. Raw uncompressed JSON size: ${(rawBytes / 1024).toFixed(2)} KB\n`);

// --- STEP 2: Verify >70% Byte Reduction & Zero Null Bloat Across Strategies ---
console.log("🧪 Step 2: Testing compression strategies & byte reduction thresholds...");

const strategies: readonly ClusteringStrategy[] = [
  "minimal",
  "mood",
  "sub-genre",
  "era",
  "sonic-profile",
  "hybrid",
];

for (const strategy of strategies) {
  const { compressed, lookup } = compressTracks(mockTracks, strategy);
  const compressedJson = JSON.stringify(compressed);
  const compressedBytes = Buffer.byteLength(compressedJson, "utf8");
  const reductionPct = ((rawBytes - compressedBytes) / rawBytes) * 100;

  console.log(`   Strategy [${strategy.padEnd(13)}]: ${(compressedBytes / 1024).toFixed(2)} KB (${reductionPct.toFixed(2)}% reduction)`);

  // Verify lookup table integrity
  if (lookup.size !== 1000 || lookup.get(1) !== mockTracks[0]?.id) {
    console.error(`❌ Test failed: Lookup table mapping mismatch for strategy "${strategy}".`);
    process.exitCode = 1;
  }

  // Verify threshold (>70% byte reduction)
  if (reductionPct <= 70) {
    console.error(`❌ Test failed: Strategy "${strategy}" only achieved ${reductionPct.toFixed(2)}% reduction (required >70%).`);
    process.exitCode = 1;
  }

  // Verify critical bug fix: zero null/undefined serialization for minimal strategy
  if (strategy === "minimal") {
    if (compressedJson.includes('"s":null') || compressedJson.includes('"s":undefined')) {
      console.error('❌ Test failed: Found serialized "s":null or "s":undefined in minimal strategy!');
      process.exitCode = 1;
    }
    if (compressedJson.includes('"g":null') || compressedJson.includes('"g":undefined') || compressedJson.includes('"g":')) {
      console.error('❌ Test failed: Found serialized genre keys in minimal strategy!');
      process.exitCode = 1;
    }
    console.log('     ✨ Verified: zero "s":null or "g" key bloat in minimal payload.');
  }

  // Verify sonic profile inclusion only when required
  const firstTrack = compressed[0];
  const requiresSonic = strategy === "sonic-profile" || strategy === "hybrid";
  if (requiresSonic && (!firstTrack?.s || firstTrack.s.length !== 3)) {
    console.error(`❌ Test failed: Strategy "${strategy}" failed to include 3-tuple sonic profile.`);
    process.exitCode = 1;
  } else if (!requiresSonic && firstTrack?.s !== undefined) {
    console.error(`❌ Test failed: Strategy "${strategy}" erroneously included sonic profile key.`);
    process.exitCode = 1;
  }
}
console.log();

// --- STEP 3: Verify Context Window Batch Chunking ---
console.log("🧪 Step 3: Verifying context-window batch chunking...");
const { compressed: minimalCompressed } = compressTracks(mockTracks, "minimal");
const totalEstimate = estimateTokens(minimalCompressed);
const maxTokensEstimate = 2000;
const chunks = chunkCompressedTracks(minimalCompressed, maxTokensEstimate);

console.log(`   Total estimated tokens for 1,000 minimal tracks: ~${totalEstimate}`);
console.log(`   Chunked into ${chunks.length} batches with maxTokensEstimate = ${maxTokensEstimate}`);

let totalChunkedTracks = 0;
for (let i = 0; i < chunks.length; i++) {
  const chunk = chunks[i];
  if (!chunk) continue;
  totalChunkedTracks += chunk.length;
  const chunkTokens = estimateTokens(chunk);
  if (chunkTokens > maxTokensEstimate + 100) {
    console.error(`❌ Test failed: Chunk ${i + 1} estimated at ${chunkTokens} tokens, exceeding limit.`);
    process.exitCode = 1;
  }
}

if (totalChunkedTracks !== 1000) {
  console.error(`❌ Test failed: Track count mismatch after chunking (${totalChunkedTracks} vs 1,000).`);
  process.exitCode = 1;
}
console.log("   ✨ Verified: all 1,000 tracks preserved across well-bounded context chunks.\n");

if (process.exitCode === 1) {
  console.error("❌ One or more physical compression sanity checks failed.");
  process.exit(1);
}

console.log("✅ All physical token compression sanity checks & byte reduction thresholds passed.");
