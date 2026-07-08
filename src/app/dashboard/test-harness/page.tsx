"use client";

import { useState, type ReactElement } from "react";
import { Header, Footer } from "@/components/common";
import { RecommendationPanel } from "@/components/dashboard";
import type {
  AudioFeatures,
  CategoryId,
  ClusterRecommendation,
  IsoDateTimeString,
  PlaylistCategory,
  SpotifyAlbumId,
  SpotifyArtistId,
  SpotifyTrack,
  SpotifyTrackId,
  SpotifyUri,
} from "@/types";

/**
 * Realistic artist pools for synthesizing mock track metadata.
 */
const CARDIO_ARTISTS = [
  "Dua Lipa",
  "Calvin Harris",
  "The Weeknd",
  "David Guetta",
  "Tiësto",
  "Avicii",
  "Swedish House Mafia",
  "Martin Garrix",
  "Fisher",
  "Peggy Gou",
  "Fred again..",
  "Skrillex",
];

const CHILL_ARTISTS = [
  "Lana Del Rey",
  "Joji",
  "Phoebe Bridgers",
  "Bon Iver",
  "Frank Ocean",
  "Billie Eilish",
  "The 1975",
  "SZA",
  "Cigarettes After Sex",
  "Beach House",
  "Mitski",
  "Mac DeMarco",
];

const HIPHOP_ARTISTS = [
  "Nas",
  "Wu-Tang Clan",
  "The Notorious B.I.G.",
  "2Pac",
  "A Tribe Called Quest",
  "Mobb Deep",
  "OutKast",
  "Dr. Dre",
  "Snoop Dogg",
  "Ice Cube",
  "Lauryn Hill",
  "Gang Starr",
];

const GENERAL_ARTISTS = [
  "Daft Punk",
  "Gorillaz",
  "Tame Impala",
  "Radiohead",
  "Arctic Monkeys",
  "Kendrick Lamar",
  "Rosalía",
  "Tyler, The Creator",
  "Burna Boy",
  "Bad Bunny",
];

const ADJECTIVES = [
  "Electric", "Midnight", "Golden", "Neon", "Velvet", "Cosmic", "Savage", "Lucid", "Dreamy", "Restless", "Hyper", "Solar"
];

const NOUNS = [
  "Horizon", "Pulse", "Vibes", "Odyssey", "Echoes", "Symphony", "Shadows", "Groove", "Anthem", "Illusion", "Frequency", "Wave"
];

/**
 * Synthesizes 500 unique SpotifyTrack objects with realistic titles, artists, duration, and release dates.
 */
