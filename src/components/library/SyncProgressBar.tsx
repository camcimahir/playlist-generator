import type { ReactElement } from "react";
import type { LibrarySyncStatus } from "@/types";

export interface SyncProgressBarProps {
  readonly status: LibrarySyncStatus;
  readonly className?: string;
}

/**
 * Animated progress bar rendering real-time metrics ('tracksLoaded' out of 'totalTracks')
 * during Spotify Liked Songs ingestion and audio-feature hydration.
 * Styled in a clean Swiss/Linear minimalist aesthetic.
 */
export function SyncProgressBar({
  status,
  className = "",
}: SyncProgressBarProps): ReactElement {
  const { phase, tracksLoaded, totalTracks } = status;

  const isSyncing = phase === "fetching-library" || phase === "hydrating-features";
  const isIndeterminate = (totalTracks === null || tracksLoaded === 0) && isSyncing;

  // Calculate percentage safely
  const percentage =
    totalTracks !== null && totalTracks > 0
      ? Math.min(100, Math.round((tracksLoaded / totalTracks) * 100))
      : tracksLoaded > 0
        ? 50
        : 0;

  const phaseLabel = {
    idle: "Library sync idle",
    authenticating: "Authenticating with Spotify...",
    "fetching-library": "Scraping Liked Songs from Spotify...",
    "hydrating-features": "Hydrating audio features (energy, valence, tempo)...",
    ready: "Library ingestion complete",
    error: "Sync paused due to error",
  }[phase];

  return (
    <div className={`flex flex-col gap-2.5 ${className}`}>
      {/* Header Info */}
      <div className="flex items-center justify-between text-xs font-medium">
        <div className="flex items-center gap-2 text-zinc-300">
          {isSyncing && (
            <span className="h-2 w-2 animate-pulse rounded-full bg-[#1DB954]" />
          )}
          <span>{phaseLabel}</span>
        </div>
        <div className="font-mono text-zinc-400">
          {isIndeterminate ? (
            <span className="animate-pulse text-zinc-400">Streaming pages from Spotify...</span>
          ) : (
            <>
              {tracksLoaded.toLocaleString()}
              {totalTracks !== null ? ` / ${totalTracks.toLocaleString()}` : ""}{" "}
              <span className="text-zinc-500">tracks</span>
              {totalTracks !== null ? ` (${percentage}%)` : ""}
            </>
          )}
        </div>
      </div>

      {/* Progress Bar Track */}
      <div
        className="relative h-2 w-full overflow-hidden rounded-full border border-zinc-800/80 bg-zinc-950"
        role="progressbar"
        aria-valuenow={isIndeterminate ? undefined : percentage}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Library ingestion progress"
      >
        <div
          className={`h-full bg-[#1DB954] transition-all duration-300 ease-out ${
            isIndeterminate ? "w-2/3 animate-pulse" : ""
          }`}
          style={!isIndeterminate ? { width: `${percentage}%` } : undefined}
        />
      </div>
    </div>
  );
}
