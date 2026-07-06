"use client";

import { useState, type ReactElement } from "react";
import type {
  AppErrorCode,
  ClusteringStrategy,
  ClusterRecommendation,
  IsoDateTimeString,
  SpotifyTrack,
} from "@/types";
import { useSession, useSessionDispatch } from "@/context/SessionContext";
import { clearSession } from "@/context/persistence";
import { SyncProgressBar } from "./SyncProgressBar";
import { AudioFeatureToggle } from "./AudioFeatureToggle";
import { LibraryMetricsCard } from "./LibraryMetricsCard";

export interface LibraryIngestionPanelProps {
  readonly onStartSync?: (hydrateAudioFeatures: boolean) => void;
  readonly onTriggerCategorization?: (
    strategy: ClusteringStrategy,
    hydrateAudioFeatures: boolean
  ) => void;
  readonly className?: string;
}

interface ApiErrorPayload {
  readonly code?: AppErrorCode;
  readonly message?: string;
  readonly retryAfterSeconds?: number | null;
}

interface SyncMetaPayload {
  readonly spotifyReportedTotal: number;
  readonly normalizedCount: number;
  readonly skippedCount: number;
  readonly pagesFetched: number;
  readonly hydrated: boolean;
}

interface LibraryApiResponse {
  readonly ok?: boolean;
  readonly value?: readonly SpotifyTrack[];
  readonly syncMeta?: SyncMetaPayload;
  readonly error?: ApiErrorPayload;
}

interface CategorizeApiResponse {
  readonly ok?: boolean;
  readonly value?: ClusterRecommendation;
  readonly error?: ApiErrorPayload;
}

/**
 * Main status panel subscribing to 'useSession' context to visualize library ingestion.
 * Features real-time progress metrics, optional audio-feature hydration controls,
 * and triggers for AI categorization.
 */