function generateMockTracks(): {
  readonly trackMap: Readonly<Record<SpotifyTrackId, SpotifyTrack>>;
  readonly cardioIds: readonly SpotifyTrackId[];
  readonly chillIds: readonly SpotifyTrackId[];
  readonly hiphopIds: readonly SpotifyTrackId[];
  readonly unassignedIds: readonly SpotifyTrackId[];
} {
  const map: Record<SpotifyTrackId, SpotifyTrack> = {};
  const cardioIds: SpotifyTrackId[] = [];
  const chillIds: SpotifyTrackId[] = [];
  const hiphopIds: SpotifyTrackId[] = [];
  const unassignedIds: SpotifyTrackId[] = [];

  for (let i = 1; i <= 500; i++) {
    const id = `spotify-track-${i.toString().padStart(3, "0")}` as SpotifyTrackId;
    const uri = `spotify:track:spotify-track-${i.toString().padStart(3, "0")}` as SpotifyUri;
    const artistId = `artist-${i}` as SpotifyArtistId;
    const albumId = `album-${i}` as SpotifyAlbumId;

    let artistName = "Unknown Artist";
    let genreList: string[] = ["pop"];
    let energyVal = 0.5;
    let tempoVal = 120;

    if (i <= 150) {
      artistName = CARDIO_ARTISTS[i % CARDIO_ARTISTS.length] ?? "Cardio Artist";
      genreList = ["pop", "dance", "edm"];
      energyVal = 0.88;
      tempoVal = 128 + (i % 15);
      cardioIds.push(id);
    } else if (i <= 350) {
      artistName = CHILL_ARTISTS[i % CHILL_ARTISTS.length] ?? "Chill Artist";
      genreList = ["indie", "lo-fi", "alternative"];
      energyVal = 0.35;
      tempoVal = 85 + (i % 20);
      chillIds.push(id);
    } else if (i <= 467) {
      artistName = HIPHOP_ARTISTS[i % HIPHOP_ARTISTS.length] ?? "Hip-Hop Legend";
      genreList = ["hip-hop", "rap", "boom-bap"];
      energyVal = 0.75;
      tempoVal = 92 + (i % 12);
      hiphopIds.push(id);
    } else {
      artistName = GENERAL_ARTISTS[i % GENERAL_ARTISTS.length] ?? "General Artist";
      genreList = ["alternative", "electronic", "r&b"];
      energyVal = 0.65;
      tempoVal = 110 + (i % 25);
      unassignedIds.push(id);
    }

    const adj = ADJECTIVES[i % ADJECTIVES.length] ?? "Cool";
    const noun = NOUNS[i % NOUNS.length] ?? "Song";
    const trackName = `${adj} ${noun} (Vol. ${((i % 5) + 1).toString()})`;

    const releaseYear = 1990 + (i % 34);
    const releaseMonth = ((i % 12) + 1).toString().padStart(2, "0");
    const releaseDay = ((i % 28) + 1).toString().padStart(2, "0");
    const releaseDate = `${releaseYear.toString()}-${releaseMonth}-${releaseDay}`;

    const durationMs = 160000 + ((i * 13747) % 180000); // 2:40 to 5:40
    const popularity = 45 + ((i * 23) % 55);

    const audioFeatures: AudioFeatures = {
      energy: energyVal,
      tempo: tempoVal,
      valence: 0.5 + ((i % 10) - 5) * 0.08,
      danceability: 0.65 + ((i % 8) - 4) * 0.05,
      acousticness: 0.2,
      instrumentalness: 0.05,
      liveness: 0.15,
      loudness: -6.5,
      speechiness: 0.08,
      key: i % 12,
      mode: i % 2 === 0 ? 1 : 0,
      timeSignature: 4,
    };

    const track: SpotifyTrack = {
      id,
      uri,
      name: trackName,
      artists: [
        {
          id: artistId,
          name: artistName,
          uri: `spotify:artist:${artistId}` as SpotifyUri,
        },
      ],
      album: {
        id: albumId,
        name: `${artistName} Essentials`,
        uri: `spotify:album:${albumId}` as SpotifyUri,
        releaseDate,
        releaseDatePrecision: "day",
        images: [
          {
            url: "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=300&q=80",
            width: 300,
            height: 300,
          },
        ],
      },
      durationMs,
      popularity,
      explicit: i % 4 === 0,
      isLocal: false,
      addedAt: "2026-06-01T12:00:00.000Z" as IsoDateTimeString,
      genres: genreList,
      audioFeatures,
    };

    map[id] = track;
  }

  return {
    trackMap: map,
    cardioIds,
    chillIds,
    hiphopIds,
    unassignedIds,
  };
}

/**
 * 3 intentional broken/missing track IDs to test defensive null-guarding.
 */
const INTENTIONAL_BROKEN_IDS: readonly SpotifyTrackId[] = [
  "broken-missing-track-001" as SpotifyTrackId,
  "broken-missing-track-002" as SpotifyTrackId,
  "broken-missing-track-003" as SpotifyTrackId,
];

/**
 * Step 15 Visual Test Harness Route
 *
 * Injects 500 synthesized SpotifyTrack objects into RecommendationPanel to test
 * real-time UI performance, scroll containment, and null-guard survival under load.
 */
