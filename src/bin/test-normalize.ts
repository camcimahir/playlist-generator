/**
 * Physical normalization pipeline sanity checks.
 *
 * Run with:  npm run test:step3
 * Or harness only:  npm run test:normalize
 */
import {
  normalizeAudioFeatures,
  normalizePaginated,
  normalizeTrack,
} from "../lib/spotify/normalize";

console.log("🚀 Initiating Physical Normalization Pipeline Sanity Checks...\n");

// --- CASE A: Damaged object structure (missing duration_ms and required nested fields) ---
const corruptedTrackPayload = {
  id: "track_47abc99",
  name: "Glitch In The System",
  album: { name: "Nebula Drive" },
  artists: [{ name: "Cyberpunk Echoes" }],
};

console.log("🧪 Test Case A: Parsing broken track signature...");
const trackResult = normalizeTrack(corruptedTrackPayload);

if (!trackResult.ok) {
  console.log("✅ Caught expected fault!");
  console.log(`   Error Code:    [${trackResult.error.code}]`);
  console.log(`   Error Message: ${trackResult.error.message}\n`);
} else {
  console.error("❌ Test failed: system bypassed structural schema validation.");
  process.exitCode = 1;
}

// --- CASE B: Valid audio-features payload ---
const validFeaturesPayload = {
  acousticness: 0.00242,
  danceability: 0.842,
  energy: 0.731,
  instrumentalness: 0.00686,
  liveness: 0.0866,
  loudness: -5.883,
  speechiness: 0.0556,
  tempo: 124.005,
  key: 9,
  mode: 0,
  time_signature: 4,
  valence: 0.428,
};

console.log("🧪 Test Case B: Parsing sound spectral data...");
const featureResult = normalizeAudioFeatures(validFeaturesPayload);

if (featureResult.ok) {
  console.log("✅ Success! Payload converted successfully.");
  console.log(`   Tempo field resolved:     ${featureResult.value.tempo} BPM`);
  console.log(`   Danceability resolved:    ${featureResult.value.danceability}\n`);
} else {
  console.error(
    `❌ Test failed: legitimate parameters were dropped. Exception: ${featureResult.error.message}`,
  );
  process.exitCode = 1;
}

// --- CASE C: Paginated saved-tracks page with one valid item ---
const validSavedTrackItem = {
  added_at: "2026-07-04T08:00:00.000Z",
  track: {
    id: "track_47abc99",
    uri: "spotify:track:track_47abc99",
    name: "Glitch In The System",
    duration_ms: 240_000,
    popularity: 50,
    explicit: false,
    is_local: false,
    artists: [
      {
        id: "artist_1",
        name: "Cyberpunk Echoes",
        uri: "spotify:artist:artist_1",
      },
    ],
    album: {
      id: "album_1",
      name: "Nebula Drive",
      uri: "spotify:album:album_1",
      release_date: "2024",
      release_date_precision: "year",
      images: [],
    },
  },
};

const paginatedPayload = {
  items: [validSavedTrackItem],
  limit: 50,
  offset: 0,
  total: 1,
  next: null,
};

console.log("🧪 Test Case C: Parsing paginated saved-tracks page...");
const pageResult = normalizePaginated(paginatedPayload, (item) => normalizeTrack(item));

if (pageResult.ok) {
  const firstTrack = pageResult.value.items[0];
  console.log("✅ Success! Pagination envelope normalized.");
  console.log(`   Page total:               ${pageResult.value.total}`);
  console.log(`   First track branded id:   "${firstTrack?.id ?? "missing"}"`);
  console.log(`   First track title:        ${firstTrack?.name ?? "missing"}\n`);
} else {
  console.error(
    `❌ Test failed: valid pagination payload rejected. Exception: ${pageResult.error.message}`,
  );
  process.exitCode = 1;
}

if (process.exitCode === 1) {
  console.error("❌ One or more sanity checks failed.");
  process.exit(1);
}

console.log("✅ All normalization sanity checks passed.");
