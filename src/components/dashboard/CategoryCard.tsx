"use client";

import { useState, type ReactElement } from "react";
import type { PlaylistCategory, SpotifyTrack, SpotifyTrackId } from "@/types";
import { Droppable, Draggable } from "@hello-pangea/dnd";

export interface CategoryCardProps {
  readonly category: PlaylistCategory;
  readonly trackMap?: Readonly<Record<SpotifyTrackId, SpotifyTrack>>;
  readonly tracks?: readonly SpotifyTrack[];
  /** Whether this card represents the unassigned/needs-review pool */
  readonly isUnassigned?: boolean;
  /** Whether the accordion is initially expanded */
  readonly defaultExpanded?: boolean;
  /** Signal object to toggle expanded state from parent control panels */
  readonly expandSignal?: { readonly expanded: boolean; readonly timestamp: number } | null;
  /** Optional callback triggered when a track row is clicked or interacted with */
  readonly onTrackSelect?: (track: SpotifyTrack) => void;
  readonly className?: string;
}

/**
 * Helper to format milliseconds into m:ss string.
 */
function formatDuration(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

/**
 * Expandable accordion card component representing a proposed playlist category
 * or the unassigned review pool.
 *
 * When collapsed, displays the header, track count badge, and AI rationale.
 * When expanded, renders a cleanly styled, scrollable track list prepared
 * with drag-and-drop handle placeholders for Step 16.
 */
export function CategoryCard({
  category,
  trackMap,
  tracks,
  isUnassigned = false,
  defaultExpanded = false,
  expandSignal = null,
  onTrackSelect,
  className = "",
}: CategoryCardProps): ReactElement {
  const [isExpanded, setIsExpanded] = useState<boolean>(defaultExpanded);
  const [prevSignalTimestamp, setPrevSignalTimestamp] = useState<number | null>(
    null
  );

  if (
    expandSignal !== undefined &&
    expandSignal !== null &&
    expandSignal.timestamp !== prevSignalTimestamp
  ) {
    setPrevSignalTimestamp(expandSignal.timestamp);
    setIsExpanded(expandSignal.expanded);
  }

  // Determine list of items to render: prioritize mapping category.trackIds against trackMap
  const rawItemsToRender: readonly {
    readonly trackId: SpotifyTrackId;
    readonly track: SpotifyTrack | undefined;
  }[] =
    trackMap !== undefined
      ? category.trackIds.map((id) => ({ trackId: id, track: trackMap[id] }))
      : tracks !== undefined
      ? tracks.map((t) => ({ trackId: t.id, track: t }))
      : category.trackIds.map((id) => ({ trackId: id, track: undefined }));

  const seenTrackIds = new Set<string>();
  const itemsToRender = rawItemsToRender.filter((item) => {
    if (seenTrackIds.has(item.trackId)) return false;
    seenTrackIds.add(item.trackId);
    return true;
  });

  // Determine styling theme based on whether this is the unassigned review pool
  const containerClasses = isUnassigned
    ? "border-amber-500/40 bg-gradient-to-b from-amber-950/40 via-zinc-900/95 to-zinc-950/95 shadow-lg shadow-amber-950/10 hover:border-amber-500/60 hover:shadow-amber-950/20"
    : "border-zinc-800/80 bg-gradient-to-b from-zinc-900/95 to-zinc-950/95 shadow-xl hover:border-zinc-700/80 hover:shadow-2xl hover:shadow-emerald-950/20";

  const titleHoverClass = isUnassigned
    ? "group-hover:text-amber-300"
    : "group-hover:text-[#1DB954]";

  return (
    <div
      className={`group relative rounded-2xl border p-1 transition-all duration-300 ${containerClasses} ${className}`}
      data-category-id={category.id}
      data-unassigned={isUnassigned}
      data-drop-target="true"
    >
      {/* Ambient background glow container */}
      {category.color !== null && !isUnassigned && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl">
          <div
            className="absolute -left-16 -top-16 h-36 w-36 rounded-full opacity-15 blur-3xl transition-opacity group-hover:opacity-25"
            style={{ backgroundColor: category.color }}
            aria-hidden="true"
          />
        </div>
      )}

      {/* Accordion Header (Clickable Toggle) */}
      <button
        type="button"
        onClick={() => setIsExpanded((prev) => !prev)}
        aria-expanded={isExpanded}
        className="flex w-full items-start justify-between gap-4 p-5 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1DB954]/50 rounded-xl"
      >
        <div className="flex flex-1 items-start gap-4">
          {/* Category Icon */}
          <div
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border shadow-sm transition-transform duration-300 group-hover:scale-105 ${
              isUnassigned
                ? "border-amber-500/30 bg-amber-500/10 text-amber-400"
                : "border-zinc-700/50 bg-zinc-800/80 text-[#1DB954]"
            }`}
          >
            {isUnassigned ? (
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
                  d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"
                />
              </svg>
            ) : (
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
                  d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3"
                />
              </svg>
            )}
          </div>

          {/* Title, Badges & Description */}
          <div className="flex flex-1 flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h3
                className={`text-lg font-semibold tracking-tight text-white transition-colors ${titleHoverClass}`}
              >
                {category.name}
              </h3>

              {/* Status / Count Badges */}
              {isUnassigned ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-amber-300 shadow-inner">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-400 animate-pulse" />
                  Needs Review
                </span>
              ) : null}

              <span className="inline-flex items-center justify-center rounded-full border border-zinc-700/60 bg-zinc-800/80 px-2.5 py-0.5 text-xs font-medium text-zinc-300 shadow-sm">
                {itemsToRender.length} {itemsToRender.length === 1 ? "track" : "tracks"}
              </span>

              {!isUnassigned && category.confidence > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-400">
                  {Math.round(category.confidence * 100)}% match
                </span>
              ) : null}
            </div>

            <p className="text-sm leading-relaxed text-zinc-400 line-clamp-2">
              {category.description}
            </p>
          </div>
        </div>

        {/* Expand/Collapse Chevron */}
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-zinc-800 bg-zinc-900 text-zinc-400 transition-all duration-300 group-hover:border-zinc-700 group-hover:text-white mt-1">
          <svg
            className={`h-4 w-4 transform transition-transform duration-300 ${
              isExpanded ? "rotate-180" : ""
            }`}
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
            aria-hidden="true"
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
          </svg>
        </div>
      </button>

      {/* Expandable Track List Section */}
      {isExpanded ? (
        <div className="border-t border-zinc-800/60 bg-black/40 px-4 pb-4 pt-3 transition-all duration-300">
          {/* Drop Target Preparedness Hint */}
          <div className="mb-3 flex items-center justify-between rounded-xl border border-dashed border-zinc-800/80 bg-zinc-900/40 px-3 py-2 text-xs text-zinc-400 transition-colors hover:border-zinc-700">
            <span className="flex items-center gap-2">
              <svg
                className="h-3.5 w-3.5 text-[#1DB954]"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4"
                />
              </svg>
              <span className="text-zinc-300 font-medium">
                Drag and drop tracks to reorder or move between categories
              </span>
            </span>
            <span className="font-mono text-[10px] text-zinc-500">
              Target ID: {category.id}
            </span>
          </div>

          {/* Scrollable Track List */}
          <Droppable droppableId={category.id} type="TRACK">
            {(provided, snapshot) => (
              <div
                ref={provided.innerRef}
                {...provided.droppableProps}
                className={`max-h-[420px] overflow-y-auto overscroll-contain pr-1 divide-y divide-zinc-800/40 custom-scrollbar scrollbar-thin scrollbar-track-transparent scrollbar-thumb-zinc-800 hover:scrollbar-thumb-zinc-700 rounded-xl transition-colors duration-200 ${
                  snapshot.isDraggingOver
                    ? "bg-[#1DB954]/5 ring-1 ring-[#1DB954]/30 p-1"
                    : ""
                }`}
              >
                {itemsToRender.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-10 text-center text-sm text-zinc-500">
                    <p className="font-medium text-zinc-400">No tracks in this category yet</p>
                    <p className="mt-1 text-xs text-zinc-500">
                      Drag songs here from other categories or the review pool.
                    </p>
                  </div>
                ) : (
                  itemsToRender.map(({ trackId, track }, index) => {
                    // Defensive null-guarding: render safe fallback row if track is missing from catalog
                    if (track === undefined) {
                      return (
                        <Draggable key={trackId} draggableId={trackId} index={index}>
                          {(dragProvided, dragSnapshot) => (
                            <div
                              ref={dragProvided.innerRef}
                              {...dragProvided.draggableProps}
                              {...dragProvided.dragHandleProps}
                              data-track-id={trackId}
                              data-category-id={category.id}
                              data-missing-track="true"
                              className={`flex items-center justify-between gap-4 rounded-xl px-3 py-2.5 transition-all duration-200 bg-amber-950/20 border border-amber-900/40 text-amber-300 ${
                                dragSnapshot.isDragging
                                  ? "shadow-2xl ring-2 ring-amber-400 scale-[1.02] z-50 opacity-95"
                                  : ""
                              }`}
                              style={dragProvided.draggableProps.style}
                            >
                              <div className="flex min-w-0 flex-1 items-center gap-3">
                                <span className="w-5 text-right font-mono text-xs text-amber-500/70 shrink-0">
                                  {index + 1}
                                </span>
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2">
                                    <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-amber-500/20 text-[10px] font-bold text-amber-400 shrink-0">
                                      !
                                    </span>
                                    <p className="truncate font-medium text-amber-300">
                                      Track Unavailable in Catalog
                                    </p>
                                  </div>
                                  <p className="truncate font-mono text-xs text-amber-500/70">
                                    ID: {trackId}
                                  </p>
                                </div>
                              </div>
                              <div className="flex items-center gap-4 shrink-0 text-right">
                                <span className="font-mono text-xs text-amber-500/70">—</span>
                                <span className="w-10 font-mono text-xs text-amber-500/70">0:00</span>
                              </div>
                            </div>
                          )}
                        </Draggable>
                      );
                    }

                    const primaryArtist =
                      track.artists[0]?.name ?? "Unknown Artist";
                    const allArtists =
                      track.artists.map((a) => a.name).join(", ") || "Unknown Artist";
                    const releaseYear = track.album.releaseDate
                      ? track.album.releaseDate.slice(0, 4)
                      : "—";

                    return (
                      <Draggable key={track.id} draggableId={track.id} index={index}>
                        {(dragProvided, dragSnapshot) => (
                          <div
                            ref={dragProvided.innerRef}
                            {...dragProvided.draggableProps}
                            {...dragProvided.dragHandleProps}
                            data-track-id={track.id}
                            data-category-id={category.id}
                            data-drag-handle="true"
                            onClick={() => {
                              if (onTrackSelect !== undefined) {
                                onTrackSelect(track);
                              }
                            }}
                            className={`group/row flex items-center justify-between gap-4 rounded-xl px-3 py-2.5 transition-all duration-200 cursor-grab active:cursor-grabbing ${
                              dragSnapshot.isDragging
                                ? "bg-zinc-800 shadow-2xl ring-2 ring-[#1DB954] scale-[1.02] z-50 opacity-95 text-white"
                                : "hover:bg-zinc-800/60 hover:shadow-sm"
                            }`}
                            style={dragProvided.draggableProps.style}
                          >
                            {/* Left: Drag Handle, Index, Title & Artist */}
                            <div className="flex min-w-0 flex-1 items-center gap-3">
                              {/* Drag Handle Icon */}
                              <div
                                className="cursor-grab active:cursor-grabbing text-zinc-600 transition-colors hover:text-zinc-300 p-1 -ml-1 shrink-0"
                                title="Drag track"
                              >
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
                                    d="M8 6h.01M8 12h.01M8 18h.01M16 6h.01M16 12h.01M16 18h.01"
                                  />
                                </svg>
                              </div>

                              {/* Row Index */}
                              <span className="w-5 text-right font-mono text-xs text-zinc-500 shrink-0">
                                {index + 1}
                              </span>

                              {/* Track Title and Artist */}
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <p
                                    className="truncate font-medium text-zinc-200 transition-colors group-hover/row:text-white"
                                    title={track.name}
                                  >
                                    {track.name}
                                  </p>
                                  {track.explicit ? (
                                    <span
                                      className="shrink-0 rounded border border-zinc-700 bg-zinc-800 px-1 py-0.2 text-[9px] font-bold text-zinc-400"
                                      title="Explicit"
                                    >
                                      E
                                    </span>
                                  ) : null}
                                </div>
                                <p
                                  className="truncate text-xs text-zinc-400 transition-colors group-hover/row:text-zinc-300"
                                  title={allArtists}
                                >
                                  {primaryArtist}
                                </p>
                              </div>
                            </div>

                            {/* Right: Release Year & Duration */}
                            <div className="flex items-center gap-4 shrink-0 text-right">
                              <span
                                className="font-mono text-xs text-zinc-400"
                                title={`Released: ${track.album.releaseDate}`}
                              >
                                {releaseYear}
                              </span>
                              <span className="w-10 font-mono text-xs text-zinc-500">
                                {formatDuration(track.durationMs)}
                              </span>
                            </div>
                          </div>
                        )}
                      </Draggable>
                    );
                  })
                )}
                {provided.placeholder}
              </div>
            )}
          </Droppable>
        </div>
      ) : (
        <Droppable droppableId={category.id} type="TRACK">
          {(provided, snapshot) => (
            <div
              ref={provided.innerRef}
              {...provided.droppableProps}
              className={`transition-all duration-300 rounded-b-2xl border-t border-zinc-800/40 px-4 ${
                snapshot.isDraggingOver
                  ? "py-3 bg-[#1DB954]/15 border-[#1DB954]/50 text-[#1DB954] shadow-inner"
                  : "py-2 bg-zinc-900/30 text-zinc-500 hover:bg-zinc-900/50 hover:text-zinc-400"
              }`}
            >
              <div className="flex items-center justify-center gap-2 text-xs font-medium">
                <svg
                  className={`h-4 w-4 ${snapshot.isDraggingOver ? "animate-bounce" : ""}`}
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                  aria-hidden="true"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 14l-7 7m0 0l-7-7m7 7V3" />
                </svg>
                <span>
                  {snapshot.isDraggingOver
                    ? `Drop song here to add to ${category.name}`
                    : `Drop zone for ${category.name} (collapsed)`}
                </span>
              </div>
              {provided.placeholder}
            </div>
          )}
        </Droppable>
      )}
    </div>
  );
}
