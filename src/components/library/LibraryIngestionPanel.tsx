"use client";

import { useState, useEffect, useRef, type ReactElement, type KeyboardEvent } from "react";
import type {
  AppErrorCode,
  ClusteringStrategy,
  ClusterRecommendation,
  IsoDateTimeString,
  SpotifyPlaylistMetadata,
  SpotifyTrack,
} from "@/types";
import { useSession, useSessionDispatch } from "@/context/SessionContext";
import { clearSession } from "@/context/persistence";
import { readNdjsonStream } from "@/context/streaming";
import { SyncProgressBar } from "./SyncProgressBar";
import { AudioFeatureToggle } from "./AudioFeatureToggle";
import { CustomizationPanel } from "@/components/dashboard";

export interface LibraryIngestionPanelProps {
  readonly onStartSync?: (hydrateAudioFeatures: boolean, selectedSourceIds?: readonly string[]) => void;
  readonly onTriggerCategorization?: (
    strategy: ClusteringStrategy,
    hydrateAudioFeatures: boolean
  ) => void;
  readonly onCategorizationStateChange?: (isCategorizing: boolean) => void;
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
  readonly sonicProfileDisabled?: boolean;
}

interface LibraryStreamResult {
  readonly ok?: boolean;
  readonly value?: readonly SpotifyTrack[];
  readonly syncMeta?: SyncMetaPayload;
  readonly error?: ApiErrorPayload;
}

interface CategorizeStreamResult {
  readonly ok?: boolean;
  readonly value?: ClusterRecommendation;
  readonly error?: ApiErrorPayload;
}