export default function TestHarnessPage(): ReactElement {
  const [mockData] = useState(() => {
    const { trackMap, cardioIds, chillIds, hiphopIds, unassignedIds } = generateMockTracks();

    const cat1: PlaylistCategory = {
      id: "cat-high-energy-cardio" as CategoryId,
      name: "High Energy Cardio",
      description:
        "Fast-paced, high-BPM electronic and dance anthems curated to keep your heart rate up and energy peaking throughout your workout.",
      trackIds: cardioIds,
      strategy: "mood",
      confidence: 0.98,
      color: "#ff4500",
      isConfirmed: false,
      exportedPlaylistId: null,
    };

    const cat2: PlaylistCategory = {
      id: "cat-melancholic-late-night" as CategoryId,
      name: "Melancholic Late Night Vibes",
      description:
        "Atmospheric, introspective indie and lo-fi soundscapes perfect for midnight drives, quiet contemplation, and winding down.",
      trackIds: chillIds,
      strategy: "mood",
      confidence: 0.85,
      color: "#4a90e2",
      isConfirmed: false,
      exportedPlaylistId: null,
    };

    const cat3: PlaylistCategory = {
      id: "cat-90s-golden-era-hiphop" as CategoryId,
      name: "90s Golden Era Hip-Hop",
      description:
        "Classic boom-bap beats, legendary lyrical storytelling, and nostalgic East/West coast rap from the golden age of hip-hop. Note: Includes 3 intentional missing catalog IDs to verify defensive rendering.",
      trackIds: [...hiphopIds, ...INTENTIONAL_BROKEN_IDS],
      strategy: "era",
      confidence: 0.92,
      color: "#f39c12",
      isConfirmed: false,
      exportedPlaylistId: null,
    };

    const rec: ClusterRecommendation = {
      id: "mock-rec-massive-500",
      strategy: "mood",
      categories: [cat1, cat2, cat3],
      unassignedTrackIds: unassignedIds.slice(0, 30),
      summary:
        "Analyzed 500 library tracks across 3 distinct mood and era clusters. High Energy Cardio captured 150 peak-BPM tracks (98% confidence), Melancholic Late Night grouped 200 atmospheric indie cuts (85% confidence), and 90s Golden Era Hip-Hop clustered 120 classic rap tracks (including 3 simulated catalog dropouts). 30 tracks placed into unassigned review pool.",
      model: "gemini-3.1-pro-high-harness",
      usage: {
        promptTokens: 14250,
        completionTokens: 3840,
        totalTokens: 18090,
      },
      createdAt: "2026-07-06T12:00:00.000Z" as IsoDateTimeString,
    };

    return { trackMap, recommendation: rec };
  });

  const [recommendation, setRecommendation] = useState<ClusterRecommendation>(mockData.recommendation);
  const [expandSignal, setExpandSignal] = useState<{ readonly expanded: boolean; readonly timestamp: number } | null>(null);

  const handleExpandAll = (): void => {
    setExpandSignal({ expanded: true, timestamp: Date.now() });
  };

  const handleCollapseAll = (): void => {
    setExpandSignal({ expanded: false, timestamp: Date.now() });
  };

  const handleRandomizeScores = (): void => {
    setRecommendation((prev) => ({
      ...prev,
      categories: prev.categories.map((cat) => ({
        ...cat,
        confidence: Math.round((0.6 + Math.random() * 0.39) * 100) / 100,
      })),
    }));
  };

  return (
    <div className="flex min-h-screen flex-col bg-black text-zinc-100 font-sans selection:bg-[#1DB954] selection:text-black">
      <Header />
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 px-6 py-12">
        {/* Harness Header & Description */}
        <div className="flex flex-col gap-3 rounded-2xl border border-zinc-800 bg-gradient-to-br from-zinc-900/90 via-zinc-900/50 to-black p-6 shadow-xl">
          <div className="flex items-center justify-between flex-wrap gap-4">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-purple-500/30 bg-purple-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-purple-400">
                <span className="h-2 w-2 rounded-full bg-purple-400 animate-pulse" />
                Step 15 Visual Test Harness
              </span>
              <h1 className="mt-2 text-2xl font-bold tracking-tight text-white sm:text-3xl">
                AI Accordion, Review & Drag-and-Drop Stress Test
              </h1>
            </div>
            <div className="text-right font-mono text-xs text-zinc-400">
              <p>Total Track Objects: 500</p>
              <p>Simulated Broken IDs: 3</p>
            </div>
          </div>
          <p className="text-sm text-zinc-400 leading-relaxed max-w-4xl">
            This route injects 500 synthesized SpotifyTrack objects into the <code className="text-zinc-300">RecommendationPanel</code> to physically verify DOM scroll containment, rendering performance, interactive drag-and-drop curation across categories, and defensive null-guard survival under massive track counts. Category 3 contains 3 intentional missing track IDs to demonstrate fallback rendering.
          </p>

          {/* Top Control Panel */}
          <div className="mt-4 flex flex-wrap items-center gap-3 pt-4 border-t border-zinc-800/80">
            <button
              type="button"
              onClick={handleExpandAll}
              className="inline-flex items-center gap-2 rounded-xl bg-zinc-800 px-4 py-2 text-xs font-semibold text-white shadow-sm transition-all hover:bg-zinc-700 hover:shadow active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1DB954]/50 cursor-pointer"
            >
              <svg className="h-4 w-4 text-[#1DB954]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
              </svg>
              Expand All
            </button>

            <button
              type="button"
              onClick={handleCollapseAll}
              className="inline-flex items-center gap-2 rounded-xl bg-zinc-800 px-4 py-2 text-xs font-semibold text-white shadow-sm transition-all hover:bg-zinc-700 hover:shadow active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1DB954]/50 cursor-pointer"
            >
              <svg className="h-4 w-4 text-zinc-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 15l7-7 7 7" />
              </svg>
              Collapse All
            </button>

            <button
              type="button"
              onClick={handleRandomizeScores}
              className="inline-flex items-center gap-2 rounded-xl border border-purple-500/40 bg-purple-500/10 px-4 py-2 text-xs font-semibold text-purple-300 shadow-sm transition-all hover:border-purple-500/60 hover:bg-purple-500/20 hover:text-white active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-500/50 cursor-pointer"
            >
              <svg className="h-4 w-4 text-purple-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 12c0-1.232-.046-2.453-.138-3.662a4.006 4.006 0 00-3.7-3.7 48.678 48.678 0 00-7.324 0 4.006 4.006 0 00-3.7 3.7c-.017.22-.032.441-.046.662M19.5 12l3-3m-3 3l-3-3m-12 3c0 1.232.046 2.453.138 3.662a4.006 4.006 0 003.7 3.7 48.656 48.656 0 007.324 0 4.006 4.006 0 003.7-3.7c.017-.22.032-.441.046-.662M4.5 12l3 3m-3-3l-3 3" />
              </svg>
              Randomize Category Scores
            </button>
          </div>
        </div>

        {/* Recommendation Panel Component under test */}
        <RecommendationPanel
          recommendation={recommendation}
          trackMap={mockData.trackMap}
          expandSignal={expandSignal}
          onMoveTrack={(payload) => {
            setRecommendation((prev) => {
              let categories = prev.categories;
              let unassignedTrackIds = prev.unassignedTrackIds;

              if (payload.fromCategoryId === null) {
                unassignedTrackIds = unassignedTrackIds.filter((id) => id !== payload.trackId);
              } else {
                categories = categories.map((category) =>
                  category.id === payload.fromCategoryId
                    ? { ...category, trackIds: category.trackIds.filter((id) => id !== payload.trackId) }
                    : category,
                );
              }

              if (payload.toCategoryId === null) {
                unassignedTrackIds = unassignedTrackIds.includes(payload.trackId)
                  ? unassignedTrackIds
                  : [...unassignedTrackIds, payload.trackId];
              } else {
                categories = categories.map((category) => {
                  if (category.id !== payload.toCategoryId) {
                    return category;
                  }
                  const withoutDuplicate = category.trackIds.filter((id) => id !== payload.trackId);
                  const insertAt =
                    payload.toIndex === undefined
                      ? withoutDuplicate.length
                      : Math.max(0, Math.min(payload.toIndex, withoutDuplicate.length));
                  const trackIds = [
                    ...withoutDuplicate.slice(0, insertAt),
                    payload.trackId,
                    ...withoutDuplicate.slice(insertAt),
                  ];
                  return { ...category, trackIds };
                });
              }

              return { ...prev, categories, unassignedTrackIds };
            });
          }}
        />
      </main>
      <Footer />
    </div>
  );
}