export function LibraryIngestionPanel({
  onStartSync,
  onTriggerCategorization,
  className = "",
}: LibraryIngestionPanelProps): ReactElement {
  const session = useSession();
  const dispatch = useSessionDispatch();

  const [hydrateAudioFeatures, setHydrateAudioFeatures] = useState<boolean>(false);
  const [selectedStrategy, setSelectedStrategy] = useState<ClusteringStrategy>("mood");
  const [isCategorizing, setIsCategorizing] = useState<boolean>(false);
  const [categorizeError, setCategorizeError] = useState<string | null>(null);
  const [syncReport, setSyncReport] = useState<SyncMetaPayload | null>(null);

  const { syncStatus, tracks } = session;
  const cachedTracksCount = Object.keys(tracks).length;
  const isSyncing =
    syncStatus.phase === "authenticating" ||
    syncStatus.phase === "fetching-library" ||
    syncStatus.phase === "hydrating-features";
  const hasTracks = cachedTracksCount > 0 || (syncStatus.tracksLoaded > 0);

  const handleStartSync = async (): Promise<void> => {
    if (onStartSync !== undefined) {
      onStartSync(hydrateAudioFeatures);
      return;
    }

    setSyncReport(null);

    const now = new Date().toISOString() as IsoDateTimeString;
    dispatch({
      type: "SET_SYNC_STATUS",
      payload: {
        patch: {
          phase: "fetching-library",
          tracksLoaded: 0,
          totalTracks: null,
          startedAt: now,
          updatedAt: now,
          lastError: null,
        },
      },
    });

    try {
      const response = await fetch(`/api/library?hydrate=${hydrateAudioFeatures ? "true" : "false"}`);
      const data = (await response.json()) as LibraryApiResponse;

      const doneTime = new Date().toISOString() as IsoDateTimeString;

      if (!response.ok || !data.ok || data.value === undefined) {
        const errorMsg = data.error?.message ?? "Failed to scrape library from Spotify API.";
        dispatch({
          type: "SET_SYNC_STATUS",
          payload: {
            patch: {
              phase: "error",
              lastError: {
                code: data.error?.code ?? "spotify/request-failed",
                message: errorMsg,
                httpStatus: response.status,
                retryAfterSeconds: data.error?.retryAfterSeconds ?? null,
                retryable: true,
                cause: null,
                occurredAt: doneTime,
              },
              updatedAt: doneTime,
            },
          },
        });
        return;
      }

      const fetchedTracks = data.value;
      dispatch({
        type: "UPDATE_LIBRARY",
        payload: { tracks: fetchedTracks },
      });

      dispatch({
        type: "SET_SYNC_STATUS",
        payload: {
          patch: {
            phase: "ready",
            tracksLoaded: fetchedTracks.length,
            totalTracks: data.syncMeta?.spotifyReportedTotal ?? fetchedTracks.length,
            updatedAt: doneTime,
            lastError: null,
          },
        },
      });

      // Store sync report for display
      if (data.syncMeta !== undefined) {
        setSyncReport(data.syncMeta);
      }
    } catch (err: unknown) {
      const errorTime = new Date().toISOString() as IsoDateTimeString;
      dispatch({
        type: "SET_SYNC_STATUS",
        payload: {
          patch: {
            phase: "error",
            lastError: {
              code: "spotify/request-failed",
              message: err instanceof Error ? err.message : "Network error while fetching library.",
              httpStatus: null,
              retryAfterSeconds: null,
              retryable: true,
              cause: null,
              occurredAt: errorTime,
            },
            updatedAt: errorTime,
          },
        },
      });
    }
  };

  const handleTriggerCategorization = async (): Promise<void> => {
    if (onTriggerCategorization !== undefined) {
      onTriggerCategorization(selectedStrategy, hydrateAudioFeatures);
      return;
    }

    setIsCategorizing(true);
    setCategorizeError(null);

    try {
      const response = await fetch("/api/categorize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tracks: Object.values(tracks),
          strategy: selectedStrategy,
        }),
      });
      const data = (await response.json()) as CategorizeApiResponse;

      if (!response.ok || !data.ok || data.value === undefined) {
        setCategorizeError(data.error?.message ?? "AI categorization failed.");
        setIsCategorizing(false);
        return;
      }

      dispatch({
        type: "SET_RECOMMENDATION",
        payload: {
          recommendation: data.value,
          makeActive: true,
        },
      });
      setIsCategorizing(false);
    } catch (err: unknown) {
      setCategorizeError(err instanceof Error ? err.message : "Network error during AI categorization.");
      setIsCategorizing(false);
    }
  };

  const strategies: readonly { readonly id: ClusteringStrategy; readonly label: string }[] = [
    { id: "mood", label: "Mood" },
    { id: "sonic-profile", label: "Sonic Profile" },
    { id: "sub-genre", label: "Sub-genre" },
    { id: "era", label: "Era" },
    { id: "hybrid", label: "Hybrid" },
  ];

  const syncSuccessRate =
    syncReport !== null && syncReport.spotifyReportedTotal > 0
      ? Math.round((syncReport.normalizedCount / syncReport.spotifyReportedTotal) * 100)
      : null;

  return (
    <section
      className={`flex flex-col gap-6 rounded-2xl border border-zinc-800/80 bg-zinc-950 p-6 sm:p-8 ${className}`}
      aria-labelledby="library-panel-heading"
    >
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 border-b border-zinc-800/80 pb-6 sm:flex-row sm:items-center">
        <div>
          <h2
            id="library-panel-heading"
            className="text-xl font-semibold tracking-tight text-zinc-100 sm:text-2xl"
          >
            Library Ingestion & AI Readiness
          </h2>
          <p className="mt-1 text-xs text-zinc-400 sm:text-sm">
            Scrape Liked Songs, hydrate sonic metadata, and trigger token-compressed clustering.
          </p>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              clearSession();
              dispatch({ type: "RESET_SESSION" });
              setSyncReport(null);
            }}
            className="inline-flex h-10 items-center justify-center rounded-md border border-zinc-800 bg-zinc-900/60 px-3 text-xs font-semibold text-zinc-400 transition-colors hover:border-red-900/80 hover:bg-red-950/30 hover:text-red-300 sm:text-sm cursor-pointer"
            title="Wipe local session storage and reset dashboard"
          >
            Reset Session
          </button>

          <button
            type="button"
            onClick={() => { void handleStartSync(); }}
            disabled={isSyncing}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-md border border-zinc-700 bg-zinc-900 px-4 text-xs font-semibold text-zinc-200 transition-colors hover:border-zinc-600 hover:bg-zinc-800 hover:text-white disabled:pointer-events-none disabled:opacity-50 sm:text-sm cursor-pointer"
          >
            {isSyncing ? (
              <>
                <span className="h-3 w-3 animate-spin rounded-full border-2 border-zinc-400 border-t-transparent" />
                <span>Syncing Library...</span>
              </>
            ) : (
              <>
                <svg
                  className="h-4 w-4 text-[#1DB954]"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                  <path d="M3 3v5h5" />
                  <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
                  <path d="M16 16h5v5" />
                </svg>
                <span>{hasTracks ? "Re-sync Library" : "Start Library Sync"}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Metrics Card */}
      <LibraryMetricsCard status={syncStatus} cachedTracksCount={cachedTracksCount} />

      {/* Real-time Progress Bar (shown when active or has loaded tracks) */}
      {(isSyncing || syncStatus.tracksLoaded > 0) && (
        <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/20 p-4 sm:p-6">
          <SyncProgressBar status={syncStatus} />
        </div>
      )}

      {/* ── Sync Report ── */}
      {syncReport !== null && syncStatus.phase === "ready" && (
        <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/20 p-4 sm:p-6">
          <div className="mb-4 flex items-center gap-2">
            <svg
              className="h-4 w-4 text-[#1DB954]"
              viewBox="0 0 20 20"
              fill="currentColor"
              aria-hidden="true"
            >
              <path
                fillRule="evenodd"
                d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm3.857-9.809a.75.75 0 0 0-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 1 0-1.06 1.061l2.5 2.5a.75.75 0 0 0 1.137-.089l4-5.5Z"
                clipRule="evenodd"
              />
            </svg>
            <span className="text-sm font-semibold text-zinc-200">Sync Report</span>
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div className="flex flex-col gap-1">
              <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                Synced
              </span>
              <span className="font-mono text-lg font-semibold text-[#1DB954]">
                {syncReport.normalizedCount.toLocaleString()}
              </span>
            </div>

            <div className="flex flex-col gap-1">
              <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                Spotify Total
              </span>
              <span className="font-mono text-lg font-semibold text-zinc-200">
                {syncReport.spotifyReportedTotal.toLocaleString()}
              </span>
            </div>

            <div className="flex flex-col gap-1">
              <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                Skipped
              </span>
              <span
                className={`font-mono text-lg font-semibold ${
                  syncReport.skippedCount > 0 ? "text-amber-400" : "text-zinc-400"
                }`}
              >
                {syncReport.skippedCount.toLocaleString()}
              </span>
            </div>

            <div className="flex flex-col gap-1">
              <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                Success Rate
              </span>
              <span
                className={`font-mono text-lg font-semibold ${
                  syncSuccessRate !== null && syncSuccessRate >= 95
                    ? "text-[#1DB954]"
                    : syncSuccessRate !== null && syncSuccessRate >= 80
                      ? "text-amber-400"
                      : "text-red-400"
                }`}
              >
                {syncSuccessRate !== null ? `${syncSuccessRate}%` : "—"}
              </span>
            </div>
          </div>

          {/* Detail chips */}
          <div className="mt-4 flex flex-wrap gap-2 border-t border-zinc-800/80 pt-4">
            <span className="rounded border border-zinc-800 bg-zinc-900/60 px-2 py-1 font-mono text-[11px] text-zinc-400">
              {syncReport.pagesFetched} pages fetched
            </span>
            <span className="rounded border border-zinc-800 bg-zinc-900/60 px-2 py-1 font-mono text-[11px] text-zinc-400">
              {syncReport.hydrated ? "Audio features hydrated" : "Minimal metadata only"}
            </span>
            {syncReport.skippedCount > 0 && (
              <span className="rounded border border-amber-900/50 bg-amber-950/20 px-2 py-1 font-mono text-[11px] text-amber-400">
                {syncReport.skippedCount} tracks unavailable (removed from Spotify catalog)
              </span>
            )}
          </div>
        </div>
      )}

      {/* Error Banners */}
      {syncStatus.phase === "error" && syncStatus.lastError !== null && (
        <div className="flex flex-col gap-3 rounded-xl border border-red-900/50 bg-red-950/20 p-4 text-xs text-red-300 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <svg
              className="h-4 w-4 shrink-0 text-red-400"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
            <span>
              <strong>Sync Error:</strong> {syncStatus.lastError.message}
            </span>
          </div>
          <button
            type="button"
            onClick={() => { void handleStartSync(); }}
            className="inline-flex items-center justify-center rounded border border-red-800 bg-red-900/40 px-3 py-1 font-mono text-[11px] font-semibold text-red-200 transition-colors hover:bg-red-900/60 cursor-pointer"
          >
            Retry Sync
          </button>
        </div>
      )}

      {categorizeError !== null && (
        <div className="flex items-center justify-between rounded-xl border border-red-900/50 bg-red-950/20 p-4 text-xs text-red-300">
          <span>
            <strong>AI Categorization Error:</strong> {categorizeError}
          </span>
          <button
            type="button"
            onClick={() => { setCategorizeError(null); }}
            className="text-zinc-400 hover:text-white cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Controls: Audio Feature Hydration Toggle & Strategy Selection */}
      <div className="grid grid-cols-1 gap-6 pt-2 lg:grid-cols-2">
        <AudioFeatureToggle
          checked={hydrateAudioFeatures}
          onChange={setHydrateAudioFeatures}
          disabled={isSyncing || isCategorizing}
        />

        <div className="flex flex-col justify-between rounded-xl border border-zinc-800/80 bg-zinc-950/40 p-4">
          <div className="flex flex-col gap-1">
            <span className="text-sm font-semibold text-zinc-200">
              Clustering Strategy
            </span>
            <span className="text-xs text-zinc-400">
              Select the lens for LLM categorization.
            </span>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            {strategies.map((strat) => (
              <button
                key={strat.id}
                type="button"
                onClick={() => { setSelectedStrategy(strat.id); }}
                disabled={isSyncing || isCategorizing}
                className={`rounded-md px-3 py-1.5 font-mono text-xs font-medium transition-colors cursor-pointer ${
                  selectedStrategy === strat.id
                    ? "bg-[#1DB954] text-black font-bold shadow-sm"
                    : "border border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                }`}
              >
                {strat.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Footer Action: Trigger Categorization */}
      <div className="flex flex-col items-center justify-between gap-4 border-t border-zinc-800/80 pt-6 sm:flex-row">
        <div className="text-xs text-zinc-400">
          {hydrateAudioFeatures
            ? "⚡ Sonic metadata (energy, valence, tempo) will be included in the AI prompt."
            : "ℹ️ Minimal metadata mode (title, artist, year) selected."}
        </div>

        <button
          type="button"
          onClick={() => { void handleTriggerCategorization(); }}
          disabled={isSyncing || isCategorizing || !hasTracks}
          className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-md bg-[#1DB954] px-6 text-sm font-semibold text-black transition-colors hover:bg-[#1ed760] active:bg-[#1aa34a] disabled:pointer-events-none disabled:opacity-40 sm:w-auto cursor-pointer"
        >
          {isCategorizing ? (
            <>
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-black border-t-transparent" />
              <span>Categorizing with AI...</span>
            </>
          ) : (
            <>
              <span>Trigger AI Categorization</span>
              <svg
                className="h-4 w-4"
                viewBox="0 0 20 20"
                fill="currentColor"
                aria-hidden="true"
              >
                <path
                  fillRule="evenodd"
                  d="M3 10a.75.75 0 0 1 .75-.75h10.638L10.23 5.29a.75.75 0 1 1 1.04-1.08l5.5 5.5a.75.75 0 0 1 0 1.08l-5.5 5.5a.75.75 0 1 1-1.04-1.08l4.158-3.96H3.75A.75.75 0 0 1 3 10Z"
                  clipRule="evenodd"
                />
              </svg>
            </>
          )}
        </button>
      </div>
    </section>
  );
}