/** Live progress of an in-flight AI categorization run (mirrors CategorizeProgress). */
interface AiProgressState {
  readonly stage: "preparing" | "categorizing" | "consolidating" | "finalizing";
  readonly completed: number;
  readonly total: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isProgressLine(line: unknown): line is Record<string, unknown> & { type: "progress" } {
  return isRecord(line) && line["type"] === "progress";
}

function isResultLine(line: unknown): line is Record<string, unknown> & { type: "result" } {
  return isRecord(line) && line["type"] === "result";
}

function asFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

const STRATEGY_CHOICES: readonly {
  readonly id: ClusteringStrategy;
  readonly label: string;
  readonly hint: string;
  readonly needsAudioFeatures?: boolean;
}[] = [
  { id: "mood", label: "Mood", hint: "By feeling — workout energy, late-night chill, rainy-day melancholy" },
  { id: "sub-genre", label: "Sub-genre", hint: "Precise styles — shoegaze, boom bap, deep house" },
  { id: "era", label: "Era", hint: "By decade and scene — 80s synths, 2000s indie" },
  { id: "sonic-profile", label: "Sound", hint: "By acoustics — energy, danceability, positivity", needsAudioFeatures: true },
  { id: "hybrid", label: "Hybrid", hint: "Blends mood, genre and era into curator-grade playlists", needsAudioFeatures: true },
  { id: "custom", label: "Custom", hint: "You name the playlists, the AI fills them" },
];

/**
 * The dashboard's guided setup flow, rendered as two step cards:
 *
 *   Step 1 — Choose your music: pick sources and sync them with live,
 *   streamed page-by-page progress.
 *   Step 2 — Create your playlists: pick a strategy, set the playlist count,
 *   and run AI categorization with a live batch progress bar and a clear
 *   completion cue.
 */
export function LibraryIngestionPanel({
  onStartSync,
  onTriggerCategorization,
  onCategorizationStateChange,
  className = "",
}: LibraryIngestionPanelProps): ReactElement {
  const session = useSession();
  const dispatch = useSessionDispatch();

  const [hydrateAudioFeatures, setHydrateAudioFeatures] = useState<boolean>(false);
  const [selectedStrategy, setSelectedStrategy] = useState<ClusteringStrategy>("mood");
  const [isCategorizing, setIsCategorizing] = useState<boolean>(false);
  const [categorizeError, setCategorizeError] = useState<string | null>(null);
  const [aiProgress, setAiProgress] = useState<AiProgressState | null>(null);
  const [completedPlaylistCount, setCompletedPlaylistCount] = useState<number | null>(null);
  const [syncReport, setSyncReport] = useState<SyncMetaPayload | null>(null);
  const [isLoadingSources, setIsLoadingSources] = useState<boolean>(false);
  const [sourcesError, setSourcesError] = useState<string | null>(null);
  const [sourcesOpen, setSourcesOpen] = useState<boolean | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState<boolean>(false);
  const [newTitleInput, setNewTitleInput] = useState<string>("");
  const hasLoadedSourcesRef = useRef<boolean>(false);

  useEffect(() => {
    if (onCategorizationStateChange !== undefined) {
      onCategorizationStateChange(isCategorizing);
    }
  }, [isCategorizing, onCategorizationStateChange]);

  const { syncStatus, tracks, customParams } = session;
  const { targetCategoryCount, customCategoryTitles = [], allowOverlaps } = customParams;
  const cachedTracksCount = Object.keys(tracks).length;
  const isSyncing =
    syncStatus.phase === "authenticating" ||
    syncStatus.phase === "fetching-library" ||
    syncStatus.phase === "hydrating-features";
  const hasTracks = cachedTracksCount > 0 || syncStatus.tracksLoaded > 0;

  const availableSources = syncStatus.availableSources ?? [];
  const selectedSourceIds = syncStatus.selectedSourceIds ?? ["liked-songs"];
  const isSonicDisabled = syncStatus.sonicProfileDisabled === true || syncReport?.sonicProfileDisabled === true;

  // The source picker starts open until music is loaded, then collapses to a summary.
  const isSourcesExpanded = sourcesOpen ?? !hasTracks;

  const loadSources = async (): Promise<void> => {
    setIsLoadingSources(true);
    setSourcesError(null);
    try {
      const response = await fetch("/api/library?mode=sources");
      const data = (await response.json()) as {
        ok?: boolean;
        value?: readonly SpotifyPlaylistMetadata[];
        error?: ApiErrorPayload;
      };
      if (response.ok && data.ok && Array.isArray(data.value)) {
        dispatch({
          type: "SET_SYNC_STATUS",
          payload: { patch: { availableSources: data.value } },
        });
      } else {
        setSourcesError(data.error?.message ?? "Couldn't load your playlists from Spotify.");
      }
    } catch (err: unknown) {
      setSourcesError(err instanceof Error ? err.message : "Network error while loading playlists.");
    } finally {
      setIsLoadingSources(false);
    }
  };

  useEffect(() => {
    if (!hasLoadedSourcesRef.current && availableSources.length === 0) {
      hasLoadedSourcesRef.current = true;
      void loadSources();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleToggleSource = (sourceId: string): void => {
    const nextIds = selectedSourceIds.includes(sourceId)
      ? selectedSourceIds.filter((id) => id !== sourceId)
      : [...selectedSourceIds, sourceId];
    dispatch({ type: "SET_SYNC_STATUS", payload: { patch: { selectedSourceIds: nextIds } } });
  };

  const handleSelectAllSources = (): void => {
    dispatch({
      type: "SET_SYNC_STATUS",
      payload: { patch: { selectedSourceIds: availableSources.map((s) => s.id) } },
    });
  };

  const handleResetToLikedSongs = (): void => {
    dispatch({ type: "SET_SYNC_STATUS", payload: { patch: { selectedSourceIds: ["liked-songs"] } } });
  };

  const expectedTotalTracks = selectedSourceIds.reduce((sum, id) => {
    const source = availableSources.find((s) => s.id === id);
    return sum + (source?.trackCount ?? 0);
  }, 0);

  const handleStartSync = async (): Promise<void> => {
    if (onStartSync !== undefined) {
      onStartSync(hydrateAudioFeatures, selectedSourceIds);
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
          totalTracks: expectedTotalTracks > 0 ? expectedTotalTracks : null,
          startedAt: now,
          updatedAt: now,
          lastError: null,
        },
      },
    });

    const failSync = (message: string, code: AppErrorCode, httpStatus: number | null): void => {
      dispatch({
        type: "SET_SYNC_STATUS",
        payload: {
          patch: {
            phase: "error",
            lastError: {
              code,
              message,
              httpStatus,
              retryAfterSeconds: null,
              retryable: true,
              cause: null,
              occurredAt: new Date().toISOString() as IsoDateTimeString,
            },
          },
        },
      });
    };

    try {
      const response = await fetch("/api/library?stream=1", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
        body: JSON.stringify({ selectedSourceIds, hydrate: hydrateAudioFeatures }),
      });

      // Auth/validation failures respond with plain JSON before streaming starts.
      if (!response.ok || !(response.headers.get("content-type") ?? "").includes("x-ndjson")) {
        const data = (await response.json()) as LibraryStreamResult;
        failSync(
          data.error?.message ?? "Couldn't load your music from Spotify.",
          data.error?.code ?? "spotify/request-failed",
          response.status,
        );
        return;
      }

      let sawResult = false;
      await readNdjsonStream(response, (line) => {
        if (isProgressLine(line)) {
          const tracksLoaded = asFiniteNumber(line["tracksLoaded"]) ?? 0;
          const serverTotal = asFiniteNumber(line["totalTracks"]);
          const stage = line["stage"] === "hydrating-features" ? "hydrating-features" : "fetching-library";
          dispatch({
            type: "SET_SYNC_STATUS",
            payload: {
              patch: {
                phase: stage,
                tracksLoaded,
                totalTracks: serverTotal ?? (expectedTotalTracks > 0 ? expectedTotalTracks : null),
              },
            },
          });
          return;
        }
        if (isResultLine(line)) {
          sawResult = true;
          const result = line as LibraryStreamResult;
          if (result.ok !== true || result.value === undefined) {
            failSync(
              result.error?.message ?? "Couldn't load your music from Spotify.",
              result.error?.code ?? "spotify/request-failed",
              null,
            );
            return;
          }
          dispatch({ type: "UPDATE_LIBRARY", payload: { tracks: result.value } });
          dispatch({
            type: "SET_SYNC_STATUS",
            payload: {
              patch: {
                phase: "ready",
                tracksLoaded: result.value.length,
                totalTracks: result.syncMeta?.spotifyReportedTotal ?? result.value.length,
                lastError: null,
                sonicProfileDisabled: result.syncMeta?.sonicProfileDisabled ?? false,
              },
            },
          });
          if (result.syncMeta !== undefined) {
            setSyncReport(result.syncMeta);
            if (result.syncMeta.sonicProfileDisabled === true) {
              setSelectedStrategy((prev) => (prev === "sonic-profile" || prev === "hybrid" ? "mood" : prev));
            }
          }
          setSourcesOpen(false);
        }
      });

      if (!sawResult) {
        failSync("The sync stream ended unexpectedly. Please try again.", "spotify/request-failed", null);
      }
    } catch (err: unknown) {
      failSync(
        err instanceof Error ? err.message : "Network error while syncing your music.",
        "spotify/request-failed",
        null,
      );
    }
  };

