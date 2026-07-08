"use client";

import { useState, useMemo, type ReactElement } from "react";
import type {
  CategoryId,
  ClusterRecommendation,
  PlaylistCategory,
  SpotifyTrack,
  SpotifyTrackId,
} from "@/types";
import { DragDropContext, type DropResult } from "@hello-pangea/dnd";
import { useSessionDispatch } from "@/context/SessionContext";
import { CategoryCard } from "./CategoryCard";
import { RefinementInputBar } from "./CustomizationPanel";

export interface RecommendationPanelProps {
  readonly recommendation: ClusterRecommendation;
  readonly trackMap: Readonly<Record<SpotifyTrackId, SpotifyTrack>>;
  /** Signal object to toggle expanded state across all category cards */
  readonly expandSignal?: { readonly expanded: boolean; readonly timestamp: number } | null;
  /** Optional callback triggered when a track is moved via drag-and-drop */
  readonly onMoveTrack?: (payload: {
    readonly recommendationId: string;
    readonly trackId: SpotifyTrackId;
    readonly fromCategoryId: CategoryId | null;
    readonly toCategoryId: CategoryId | null;
    readonly toIndex?: number;
  }) => void;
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
  onMoveTrack,
  className = "",
}: RecommendationPanelProps): ReactElement {
  const dispatch = useSessionDispatch();

  const handleDragEnd = (result: DropResult): void => {
    const { destination, source, draggableId } = result;

    if (!destination) {
      return;
    }

    if (
      destination.droppableId === source.droppableId &&
      destination.index === source.index
    ) {
      return;
    }

    const fromCategoryId =
      source.droppableId === "unassigned-review-pool"
        ? null
        : (source.droppableId as CategoryId);

    const toCategoryId =
      destination.droppableId === "unassigned-review-pool"
        ? null
        : (destination.droppableId as CategoryId);

    const payload = {
      recommendationId: recommendation.id,
      trackId: draggableId as SpotifyTrackId,
      fromCategoryId,
      toCategoryId,
      toIndex: destination.index,
    };

    if (onMoveTrack !== undefined) {
      onMoveTrack(payload);
    }

    dispatch({
      type: "MOVE_TRACK",
      payload,
    });
  };

  const [selectedFilter, setSelectedFilter] = useState<string>("ALL");

  // Collect all track IDs assigned to active categories
  const assignedTrackIds = useMemo(() => {
    const set = new Set<string>();
    for (const cat of recommendation.categories) {
      for (const tid of cat.trackIds) {
        set.add(tid as string);
      }
    }
    return set;
  }, [recommendation.categories]);

  // Collect all unassigned track IDs: both explicit unassignedTrackIds from the AI run
  // and any orphaned tracks in trackMap (pre-filtered or dropped in Steps 11 & 12)
  const unassignedTrackIdsList = useMemo(() => {
    const set = new Set<string>();
    for (const tid of recommendation.unassignedTrackIds) {
      set.add(tid as string);
    }
    for (const trackId of Object.keys(trackMap) as SpotifyTrackId[]) {
      if (!assignedTrackIds.has(trackId as string) && !set.has(trackId as string)) {
        set.add(trackId as string);
      }
    }
    return Array.from(set) as SpotifyTrackId[];
  }, [recommendation.unassignedTrackIds, trackMap, assignedTrackIds]);

  const takeaways = useMemo(() => {
    const trimmed = recommendation.summary.trim();
    if (!trimmed) {
      return ["Library categorized into cohesive playlists based on musical features."];
    }
    const sentences = trimmed
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    const unique = Array.from(new Set(sentences));
    return unique.slice(0, 3);
  }, [recommendation.summary]);

  const totalAssignedTracks = assignedTrackIds.size;
  const totalPlaylists = recommendation.categories.length;

  const avgConfidence = useMemo(() => {
    if (totalPlaylists === 0) return 0;
    const sum = recommendation.categories.reduce((acc, cat) => acc + cat.confidence, 0);
    return Math.round((sum / totalPlaylists) * 100);
  }, [recommendation.categories, totalPlaylists]);

  const topCategory = useMemo(() => {
    if (totalPlaylists === 0) return null;
    return recommendation.categories.reduce((prev, curr) =>
      curr.trackIds.length > prev.trackIds.length ? curr : prev
    );
  }, [recommendation.categories, totalPlaylists]);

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

  return (
    <div className={`flex flex-col gap-8 ${className}`}>
      {/* Sleek AI Executive Summary & Curation Overview Banner */}
      <div className="relative overflow-hidden rounded-2xl border border-zinc-800/80 bg-gradient-to-br from-zinc-900/95 via-black to-zinc-950 p-6 md:p-7 shadow-2xl backdrop-blur-xl">
        {/* Subtle background glow */}
        <div className="pointer-events-none absolute -right-20 -top-20 h-72 w-72 rounded-full bg-[#1DB954]/10 blur-3xl" />
        <div className="pointer-events-none absolute -left-20 -bottom-20 h-72 w-72 rounded-full bg-emerald-500/5 blur-3xl" />

        <div className="relative z-10 flex flex-col gap-6">
          {/* Top row: Header & Strategy/Model Badges */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800/60 pb-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#1DB954]/10 border border-[#1DB954]/20 text-[#1DB954] shadow-inner">
                <svg
                  className="h-5 w-5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                  aria-hidden="true"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09zM18.259 8.715L18 9.75l-.259-1.035a3.375 3.375 0 00-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 00-2.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 002.456 2.456L21.75 6l-1.035.259a3.375 3.375 0 00-2.456 2.456zM16.894 20.567L16.5 21.75l-.394-1.183a2.25 2.25 0 00-1.423-1.423L13.5 18.75l1.183-.394a2.25 2.25 0 001.423-1.423l.394-1.183.394 1.183a2.25 2.25 0 001.423 1.423l1.183.394-1.183.394a2.25 2.25 0 00-1.423 1.423z"
                  />
                </svg>
              </div>
              <div>
                <h2 className="text-lg font-bold tracking-tight text-white">
                  AI Curation Recommendation
                </h2>
                <p className="text-xs text-zinc-400">
                  Organized breakdown structured for instant review & refinement
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-zinc-700/80 bg-zinc-800/90 px-3 py-1 text-xs font-medium text-zinc-300 capitalize shadow-sm">
                Strategy: <span className="text-white font-semibold">{recommendation.strategy}</span>
              </span>
              <span className="rounded-full border border-zinc-700/50 bg-zinc-900 px-3 py-1 text-xs font-mono text-zinc-400 shadow-sm">
                {recommendation.model}
              </span>
            </div>
          </div>

          {/* Main Content Grid: Takeaways vs Health Metrics */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Column: Structured Takeaways (7 cols) */}
            <div className="lg:col-span-7 flex flex-col gap-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-[#1DB954]" />
                Executive Rationale & Key Takeaways
              </h3>
              <div className="flex flex-col gap-2.5 rounded-xl border border-zinc-800/60 bg-zinc-900/50 p-4">
                {takeaways.map((point, index) => (
                  <div key={index} className="flex items-start gap-3 text-sm leading-relaxed text-zinc-200">
                    <div className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#1DB954]/15 text-[#1DB954] border border-[#1DB954]/30 text-xs font-bold">
                      ✓
                    </div>
                    <p className="flex-1">{point}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Right Column: Health & Stats Grid (5 cols) */}
            <div className="lg:col-span-5 flex flex-col gap-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Curation Metrics
              </h3>
              <div className="grid grid-cols-2 gap-3">
                {/* Stat 1: Playlists Created */}
                <div className="flex flex-col rounded-xl border border-zinc-800/80 bg-zinc-900/60 p-3.5 shadow-sm">
                  <span className="text-xs text-zinc-400 font-medium">Playlists Created</span>
                  <span className="text-xl font-bold text-white mt-1">{totalPlaylists}</span>
                  <span className="text-[11px] text-zinc-500 mt-0.5 capitalize">{recommendation.strategy} themes</span>
                </div>

                {/* Stat 2: AI Confidence */}
                <div className="flex flex-col rounded-xl border border-zinc-800/80 bg-zinc-900/60 p-3.5 shadow-sm">
                  <span className="text-xs text-zinc-400 font-medium">Avg Match Quality</span>
                  <span className="text-xl font-bold text-emerald-400 mt-1">{avgConfidence}%</span>
                  <span className="text-[11px] text-zinc-500 mt-0.5">High cohesion score</span>
                </div>

                {/* Stat 3: Primary Focus */}
                <div className="flex flex-col rounded-xl border border-zinc-800/80 bg-zinc-900/60 p-3.5 shadow-sm">
                  <span className="text-xs text-zinc-400 font-medium">Largest Playlist</span>
                  <span className="text-sm font-bold text-white mt-1 truncate" title={topCategory?.name ?? "None"}>
                    {topCategory?.name ?? "None"}
                  </span>
                  <span className="text-[11px] text-zinc-500 mt-0.5">
                    {topCategory ? `${topCategory.trackIds.length} tracks` : "0 tracks"}
                  </span>
                </div>

                {/* Stat 4: Library Placed */}
                <div className="flex flex-col rounded-xl border border-zinc-800/80 bg-zinc-900/60 p-3.5 shadow-sm">
                  <span className="text-xs text-zinc-400 font-medium">Library Placed</span>
                  <span className="text-xl font-bold text-white mt-1">{totalAssignedTracks}</span>
                  <span className="text-[11px] mt-0.5">
                    {unassignedTrackIdsList.length > 0 ? (
                      <span className="text-amber-400 font-medium">{unassignedTrackIdsList.length} needs review</span>
                    ) : (
                      <span className="text-emerald-400 font-medium">100% placed</span>
                    )}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Proposed Playlists List with Category Filter Bar */}
      <div className="flex flex-col gap-5">
        {/* Category Navigation & Filter Bar */}
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <h3 className="text-sm font-semibold tracking-wider text-zinc-300 uppercase flex items-center gap-2">
              <span>Proposed Playlists</span>
              <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-xs text-zinc-400">{totalPlaylists}</span>
            </h3>
            <span className="text-xs text-zinc-400">
              Click a tab to focus on a single playlist or review all
            </span>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto pb-2 scrollbar-thin scrollbar-track-transparent scrollbar-thumb-zinc-800">
            <button
              type="button"
              onClick={() => setSelectedFilter("ALL")}
              className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold tracking-wide transition-all shrink-0 border ${
                selectedFilter === "ALL"
                  ? "bg-[#1DB954] text-black border-[#1DB954] shadow-lg shadow-[#1DB954]/20 scale-[1.02]"
                  : "bg-zinc-900/80 text-zinc-300 border-zinc-800/80 hover:bg-zinc-800 hover:text-white"
               }`}
            >
              <span>All Playlists</span>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                selectedFilter === "ALL" ? "bg-black/20 text-black" : "bg-zinc-800 text-zinc-400"
              }`}>
                {totalPlaylists}
              </span>
            </button>

            {recommendation.categories.map((cat) => {
              const isSelected = selectedFilter === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedFilter(cat.id)}
                  className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold tracking-wide transition-all shrink-0 border ${
                    isSelected
                      ? "bg-zinc-100 text-black border-white shadow-lg shadow-white/10 scale-[1.02]"
                      : "bg-zinc-900/80 text-zinc-300 border-zinc-800/80 hover:bg-zinc-800 hover:text-white"
                  }`}
                  style={
                    isSelected && cat.color
                      ? { backgroundColor: cat.color, borderColor: cat.color, color: "#000000" }
                      : {}
                  }
                >
                  {cat.color && !isSelected && (
                    <span
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{ backgroundColor: cat.color }}
                    />
                  )}
                  <span className="truncate max-w-[180px]">{cat.name}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    isSelected ? "bg-black/20 text-black" : "bg-zinc-800 text-zinc-400"
                  }`}>
                    {cat.trackIds.length}
                  </span>
                </button>
              );
            })}

            {unassignedTrackIdsList.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedFilter("unassigned-review-pool")}
                className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold tracking-wide transition-all shrink-0 border ${
                  selectedFilter === "unassigned-review-pool"
                    ? "bg-amber-500 text-black border-amber-500 shadow-lg shadow-amber-500/20 scale-[1.02]"
                    : "bg-amber-500/10 text-amber-300 border-amber-500/30 hover:bg-amber-500/20 hover:text-amber-200"
                }`}
              >
                <span className="h-2 w-2 rounded-full bg-amber-400 animate-pulse shrink-0" />
                <span>Needs Review</span>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  selectedFilter === "unassigned-review-pool" ? "bg-black/20 text-black" : "bg-amber-500/20 text-amber-300"
                }`}>
                  {unassignedTrackIdsList.length}
                </span>
              </button>
            )}
          </div>
        </div>

        <DragDropContext onDragEnd={handleDragEnd}>
          <div className="flex flex-col gap-5">
            {recommendation.categories
              .filter((cat) => selectedFilter === "ALL" || selectedFilter === cat.id)
              .map((category, index) => {
                return (
                  <CategoryCard
                    key={`${category.id}-${selectedFilter}`}
                    category={category}
                    trackMap={trackMap}
                    defaultExpanded={selectedFilter === "ALL" ? index === 0 : true}
                    expandSignal={expandSignal}
                  />
                );
              })}

            {/* Step 3: Unassigned / Dropped Tracks Review Pool */}
            {unassignedTrackIdsList.length > 0 &&
              (selectedFilter === "ALL" || selectedFilter === "unassigned-review-pool") ? (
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
                  key={`unassigned-${selectedFilter}`}
                  category={unassignedCategory}
                  trackMap={trackMap}
                  isUnassigned={true}
                  defaultExpanded={true}
                  expandSignal={expandSignal}
                />
              </div>
            ) : null}
          </div>
        </DragDropContext>

        {/* Step 15.5: Two-Pass Refinement Input Bar */}
        <RefinementInputBar recommendation={recommendation} trackMap={trackMap} />
      </div>
    </div>
  );
}
