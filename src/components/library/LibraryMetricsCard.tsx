"use client";

import { useSyncExternalStore, type ReactElement } from "react";
import type { LibrarySyncStatus } from "@/types";

export interface LibraryMetricsCardProps {
  readonly status: LibrarySyncStatus;
  readonly cachedTracksCount: number;
  readonly className?: string;
}

function subscribeToMountedState(onStoreChange: () => void): () => void {
  const timeoutId = window.setTimeout(onStoreChange, 0);
  return () => {
    window.clearTimeout(timeoutId);
  };
}

function getMountedSnapshot(): boolean {
  return true;
}

function getServerMountedSnapshot(): boolean {
  return false;
}

/**
 * Displays key library stats (cached tracks, sync state, timestamp) in a clean Swiss grid.
 */
export function LibraryMetricsCard({
  status,
  cachedTracksCount,
  className = "",
}: LibraryMetricsCardProps): ReactElement {
  const isMounted = useSyncExternalStore(
    subscribeToMountedState,
    getMountedSnapshot,
    getServerMountedSnapshot,
  );
  const { phase, updatedAt, startedAt } = status;
  const displayedPhase: LibrarySyncStatus["phase"] = isMounted ? phase : "idle";
  const displayedTracksCount = isMounted ? cachedTracksCount : 0;

  const phaseBadge = {
    idle: { text: "IDLE", color: "text-zinc-400 border-zinc-800" },
    authenticating: { text: "AUTH", color: "text-amber-400 border-amber-900/50" },
    "fetching-library": { text: "SCRAPING", color: "text-emerald-400 border-emerald-900/50" },
    "hydrating-features": { text: "HYDRATING", color: "text-teal-400 border-teal-900/50" },
    ready: { text: "READY", color: "text-[#1DB954] border-[#1DB954]/30" },
    error: { text: "ERROR", color: "text-red-400 border-red-900/50" },
  }[displayedPhase];

  const formattedTime = isMounted
    ? updatedAt !== null
      ? new Date(updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
      : startedAt !== null
        ? new Date(startedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
        : "Never"
    : "--:--";

  return (
    <div
      className={`grid grid-cols-1 divide-y divide-zinc-800/80 rounded-xl border border-zinc-800/80 bg-zinc-950/40 sm:grid-cols-3 sm:divide-x sm:divide-y-0 ${className}`}
    >
      <div className="flex flex-col p-4">
        <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-zinc-500">
          Cached Tracks
        </span>
        <span className="mt-1 font-mono text-xl font-semibold text-zinc-100">
          {displayedTracksCount.toLocaleString()}
        </span>
      </div>

      <div className="flex flex-col p-4">
        <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-zinc-500">
          Sync Phase
        </span>
        <div className="mt-1 flex items-center gap-2">
          <span
            className={`inline-flex items-center rounded border px-2 py-0.5 font-mono text-xs font-semibold ${phaseBadge.color}`}
          >
            {phaseBadge.text}
          </span>
        </div>
      </div>

      <div className="flex flex-col p-4">
        <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-zinc-500">
          Last Updated
        </span>
        <span className="mt-1 font-mono text-sm font-medium text-zinc-300">
          {formattedTime}
        </span>
      </div>
    </div>
  );
}
