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
import { useSession, useSessionDispatch } from "@/context/SessionContext";
import { CategoryCard } from "./CategoryCard";
import { RefinementBar } from "./RefinementBar";
import { ExportExecutionPanel } from "./ExportExecutionPanel";

export type PlaylistSortOrder =
  | "original"
  | "alpha-asc"
  | "alpha-desc"
  | "tracks-desc"
  | "tracks-asc"
  | "confidence-desc"
  | "confidence-asc"
  | "confirmed-first"
  | "unconfirmed-first";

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
  const session = useSession();
  const dispatch = useSessionDispatch();
  const [historyOpen, setHistoryOpen] = useState<boolean>(false);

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
  const [sortOrder, setSortOrder] = useState<PlaylistSortOrder>("original");

  // Sanitize categories to ensure zero-track playlists are never displayed or navigated to
  const validCategories = useMemo(
    () => recommendation.categories.filter((cat) => cat.trackIds.length > 0),
    [recommendation.categories],
  );

  // If the currently selected category filter was deleted (0 tracks), fall back to ALL during render
  const effectiveFilter =
    selectedFilter === "ALL" ||
    selectedFilter === "unassigned-review-pool" ||
    validCategories.some((cat) => cat.id === selectedFilter)
      ? selectedFilter
      : "ALL";

  const sortedCategories = useMemo(() => {
    const cats = [...validCategories];
    switch (sortOrder) {
      case "alpha-asc":
        return cats.sort((a, b) => a.name.localeCompare(b.name));
      case "alpha-desc":
        return cats.sort((a, b) => b.name.localeCompare(a.name));
      case "tracks-desc":
        return cats.sort((a, b) => b.trackIds.length - a.trackIds.length);
      case "tracks-asc":
        return cats.sort((a, b) => a.trackIds.length - b.trackIds.length);
      case "confidence-desc":
        return cats.sort((a, b) => b.confidence - a.confidence);
      case "confidence-asc":
        return cats.sort((a, b) => a.confidence - b.confidence);
      case "confirmed-first":
        return cats.sort((a, b) => (b.isConfirmed ? 1 : 0) - (a.isConfirmed ? 1 : 0));
      case "unconfirmed-first":
        return cats.sort((a, b) => (a.isConfirmed ? 1 : 0) - (b.isConfirmed ? 1 : 0));
      case "original":
      default:
        return cats;
    }
  }, [validCategories, sortOrder]);

  // Collect all track IDs assigned to active categories
  const assignedTrackIds = useMemo(() => {
    const set = new Set<string>();
    for (const cat of validCategories) {
      for (const tid of cat.trackIds) {
        set.add(tid as string);
      }
    }
    return set;
  }, [validCategories]);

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
  const totalPlaylists = validCategories.length;

  const avgConfidence = useMemo(() => {
    if (totalPlaylists === 0) return 0;
    const sum = validCategories.reduce((acc, cat) => acc + cat.confidence, 0);
    return Math.round((sum / totalPlaylists) * 100);
  }, [validCategories, totalPlaylists]);

  const topCategory = useMemo(() => {
    if (totalPlaylists === 0) return null;
    return validCategories.reduce((prev, curr) =>
      curr.trackIds.length > prev.trackIds.length ? curr : prev
    );
  }, [validCategories, totalPlaylists]);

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
      {/* Results overview */}
      <div className="rounded-2xl border border-zinc-800/80 bg-zinc-950 p-6">
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800/60 pb-4">
            <div>
              <h2 className="text-lg font-bold tracking-tight text-white">
                Your new playlists
              </h2>
              <p className="text-xs text-zinc-400">
                {totalPlaylists} playlists · organized by {recommendation.strategy}
              </p>
            </div>
            <div className="flex items-center gap-3">
              {/* Previous Runs History Selector */}
              {session.recommendations.length > 0 && (
                <div className="relative inline-block text-left">
                  {historyOpen && (
                    <div
                      className="fixed inset-0 z-40"
                      onClick={() => setHistoryOpen(false)}
                      aria-hidden="true"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => setHistoryOpen(!historyOpen)}
                    className="flex items-center gap-2 rounded-xl border border-zinc-700/80 bg-zinc-900/90 px-3.5 py-1.5 text-xs font-semibold text-zinc-200 shadow-md backdrop-blur-md transition-all hover:border-[#1DB954] hover:bg-zinc-800 hover:text-white cursor-pointer"
                  >
                    <svg className="h-3.5 w-3.5 text-[#1DB954]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <span>Previous Runs</span>
                    <span className="rounded-full bg-black/40 px-2 py-0.5 text-[10px] font-bold text-[#1DB954]">
                      {session.recommendations.length}
                    </span>
                    <svg className={`h-3.5 w-3.5 transition-transform duration-200 ${historyOpen ? "rotate-180" : ""}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>
                  {historyOpen && (
                    <div className="absolute right-0 mt-2 w-80 origin-top-right rounded-2xl border border-zinc-700/80 bg-zinc-950/95 p-2 shadow-2xl backdrop-blur-xl z-50 animate-in fade-in-80 zoom-in-95 duration-150">
                      <div className="px-3 py-2 border-b border-zinc-800/80 mb-1">
                        <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-400">Run History</h4>
                        <p className="text-[11px] text-zinc-500">Select a timestamped run to restore layout instantly</p>
                      </div>
                      <div className="max-h-64 overflow-y-auto space-y-1 divide-y divide-zinc-800/40 scrollbar-thin scrollbar-thumb-zinc-800">
                        {[...session.recommendations].reverse().map((rec, revIndex) => {
                          const index = session.recommendations.length - 1 - revIndex;
                          const isCurrent = rec.id === (session.activeRecommendationId ?? recommendation.id);
                          const runNumber = index + 1;
                          const dateObj = new Date(rec.createdAt);
                          const timeStr = !isNaN(dateObj.getTime()) ? dateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : rec.createdAt;
                          const dateStr = !isNaN(dateObj.getTime()) ? dateObj.toLocaleDateString([], { month: 'short', day: 'numeric' }) : "";
                          return (
                            <button
                              key={rec.id}
                              type="button"
                              onClick={() => {
                                dispatch({ type: "SET_ACTIVE_RECOMMENDATION", payload: { recommendationId: rec.id } });
                                setHistoryOpen(false);
                              }}
                              className={`w-full flex items-center justify-between p-3 rounded-xl text-left transition-all cursor-pointer ${
                                isCurrent
                                  ? "bg-[#1DB954]/15 border border-[#1DB954]/40 text-white shadow-sm"
                                  : "hover:bg-zinc-900/80 text-zinc-300 border border-transparent"
                              }`}
                            >
                              <div className="flex flex-col gap-1 min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className={`text-xs font-bold ${isCurrent ? "text-[#1DB954]" : "text-zinc-200"}`}>
                                    Run #{runNumber}
                                  </span>
                                  <span className="rounded bg-zinc-800/80 px-1.5 py-0.5 text-[10px] font-mono text-zinc-400">
                                    {rec.strategy}
                                  </span>
                                  {isCurrent && (
                                    <span className="rounded-full bg-[#1DB954] px-1.5 py-0.5 text-[9px] font-extrabold text-black uppercase tracking-wider">
                                      Active
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 text-[11px] text-zinc-400">
                                  <span>{dateStr ? `${dateStr} at ` : ""}{timeStr}</span>
                                  <span>·</span>
                                  <span>{rec.categories.length} playlists</span>
                                </div>
                              </div>
                              {isCurrent && (
                                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#1DB954] text-black text-xs font-bold">
                                  ✓
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
              <span
                className="rounded-full border border-zinc-700/50 bg-zinc-900 px-3 py-1 text-xs font-mono text-zinc-500"
                title="AI model used for this run"
              >
                {recommendation.model}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
            {/* Why the AI grouped things this way */}
            <div className="flex flex-col gap-3 lg:col-span-7">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                How your music was grouped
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

            {/* At-a-glance stats */}
            <div className="flex flex-col gap-3 lg:col-span-5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                At a glance
              </h3>
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col rounded-xl border border-zinc-800/80 bg-zinc-900/60 p-3.5">
                  <span className="text-xs font-medium text-zinc-400">Playlists</span>
                  <span className="mt-1 text-xl font-bold text-white">{totalPlaylists}</span>
                </div>

                <div className="flex flex-col rounded-xl border border-zinc-800/80 bg-zinc-900/60 p-3.5">
                  <span className="text-xs font-medium text-zinc-400">Match quality</span>
                  <span className="mt-1 text-xl font-bold text-emerald-400">{avgConfidence}%</span>
                </div>

                <div className="flex flex-col rounded-xl border border-zinc-800/80 bg-zinc-900/60 p-3.5">
                  <span className="text-xs font-medium text-zinc-400">Largest playlist</span>
                  <span className="mt-1 truncate text-sm font-bold text-white" title={topCategory?.name ?? "None"}>
                    {topCategory?.name ?? "None"}
                  </span>
                  <span className="mt-0.5 text-[11px] text-zinc-500">
                    {topCategory ? `${topCategory.trackIds.length} songs` : "0 songs"}
                  </span>
                </div>

                <div className="flex flex-col rounded-xl border border-zinc-800/80 bg-zinc-900/60 p-3.5">
                  <span className="text-xs font-medium text-zinc-400">Songs placed</span>
                  <span className="mt-1 text-xl font-bold text-white">{totalAssignedTracks}</span>
                  <span className="mt-0.5 text-[11px]">
                    {unassignedTrackIdsList.length > 0 ? (
                      <span className="font-medium text-amber-400">{unassignedTrackIdsList.length} need review</span>
                    ) : (
                      <span className="font-medium text-emerald-400">everything placed</span>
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
          <div className="flex flex-wrap items-center justify-between gap-4 px-1">
            <div>
              <h3 className="text-sm font-semibold tracking-wider text-zinc-300 uppercase flex items-center gap-2">
                <span>Proposed Playlists</span>
                <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-xs text-zinc-400">{totalPlaylists}</span>
              </h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                Click a tab to focus on a single playlist or review all
              </p>
            </div>

            {/* Sort Control */}
            <div className="flex items-center gap-2.5 rounded-xl border border-zinc-800/80 bg-zinc-900/90 px-3.5 py-1.5 shadow-md backdrop-blur-sm transition-all hover:border-zinc-700">
              <svg className="h-4 w-4 text-[#1DB954] shrink-0" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                <path fillRule="evenodd" d="M10 3a.75.75 0 0 1 .55.24l3.25 3.5a.75.75 0 1 1-1.1 1.02L10 4.852 7.3 7.76a.75.75 0 0 1-1.1-1.02l3.25-3.5A.75.75 0 0 1 10 3Zm-3.76 9.2a.75.75 0 0 1 1.06.04l2.7 2.908 2.7-2.908a.75.75 0 1 1 1.1 1.02l-3.25 3.5a.75.75 0 0 1-1.1 0l-3.25-3.5a.75.75 0 0 1 .04-1.06Z" clipRule="evenodd" />
              </svg>
              <label htmlFor="playlist-sort-select" className="text-xs font-semibold text-zinc-400 whitespace-nowrap">
                Sort By:
              </label>
              <select
                id="playlist-sort-select"
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as PlaylistSortOrder)}
                className="bg-transparent text-xs font-semibold text-zinc-100 focus:outline-none focus:ring-0 cursor-pointer border-none pr-6 py-0.5"
              >
                <option value="original" className="bg-zinc-900 text-zinc-200">Original AI Order</option>
                <option value="alpha-asc" className="bg-zinc-900 text-zinc-200">Alphabetical (A → Z)</option>
                <option value="alpha-desc" className="bg-zinc-900 text-zinc-200">Alphabetical (Z → A)</option>
                <option value="tracks-desc" className="bg-zinc-900 text-zinc-200">Largest First (Most Tracks)</option>
                <option value="tracks-asc" className="bg-zinc-900 text-zinc-200">Smallest First (Fewest Tracks)</option>
                <option value="confidence-desc" className="bg-zinc-900 text-zinc-200">Highest Match Quality</option>
                <option value="confidence-asc" className="bg-zinc-900 text-zinc-200">Lowest Match Quality</option>
                <option value="confirmed-first" className="bg-zinc-900 text-zinc-200">Confirmed Playlists First</option>
                <option value="unconfirmed-first" className="bg-zinc-900 text-zinc-200">Unconfirmed First</option>
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto pb-2 scrollbar-thin scrollbar-track-transparent scrollbar-thumb-zinc-800">
            <button
              type="button"
              onClick={() => setSelectedFilter("ALL")}
              className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold tracking-wide transition-all shrink-0 border ${
                effectiveFilter === "ALL"
                  ? "bg-[#1DB954] text-black border-[#1DB954] shadow-lg shadow-[#1DB954]/20 scale-[1.02]"
                  : "bg-zinc-900/80 text-zinc-300 border-zinc-800/80 hover:bg-zinc-800 hover:text-white"
               }`}
            >
              <span>All Playlists</span>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                effectiveFilter === "ALL" ? "bg-black/20 text-black" : "bg-zinc-800 text-zinc-400"
              }`}>
                {totalPlaylists}
              </span>
            </button>

            {sortedCategories.map((cat) => {
              const isSelected = effectiveFilter === cat.id;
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
                  effectiveFilter === "unassigned-review-pool"
                    ? "bg-amber-500 text-black border-amber-500 shadow-lg shadow-amber-500/20 scale-[1.02]"
                    : "bg-amber-500/10 text-amber-300 border-amber-500/30 hover:bg-amber-500/20 hover:text-amber-200"
                }`}
              >
                <span className="h-2 w-2 rounded-full bg-amber-400 animate-pulse shrink-0" />
                <span>Needs Review</span>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  effectiveFilter === "unassigned-review-pool" ? "bg-black/20 text-black" : "bg-amber-500/20 text-amber-300"
                }`}>
                  {unassignedTrackIdsList.length}
                </span>
              </button>
            )}
          </div>
        </div>

        <DragDropContext onDragEnd={handleDragEnd}>
          <div className="flex flex-col gap-5">
            {sortedCategories
              .filter((cat) => effectiveFilter === "ALL" || effectiveFilter === cat.id)
              .map((category, index) => {
                return (
                  <CategoryCard
                    key={`${category.id}-${effectiveFilter}`}
                    category={category}
                    trackMap={trackMap}
                    defaultExpanded={effectiveFilter === "ALL" ? index === 0 : true}
                    expandSignal={expandSignal}
                  />
                );
              })}

            {/* Step 3: Unassigned / Dropped Tracks Review Pool */}
            {unassignedTrackIdsList.length > 0 &&
              (effectiveFilter === "ALL" || effectiveFilter === "unassigned-review-pool") ? (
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
                  key={`unassigned-${effectiveFilter}`}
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
        <RefinementBar recommendation={recommendation} trackMap={trackMap} />

        {/* Step 16: Batch Export to Spotify */}
        <ExportExecutionPanel recommendation={recommendation} />
      </div>
    </div>
  );
}
