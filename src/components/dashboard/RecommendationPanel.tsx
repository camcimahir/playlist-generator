"use client";

import type { ReactElement } from "react";
import type {
  CategoryId,
  ClusterRecommendation,
  PlaylistCategory,
  SpotifyTrack,
  SpotifyTrackId,
} from "@/types";
import { CategoryCard } from "./CategoryCard";
import { RefinementInputBar } from "./CustomizationPanel";

export interface RecommendationPanelProps {
  readonly recommendation: ClusterRecommendation;
  readonly trackMap: Readonly<Record<SpotifyTrackId, SpotifyTrack>>;
  /** Signal object to toggle expanded state across all category cards */
  readonly expandSignal?: { readonly expanded: boolean; readonly timestamp: number } | null;
  readonly className?: string;
}

/**
 * Presentational review panel UI rendering the AI's ClusterRecommendation payload.
 *
 * Features:
 *   - Sleek AI rationale and statistics overview header.
 *   - Maps over `recommendation.categories` to render expandable `CategoryCard` components.
 *   - Automatically aggregates unassigned, pre-filtered, or LLM-dropped tracks into a visually
 *     distinct "Unassigned / Needs Review" card at the bottom, ensuring 100% library visibility.
 */
export function RecommendationPanel({
  recommendation,
  trackMap,
  expandSignal = null,
  className = "",
}: RecommendationPanelProps): ReactElement {
  // Collect all track IDs assigned to active categories
  const assignedTrackIds = new Set<string>();
  for (const cat of recommendation.categories) {
    for (const tid of cat.trackIds) {
      assignedTrackIds.add(tid as string);
    }
  }

  // Collect all unassigned track IDs: both explicit unassignedTrackIds from the AI run
  // and any orphaned tracks in trackMap (pre-filtered or dropped in Steps 11 & 12)
  const unassignedIdSet = new Set<string>();
  for (const tid of recommendation.unassignedTrackIds) {
    unassignedIdSet.add(tid as string);
  }
  for (const trackId of Object.keys(trackMap) as SpotifyTrackId[]) {
    if (
      !assignedTrackIds.has(trackId as string) &&
      !unassignedIdSet.has(trackId as string)
    ) {
      unassignedIdSet.add(trackId as string);
    }
  }

  const unassignedTrackIdsList = Array.from(unassignedIdSet) as SpotifyTrackId[];

  // Hydrate unassigned track objects from trackMap for display count/metrics
  const unassignedTracks: SpotifyTrack[] = [];
  for (const tid of unassignedTrackIdsList) {
    const track = trackMap[tid];
    if (track !== undefined) {
      unassignedTracks.push(track);
    }
  }

  // Synthetic category object for the unassigned review pool
  const unassignedCategory: PlaylistCategory = {
    id: "unassigned-review-pool" as CategoryId,
    name: "Unassigned / Needs Review",
    description:
      "Tracks from your library that were not placed into a specific playlist by the AI, or were filtered out during preprocessing. Review and drag them into playlists above.",
    trackIds: unassignedTrackIdsList,
    strategy: recommendation.strategy,
    confidence: 0,
    color: null,
    isConfirmed: false,
    exportedPlaylistId: null,
  };

  const totalAssignedTracks = Array.from(assignedTrackIds).length;
  const totalPlaylists = recommendation.categories.length;

  return (
    <div className={`flex flex-col gap-8 ${className}`}>
      {/* AI Summary & Overview Banner */}
      <div className="relative overflow-hidden rounded-2xl border border-zinc-800/80 bg-gradient-to-br from-zinc-900/90 via-black to-zinc-950 p-6 shadow-2xl backdrop-blur-xl">
        {/* Subtle background glow */}
        <div className="pointer-events-none absolute -right-20 -top-20 h-60 w-60 rounded-full bg-[#1DB954]/10 blur-3xl" />

        <div className="flex flex-col gap-4 relative z-10">
          {/* Top row: AI Badge and Strategy */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800/60 pb-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#1DB954]/10 border border-[#1DB954]/20 text-[#1DB954]">
                <svg
                  className="h-4 w-4"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                  aria-hidden="true"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09zM18.259 8.715L18 9.75l-.259-1.035a3.375 3.375 0 00-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 002.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 002.456 2.456L21.75 6l-1.035.259a3.375 3.375 0 00-2.456 2.456zM16.894 20.567L16.5 21.75l-.394-1.183a2.25 2.25 0 00-1.423-1.423L13.5 18.75l1.183-.394a2.25 2.25 0 001.423-1.423l.394-1.183.394 1.183a2.25 2.25 0 001.423 1.423l1.183.394-1.183.394a2.25 2.25 0 00-1.423 1.423z"
                  />
                </svg>
              </div>
              <h2 className="text-base font-semibold tracking-tight text-white">
                AI Curation Recommendation
              </h2>
            </div>

            <div className="flex items-center gap-2">
              <span className="rounded-full border border-zinc-700/80 bg-zinc-800/80 px-3 py-1 text-xs font-medium text-zinc-300 capitalize">
                Strategy: <span className="text-white font-semibold">{recommendation.strategy}</span>
              </span>
              <span className="rounded-full border border-zinc-700/50 bg-zinc-900 px-3 py-1 text-xs font-mono text-zinc-400">
                {recommendation.model}
              </span>
            </div>
          </div>

          {/* AI Summary Text */}
          <div className="py-1">
            <p className="text-sm leading-relaxed text-zinc-300">
              {recommendation.summary}
            </p>
          </div>

          {/* Quick Metrics Bar */}
          <div className="flex flex-wrap items-center gap-4 pt-2 text-xs font-medium text-zinc-400">
            <div className="flex items-center gap-1.5 rounded-lg bg-zinc-900/80 border border-zinc-800 px-3 py-1.5">
              <span className="text-zinc-500">Proposed Playlists:</span>
              <span className="font-bold text-white">{totalPlaylists}</span>
            </div>
            <div className="flex items-center gap-1.5 rounded-lg bg-zinc-900/80 border border-zinc-800 px-3 py-1.5">
              <span className="text-zinc-500">Assigned Tracks:</span>
              <span className="font-bold text-emerald-400">{totalAssignedTracks}</span>
            </div>
            {unassignedTrackIdsList.length > 0 ? (
              <div className="flex items-center gap-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30 px-3 py-1.5 text-amber-300">
                <span>Needs Review:</span>
                <span className="font-bold">{unassignedTrackIdsList.length}</span>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 px-3 py-1.5 text-emerald-400">
                <span>100% Library Placed</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Proposed Playlists List */}
      <div className="flex flex-col gap-5">
        <div className="flex items-center justify-between px-1">
          <h3 className="text-sm font-semibold tracking-wider text-zinc-400 uppercase">
            Proposed Playlists ({totalPlaylists})
          </h3>
          <span className="text-xs text-zinc-500">
            Click any category to expand and review songs
          </span>
        </div>

        {recommendation.categories.map((category, index) => {
          return (
            <CategoryCard
              key={category.id}
              category={category}
              trackMap={trackMap}
              defaultExpanded={index === 0}
              expandSignal={expandSignal}
            />
          );
        })}

        {/* Step 3: Unassigned / Dropped Tracks Review Pool */}
        {unassignedTrackIdsList.length > 0 ? (
          <div className="mt-4 flex flex-col gap-3">
            <div className="flex items-center justify-between px-1">
              <h3 className="text-sm font-semibold tracking-wider text-amber-400 uppercase flex items-center gap-2">
                <svg
                  className="h-4 w-4"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                  aria-hidden="true"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"
                  />
                </svg>
                Unassigned Pool / Needs Review ({unassignedTrackIdsList.length})
              </h3>
              <span className="text-xs text-amber-300/80">
                100% library visibility — drag into playlists above
              </span>
            </div>

            <CategoryCard
              category={unassignedCategory}
              trackMap={trackMap}
              isUnassigned={true}
              defaultExpanded={true}
              expandSignal={expandSignal}
            />
          </div>
        ) : null}

        {/* Step 15.5: Two-Pass Refinement Input Bar */}
        <RefinementInputBar recommendation={recommendation} trackMap={trackMap} />
      </div>
    </div>
  );
}