  const handleTriggerCategorization = async (): Promise<void> => {
    if (onTriggerCategorization !== undefined) {
      onTriggerCategorization(selectedStrategy, hydrateAudioFeatures);
      return;
    }

    setIsCategorizing(true);
    setCategorizeError(null);
    setCompletedPlaylistCount(null);
    setAiProgress({ stage: "preparing", completed: 0, total: 0 });

    try {
      const response = await fetch("/api/categorize?stream=1", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
        body: JSON.stringify({
          tracks: Object.values(tracks),
          strategy: selectedStrategy,
          customParams,
        }),
      });

      if (!response.ok || !(response.headers.get("content-type") ?? "").includes("x-ndjson")) {
        const data = (await response.json()) as CategorizeStreamResult;
        setCategorizeError(data.error?.message ?? "AI organization failed. Please try again.");
        return;
      }

      let sawResult = false;
      await readNdjsonStream(response, (line) => {
        if (isProgressLine(line)) {
          const stageValue = line["stage"];
          const stage: AiProgressState["stage"] =
            stageValue === "categorizing" || stageValue === "consolidating" || stageValue === "finalizing"
              ? stageValue
              : "preparing";
          setAiProgress({
            stage,
            completed: asFiniteNumber(line["batchesCompleted"]) ?? 0,
            total: asFiniteNumber(line["totalBatches"]) ?? 0,
          });
          return;
        }
        if (isResultLine(line)) {
          sawResult = true;
          const result = line as CategorizeStreamResult;
          if (result.ok !== true || result.value === undefined) {
            setCategorizeError(result.error?.message ?? "AI organization failed. Please try again.");
            return;
          }
          dispatch({
            type: "SET_RECOMMENDATION",
            payload: { recommendation: result.value, makeActive: true },
          });
          setCompletedPlaylistCount(result.value.categories.length);
          // Completion cue: scroll the fresh results into view once rendered.
          window.setTimeout(() => {
            document.getElementById("ai-results")?.scrollIntoView({ behavior: "smooth", block: "start" });
          }, 250);
        }
      });

      if (!sawResult) {
        setCategorizeError("The AI run ended unexpectedly. Please try again.");
      }
    } catch (err: unknown) {
      setCategorizeError(err instanceof Error ? err.message : "Network error during AI organization.");
    } finally {
      setIsCategorizing(false);
      setAiProgress(null);
    }
  };

  /* ── Custom parameter handlers ── */

  const handleTargetCountChange = (val: string): void => {
    const num = parseInt(val, 10);
    const count = !Number.isNaN(num) && num > 0 ? Math.min(num, 50) : undefined;
    dispatch({ type: "SET_CUSTOM_PARAMS", payload: { params: { targetCategoryCount: count } } });
  };

  const handleAddTitle = (): void => {
    const trimmed = newTitleInput.trim();
    if (trimmed.length === 0 || customCategoryTitles.includes(trimmed)) {
      setNewTitleInput("");
      return;
    }
    dispatch({
      type: "SET_CUSTOM_PARAMS",
      payload: { params: { customCategoryTitles: [...customCategoryTitles, trimmed] } },
    });
    setNewTitleInput("");
  };

  const handleTitleKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleAddTitle();
    }
  };

  const handleRemoveTitle = (titleToRemove: string): void => {
    dispatch({
      type: "SET_CUSTOM_PARAMS",
      payload: {
        params: { customCategoryTitles: customCategoryTitles.filter((t) => t !== titleToRemove) },
      },
    });
  };

  const handleSelectStrategy = (choice: (typeof STRATEGY_CHOICES)[number]): void => {
    setSelectedStrategy(choice.id);
    if (choice.needsAudioFeatures === true && !hydrateAudioFeatures) {
      setHydrateAudioFeatures(true);
    }
  };

  /* ── Derived AI progress display values ── */

  const aiPercent: number | null =
    aiProgress === null
      ? null
      : aiProgress.stage === "preparing"
        ? 2
        : aiProgress.stage === "categorizing"
          ? aiProgress.total > 0
            ? Math.min(94, 2 + Math.round((aiProgress.completed / aiProgress.total) * 92))
            : null
          : aiProgress.stage === "consolidating"
            ? 96
            : 99;

  const aiStageLabel: string =
    aiProgress === null
      ? ""
      : aiProgress.stage === "preparing"
        ? "Preparing your library for analysis…"
        : aiProgress.stage === "categorizing"
          ? aiProgress.total > 1
            ? `Analyzing your music — batch ${Math.min(aiProgress.completed + 1, aiProgress.total)} of ${aiProgress.total}`
            : "Analyzing your music…"
          : aiProgress.stage === "consolidating"
            ? "Merging results into your final playlists…"
            : "Almost done — assembling your playlists…";

  const selectedChoice = STRATEGY_CHOICES.find((c) => c.id === selectedStrategy);
  const customStrategyMissingTitles = selectedStrategy === "custom" && customCategoryTitles.length === 0;

  return (
    <div className={`flex flex-col gap-6 ${className}`}>
      {/* ════ Step 1 — Choose your music ════ */}
      <section
        className="rounded-2xl border border-zinc-800/80 bg-zinc-950 p-6"
        aria-labelledby="step-sources-heading"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
                hasTracks ? "bg-[#1DB954] text-black" : "border border-zinc-700 bg-zinc-900 text-zinc-300"
              }`}
            >
              {hasTracks ? "✓" : "1"}
            </span>
            <div>
              <h2 id="step-sources-heading" className="text-lg font-semibold text-white">
                Choose your music
              </h2>
              <p className="text-xs text-zinc-400">
                {hasTracks
                  ? `${cachedTracksCount.toLocaleString()} songs loaded from ${selectedSourceIds.length} ${selectedSourceIds.length === 1 ? "source" : "sources"}`
                  : "Pick which playlists to organize, then load them"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {hasTracks && !isSourcesExpanded && (
              <button
                type="button"
                onClick={() => setSourcesOpen(true)}
                className="inline-flex h-9 items-center rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs font-semibold text-zinc-200 transition-colors hover:bg-zinc-800 cursor-pointer"
              >
                Change sources
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                clearSession();
                dispatch({ type: "RESET_SESSION" });
                setSyncReport(null);
                setSourcesOpen(null);
              }}
              className="inline-flex h-9 items-center rounded-md px-3 text-xs font-medium text-zinc-500 transition-colors hover:text-red-300 cursor-pointer"
              title="Clear everything and start over"
            >
              Start over
            </button>
          </div>
        </div>

        {isSourcesExpanded && (
          <div className="mt-5 flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-zinc-300">
                {selectedSourceIds.length} of {availableSources.length || "…"} sources selected
                {expectedTotalTracks > 0 && (
                  <span className="text-zinc-500"> · about {expectedTotalTracks.toLocaleString()} songs</span>
                )}
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleSelectAllSources}
                  disabled={isSyncing || availableSources.length === 0}
                  className="h-8 rounded border border-zinc-700/80 bg-zinc-900/60 px-2.5 text-[11px] font-medium text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white disabled:opacity-40 cursor-pointer"
                >
                  Select all
                </button>
                <button
                  type="button"
                  onClick={handleResetToLikedSongs}
                  disabled={isSyncing || availableSources.length === 0}
                  className="h-8 rounded border border-zinc-700/80 bg-zinc-900/60 px-2.5 text-[11px] font-medium text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white disabled:opacity-40 cursor-pointer"
                >
                  Liked Songs only
                </button>
                <button
                  type="button"
                  onClick={() => { void loadSources(); }}
                  disabled={isLoadingSources || isSyncing}
                  className="flex h-8 w-8 items-center justify-center rounded border border-zinc-700/80 bg-zinc-900/60 text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white disabled:opacity-40 cursor-pointer"
                  title="Refresh playlist list from Spotify"
                >
                  <svg className={`h-3.5 w-3.5 ${isLoadingSources ? "animate-spin text-[#1DB954]" : ""}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                    <path d="M3 3v5h5" />
                    <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
                    <path d="M16 16h5v5" />
                  </svg>
                </button>
              </div>
            </div>

            {sourcesError !== null && (
              <div className="flex items-center justify-between rounded-lg border border-red-900/50 bg-red-950/20 px-3 py-2 text-xs text-red-300">
                <span>{sourcesError}</span>
                <button type="button" onClick={() => setSourcesError(null)} className="text-zinc-400 hover:text-white cursor-pointer">
                  Dismiss
                </button>
              </div>
            )}

            <div className="max-h-64 overflow-y-auto rounded-xl border border-zinc-800/80 bg-black/40 divide-y divide-zinc-800/40">
              {isLoadingSources && availableSources.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-3 py-8 text-center text-xs text-zinc-400">
                  <span className="h-5 w-5 animate-spin rounded-full border-2 border-[#1DB954] border-t-transparent" />
                  <span>Loading your playlists from Spotify…</span>
                </div>
              ) : availableSources.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-8 text-center text-xs text-zinc-400">
                  <span>No playlists loaded yet.</span>
                  <button
                    type="button"
                    onClick={() => { void loadSources(); }}
                    className="mt-1 text-[#1DB954] underline hover:text-[#1ed760] cursor-pointer"
                  >
                    Load playlists
                  </button>
                </div>
              ) : (
                availableSources.map((source, index) => {
                  const isSelected = selectedSourceIds.includes(source.id);
                  const isLikedSongs = source.id === "liked-songs";
                  const firstImage = source.images[0]?.url;
                  return (
                    <label
                      key={`${source.id}-${index}`}
                      className={`flex items-center justify-between gap-3 p-3 transition-colors cursor-pointer select-none ${
                        isSelected ? "bg-zinc-900/80" : "opacity-60 hover:opacity-100 hover:bg-zinc-900/40"
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => handleToggleSource(source.id)}
                          disabled={isSyncing}
                          className="h-4 w-4 rounded border-zinc-700 bg-zinc-900 accent-[#1DB954] cursor-pointer"
                        />
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-md border border-zinc-800 bg-zinc-900">
                          {firstImage ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img src={firstImage} alt="" className="h-full w-full object-cover" />
                          ) : isLikedSongs ? (
                            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-indigo-600 via-purple-600 to-pink-500 text-xs font-bold text-white">♥</div>
                          ) : (
                            <span className="text-xs text-zinc-600">♫</span>
                          )}
                        </div>
                        <span className={`truncate text-sm ${isLikedSongs ? "font-semibold text-[#1DB954]" : "text-zinc-200"}`}>
                          {source.name}
                        </span>
                      </div>
                      <span className="shrink-0 text-xs text-zinc-500">
                        {source.trackCount.toLocaleString()} songs
                      </span>
                    </label>
                  );
                })
              )}
            </div>

            <button
              type="button"
              onClick={() => { void handleStartSync(); }}
              disabled={isSyncing || selectedSourceIds.length === 0}
              className="inline-flex h-11 items-center justify-center gap-2 self-start rounded-md bg-[#1DB954] px-6 text-sm font-semibold text-black transition-colors hover:bg-[#1ed760] disabled:pointer-events-none disabled:opacity-40 cursor-pointer"
            >
              {isSyncing ? (
                <>
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-black border-t-transparent" />
                  <span>Loading your music…</span>
                </>
              ) : (
                <span>{hasTracks ? "Reload selected sources" : "Load my music"}</span>
              )}
            </button>
          </div>
        )}

        {/* Live sync progress */}
        {isSyncing && (
          <div className="mt-5 rounded-xl border border-zinc-800/80 bg-zinc-900/20 p-4">
            <SyncProgressBar status={syncStatus} />
            <p className="mt-2 text-[11px] text-zinc-500">
              Large libraries can take a minute or two — progress updates live as each page arrives.
            </p>
          </div>
        )}

        {/* One-line sync summary */}
        {!isSyncing && syncReport !== null && syncStatus.phase === "ready" && (
          <p className="mt-4 flex items-center gap-2 text-xs text-zinc-400">
            <svg className="h-4 w-4 shrink-0 text-[#1DB954]" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
              <path fillRule="evenodd" d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm3.857-9.809a.75.75 0 0 0-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 1 0-1.06 1.061l2.5 2.5a.75.75 0 0 0 1.137-.089l4-5.5Z" clipRule="evenodd" />
            </svg>
            <span>
              Loaded {syncReport.normalizedCount.toLocaleString()} of {syncReport.spotifyReportedTotal.toLocaleString()} songs
              {syncReport.skippedCount > 0 && ` · ${syncReport.skippedCount} unavailable songs skipped`}
              {syncReport.hydrated && " · sound analysis included"}
            </span>
          </p>
        )}

        {/* Sync error */}
        {syncStatus.phase === "error" && syncStatus.lastError !== null && (
          <div className="mt-4 flex flex-col gap-3 rounded-xl border border-red-900/50 bg-red-950/20 p-4 text-xs text-red-300 sm:flex-row sm:items-center sm:justify-between">
            <span>{syncStatus.lastError.message}</span>
            <button
              type="button"
              onClick={() => { void handleStartSync(); }}
              className="inline-flex items-center justify-center rounded border border-red-800 bg-red-900/40 px-3 py-1 text-[11px] font-semibold text-red-200 transition-colors hover:bg-red-900/60 cursor-pointer"
            >
              Try again
            </button>
          </div>
        )}
      </section>

      {/* ════ Step 2 — Create your playlists ════ */}
      <section
        className={`rounded-2xl border border-zinc-800/80 bg-zinc-950 p-6 transition-opacity ${hasTracks ? "" : "opacity-60"}`}
        aria-labelledby="step-organize-heading"
      >
        <div className="flex items-center gap-3">
          <span
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
              session.recommendations.length > 0
                ? "bg-[#1DB954] text-black"
                : "border border-zinc-700 bg-zinc-900 text-zinc-300"
            }`}
          >
            {session.recommendations.length > 0 ? "✓" : "2"}
          </span>
          <div>
            <h2 id="step-organize-heading" className="text-lg font-semibold text-white">
              Create your playlists
            </h2>
            <p className="text-xs text-zinc-400">
              {hasTracks
                ? "Choose how to group your music, then let the AI organize it"
                : "Load your music first, then set up your playlists here"}
            </p>
          </div>
        </div>

        <div className="mt-5 flex flex-col gap-5">
          {/* Strategy picker */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {STRATEGY_CHOICES.map((choice) => {
              const isSelected = selectedStrategy === choice.id;
              const isChoiceDisabled = isSyncing || isCategorizing || (choice.needsAudioFeatures === true && isSonicDisabled);
              return (
                <button
                  key={choice.id}
                  type="button"
                  onClick={() => !isChoiceDisabled && handleSelectStrategy(choice)}
                  disabled={isChoiceDisabled}
                  title={
                    choice.needsAudioFeatures === true && isSonicDisabled
                      ? "Sonic strategies are temporarily disabled because Spotify has restricted public access to structural audio analysis features."
                      : undefined
                  }
                  className={`flex flex-col items-start gap-1 rounded-xl border p-3.5 text-left transition-colors ${
                    isChoiceDisabled
                      ? "opacity-40 cursor-not-allowed border-zinc-800 bg-zinc-950"
                      : isSelected
                        ? "border-[#1DB954] bg-[#1DB954]/10 cursor-pointer"
                        : "border-zinc-800 bg-zinc-900/40 hover:border-zinc-700 hover:bg-zinc-900 cursor-pointer"
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className={`text-sm font-semibold ${isSelected ? "text-[#1DB954]" : "text-zinc-200"}`}>
                      {choice.label}
                    </span>
                    {choice.needsAudioFeatures === true && isSonicDisabled && (
                      <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold text-amber-400 uppercase tracking-wider">
                        Disabled
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] leading-snug text-zinc-400">{choice.hint}</span>
                </button>
              );
            })}
          </div>

          {/* Primary options row */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
              <div className="flex flex-col">
                <label htmlFor="target-count" className="text-sm font-medium text-zinc-200">
                  How many playlists?
                </label>
                <span className="text-[11px] text-zinc-500">Leave empty to let the AI decide (4–10)</span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="target-count"
                  type="number"
                  min="1"
                  max="50"
                  value={targetCategoryCount ?? ""}
                  onChange={(e) => handleTargetCountChange(e.target.value)}
                  placeholder="Auto"
                  disabled={isCategorizing}
                  className="h-9 w-20 rounded-md border border-zinc-800 bg-zinc-950 px-3 text-center text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-[#1DB954] focus:outline-none focus:ring-1 focus:ring-[#1DB954]"
                />
                {targetCategoryCount !== undefined && (
                  <button
                    type="button"
                    onClick={() => handleTargetCountChange("")}
                    className="text-xs text-zinc-500 hover:text-zinc-300 cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
              <div className="flex flex-col">
                <span className="text-sm font-medium text-zinc-200">Songs can repeat</span>
                <span className="text-[11px] text-zinc-500">Allow one song in several playlists</span>
              </div>
              <input
                type="checkbox"
                checked={allowOverlaps}
                disabled={isCategorizing}
                onChange={(e) =>
                  dispatch({ type: "SET_CUSTOM_PARAMS", payload: { params: { allowOverlaps: e.target.checked } } })
                }
                className="h-4 w-4 rounded border-zinc-700 bg-zinc-900 accent-[#1DB954] cursor-pointer"
              />
            </label>
          </div>

          <CustomizationPanel disabled={isCategorizing} />

          {/* Advanced options */}
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/20">
            <button
              type="button"
              onClick={() => setAdvancedOpen((prev) => !prev)}
              aria-expanded={advancedOpen}
              className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-medium text-zinc-300 transition-colors hover:text-white cursor-pointer"
            >
              <span>More options {customCategoryTitles.length > 0 && `· ${customCategoryTitles.length} custom ${customCategoryTitles.length === 1 ? "title" : "titles"}`}</span>
              <svg
                className={`h-4 w-4 transform transition-transform ${advancedOpen ? "rotate-180" : ""}`}
                fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
              </svg>
            </button>

            {advancedOpen && (
              <div className="flex flex-col gap-4 border-t border-zinc-800/60 p-4">
                <div className="flex flex-col gap-2">
                  <label htmlFor="custom-titles" className="text-sm font-medium text-zinc-200">
                    Name the playlists yourself
                  </label>
                  <span className="text-[11px] text-zinc-500">
                    The AI will use exactly these names (e.g. “Gym Anthems”, “Turkish Pop”). Works best with the Custom strategy.
                  </span>
                  <div className="flex gap-2">
                    <input
                      id="custom-titles"
                      type="text"
                      value={newTitleInput}
                      onChange={(e) => setNewTitleInput(e.target.value)}
                      onKeyDown={handleTitleKeyDown}
                      placeholder="Type a name and press Enter…"
                      disabled={isCategorizing}
                      className="h-9 flex-1 rounded-md border border-zinc-800 bg-zinc-950 px-3 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-[#1DB954] focus:outline-none focus:ring-1 focus:ring-[#1DB954]"
                    />
                    <button
                      type="button"
                      onClick={handleAddTitle}
                      className="inline-flex h-9 items-center rounded-md border border-zinc-700 bg-zinc-800 px-4 text-xs font-semibold text-zinc-200 transition-colors hover:bg-zinc-700 cursor-pointer"
                    >
                      Add
                    </button>
                  </div>
                  {customCategoryTitles.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {customCategoryTitles.map((title) => (
                        <span
                          key={title}
                          className="inline-flex items-center gap-1.5 rounded-full border border-zinc-700/80 bg-zinc-900 py-1 pl-3 pr-2 text-xs text-zinc-200"
                        >
                          <span>{title}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveTitle(title)}
                            className="rounded-full p-0.5 text-zinc-400 hover:text-red-400 cursor-pointer"
                            aria-label={`Remove ${title}`}
                          >
                            <svg className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor">
                              <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z" />
                            </svg>
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <AudioFeatureToggle
                  checked={hydrateAudioFeatures}
                  onChange={setHydrateAudioFeatures}
                  disabled={isSyncing || isCategorizing}
                />
              </div>
            )}
          </div>

          {/* Errors */}
          {categorizeError !== null && (
            <div className="flex items-center justify-between rounded-xl border border-red-900/50 bg-red-950/20 p-4 text-xs text-red-300">
              <span>{categorizeError}</span>
              <button type="button" onClick={() => setCategorizeError(null)} className="text-zinc-400 hover:text-white cursor-pointer">
                Dismiss
              </button>
            </div>
          )}

          {/* AI run progress */}
          {isCategorizing && aiProgress !== null && (
            <div className="flex flex-col gap-3 rounded-xl border border-[#1DB954]/30 bg-[#1DB954]/5 p-4">
              <div className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-2 font-medium text-zinc-100">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-[#1DB954]" />
                  {aiStageLabel}
                </span>
                {aiPercent !== null && (
                  <span className="font-mono text-xs text-[#1DB954]">{aiPercent}%</span>
                )}
              </div>
              <div
                className="h-2 w-full overflow-hidden rounded-full bg-zinc-900"
                role="progressbar"
                aria-valuenow={aiPercent ?? undefined}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="AI organization progress"
              >
                <div
                  className={`h-full bg-[#1DB954] transition-all duration-500 ease-out ${aiPercent === null ? "w-1/3 animate-pulse" : ""}`}
                  style={aiPercent !== null ? { width: `${aiPercent}%` } : undefined}
                />
              </div>
              <p className="text-[11px] text-zinc-400">
                Your music is analyzed in batches — large libraries can take a few minutes. Keep this tab open.
              </p>
            </div>
          )}

          {/* Completion cue */}
          {!isCategorizing && completedPlaylistCount !== null && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1DB954]/40 bg-[#1DB954]/10 p-4 animate-in fade-in duration-500">
              <span className="flex items-center gap-2 text-sm font-medium text-[#1DB954]">
                <svg className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                  <path fillRule="evenodd" d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm3.857-9.809a.75.75 0 0 0-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 1 0-1.06 1.061l2.5 2.5a.75.75 0 0 0 1.137-.089l4-5.5Z" clipRule="evenodd" />
                </svg>
                Done! {completedPlaylistCount} {completedPlaylistCount === 1 ? "playlist is" : "playlists are"} ready for review below.
              </span>
              <button
                type="button"
                onClick={() => document.getElementById("ai-results")?.scrollIntoView({ behavior: "smooth", block: "start" })}
                className="inline-flex h-8 items-center rounded-md bg-[#1DB954] px-3 text-xs font-semibold text-black transition-colors hover:bg-[#1ed760] cursor-pointer"
              >
                Jump to results
              </button>
            </div>
          )}

          {/* CTA */}
          <div className="flex flex-col items-start justify-between gap-3 border-t border-zinc-800/80 pt-5 sm:flex-row sm:items-center">
            <p className="text-xs text-zinc-500">
              {customStrategyMissingTitles
                ? "Tip: add your own playlist names under “More options” to guide the Custom strategy."
                : selectedChoice?.needsAudioFeatures === true && !hydrateAudioFeatures
                  ? "Tip: this strategy works best with sound analysis turned on (see “More options”)."
                  : hydrateAudioFeatures
                    ? "Sound analysis (energy, mood, danceability) will be included."
                    : `Organizing by ${selectedChoice?.label.toLowerCase() ?? "mood"}${targetCategoryCount !== undefined ? ` into ${targetCategoryCount} playlists` : ""}.`}
            </p>
            <button
              type="button"
              onClick={() => { void handleTriggerCategorization(); }}
              disabled={isSyncing || isCategorizing || !hasTracks}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-md bg-[#1DB954] px-6 text-sm font-semibold text-black transition-colors hover:bg-[#1ed760] active:bg-[#1aa34a] disabled:pointer-events-none disabled:opacity-40 sm:w-auto cursor-pointer"
            >
              {isCategorizing ? (
                <>
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-black border-t-transparent" />
                  <span>Organizing…</span>
                </>
              ) : (
                <span>{session.recommendations.length > 0 ? "Organize again" : "Organize my library"}</span>
              )}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
