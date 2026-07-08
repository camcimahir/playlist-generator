"use client";

import { useState, type ReactElement } from "react";
import type {
  AppErrorCode,
  CategoryId,
  ClusterRecommendation,
  PlaylistCategory,
  SpotifyPlaylistId,
} from "@/types";
import { useSession, useSessionDispatch } from "@/context/SessionContext";

export interface ExportExecutionPanelProps {
  readonly recommendation?: ClusterRecommendation | null;
  readonly className?: string;
}

type CategoryExportStatus = "idle" | "exporting" | "success" | "error";

interface CategoryExportState {
  readonly status: CategoryExportStatus;
  readonly error: { readonly message: string; readonly code: string } | null;
  readonly exportedId: SpotifyPlaylistId | null;
}

interface ExportApiResponseItem {
  readonly categoryId?: CategoryId;
  readonly ok?: boolean;
  readonly exportedPlaylistId?: SpotifyPlaylistId | null;
  readonly error?: { readonly code?: AppErrorCode; readonly message?: string } | null;
}

interface ExportApiResponse {
  readonly ok?: boolean;
  readonly value?: readonly ExportApiResponseItem[];
  readonly error?: { readonly code?: AppErrorCode; readonly message?: string } | null;
}

function isExportApiResponse(val: unknown): val is ExportApiResponse {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function getPlaylistUrl(id: string): string {
  return `https://open.spotify.com/playlist/${id.replace(/^spotify:playlist:/, "")}`;
}

/**
 * Export Execution Interface rendered on the dashboard.
 *
 * Provides a 'Batch Export to Spotify' trigger that iterates through categories
 * calling '/api/export', rendering real-time per-playlist checkmarks or actionable
 * retry buttons on partial errors ('spotify/export-failed').
 */
export function ExportExecutionPanel({
  recommendation: recommendationProp,
  className = "",
}: ExportExecutionPanelProps = {}): ReactElement | null {
  const session = useSession();
  const dispatch = useSessionDispatch();

  const activeRec =
    recommendationProp !== undefined && recommendationProp !== null
      ? recommendationProp
      : session.recommendations.find((r) => r.id === session.activeRecommendationId) ??
        session.recommendations[0] ??
        null;

  const [categoryStates, setCategoryStates] = useState<Readonly<Record<string, CategoryExportState>>>({});
  const [isBatchExporting, setIsBatchExporting] = useState<boolean>(false);
  const [generalError, setGeneralError] = useState<string | null>(null);

  if (activeRec === null) {
    return null;
  }

  const validCategories = activeRec.categories.filter((cat) => cat.trackIds.length > 0);
  const totalPlaylists = validCategories.length;
  const totalTracksCount = validCategories.reduce((acc, cat) => acc + cat.trackIds.length, 0);

  const getEffectiveState = (cat: PlaylistCategory): CategoryExportState => {
    const local = categoryStates[cat.id];
    if (local !== undefined) {
      return local;
    }
    if (cat.exportedPlaylistId !== null || cat.isConfirmed) {
      return {
        status: "success",
        error: null,
        exportedId: cat.exportedPlaylistId,
      };
    }
    return {
      status: "idle",
      error: null,
      exportedId: null,
    };
  };

  const exportedCount = validCategories.filter((cat) => {
    const st = getEffectiveState(cat);
    return st.status === "success" || cat.exportedPlaylistId !== null || cat.isConfirmed;
  }).length;

  const unexportedCategories = validCategories.filter((cat) => {
    const st = getEffectiveState(cat);
    return st.status !== "success" && cat.exportedPlaylistId === null && !cat.isConfirmed;
  });

  const unexportedCount = unexportedCategories.length;

  const exportSingleCategory = async (cat: PlaylistCategory): Promise<boolean> => {
    setGeneralError(null);
    setCategoryStates((prev) => ({
      ...prev,
      [cat.id]: { status: "exporting", error: null, exportedId: null },
    }));

    try {
      const response = await fetch("/api/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ categories: [cat] }),
      });

      let rawData: unknown;
      try {
        rawData = await response.json();
      } catch {
        rawData = null;
      }

      if (
        response.ok &&
        isExportApiResponse(rawData) &&
        rawData.ok === true &&
        rawData.value !== undefined &&
        rawData.value !== null &&
        rawData.value.length > 0
      ) {
        const item = rawData.value[0];
        if (item !== undefined && item.ok === true) {
          const exportedId = item.exportedPlaylistId ?? null;
          dispatch({
            type: "UPDATE_CATEGORY",
            payload: {
              recommendationId: activeRec.id,
              categoryId: cat.id,
              patch: {
                isConfirmed: true,
                exportedPlaylistId: exportedId,
              },
            },
          });

          setCategoryStates((prev) => ({
            ...prev,
            [cat.id]: { status: "success", error: null, exportedId },
          }));
          return true;
        }

        const errObj = item?.error ?? rawData.error;
        const errMsg = errObj?.message ?? "Spotify rejected playlist creation or track addition.";
        const errCode = errObj?.code ?? "spotify/export-failed";

        setCategoryStates((prev) => ({
          ...prev,
          [cat.id]: { status: "error", error: { message: errMsg, code: errCode }, exportedId: null },
        }));
        return false;
      }

      let errMsg = "An unexpected error occurred while exporting playlist to Spotify.";
      let errCode = "spotify/export-failed";
      if (isExportApiResponse(rawData) && rawData.error !== null && rawData.error !== undefined) {
        errMsg = rawData.error.message ?? errMsg;
        errCode = rawData.error.code ?? errCode;
      } else if (!response.ok) {
        errMsg = `HTTP ${response.status}: Failed to communicate with Spotify export service.`;
      }

      setCategoryStates((prev) => ({
        ...prev,
        [cat.id]: { status: "error", error: { message: errMsg, code: errCode }, exportedId: null },
      }));
      return false;
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : "Network or connection error during export.";
      setCategoryStates((prev) => ({
        ...prev,
        [cat.id]: { status: "error", error: { message: errMsg, code: "spotify/export-failed" }, exportedId: null },
      }));
      return false;
    }
  };

  const handleBatchExport = async (): Promise<void> => {
    if (isBatchExporting || unexportedCount === 0) {
      return;
    }

    setIsBatchExporting(true);
    setGeneralError(null);

    // Iterate through categories calling /api/export sequentially for real-time per-playlist checkmarks
    for (const category of unexportedCategories) {
      await exportSingleCategory(category);
    }

    setIsBatchExporting(false);
  };

  return (
    <section
      aria-label="Export Execution Interface"
      className={`relative overflow-hidden rounded-2xl border border-zinc-800/80 bg-gradient-to-br from-zinc-900/95 via-black to-zinc-950 p-6 md:p-8 shadow-2xl backdrop-blur-xl transition-all ${className}`}
    >
      {/* Background micro-glows */}
      <div className="pointer-events-none absolute -right-20 -top-20 h-72 w-72 rounded-full bg-[#1DB954]/10 blur-3xl" />
      <div className="pointer-events-none absolute -left-20 -bottom-20 h-72 w-72 rounded-full bg-emerald-500/5 blur-3xl" />

      <div className="relative z-10 flex flex-col gap-6">
        {/* Header Row */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-zinc-800/60 pb-5">
          <div className="flex items-start md:items-center gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#1DB954]/15 border border-[#1DB954]/30 text-[#1DB954] shadow-inner">
              <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
              </svg>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-lg font-bold tracking-tight text-white">
                  Step 4: Batch Export to Spotify
                </h3>
                <span className="rounded-full bg-zinc-800 px-2.5 py-0.5 text-[11px] font-bold text-zinc-300 border border-zinc-700/60">
                  {exportedCount}/{totalPlaylists} Exported
                </span>
              </div>
              <p className="text-xs text-zinc-400 mt-0.5">
                Turn your AI-authored categories into live Spotify playlists. Watch real-time checkmarks as each playlist builds.
              </p>
            </div>
          </div>

          {/* Batch Export Button */}
          <button
            type="button"
            onClick={handleBatchExport}
            disabled={isBatchExporting || unexportedCount === 0}
            className={`group relative overflow-hidden rounded-xl px-6 py-3 font-bold text-xs sm:text-sm tracking-wide transition-all duration-300 shadow-xl flex items-center justify-center gap-2.5 ${
              unexportedCount === 0
                ? "bg-emerald-950/40 text-emerald-400 border border-emerald-500/30 cursor-default"
                : isBatchExporting
                ? "bg-[#1DB954]/70 text-black cursor-wait animate-pulse shadow-[#1DB954]/20"
                : "bg-[#1DB954] text-black hover:bg-[#1ed760] hover:scale-[1.02] active:scale-[0.98] shadow-[#1DB954]/25 cursor-pointer"
            }`}
          >
            <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.72 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z" />
            </svg>
            <span>
              {unexportedCount === 0
                ? "All Playlists Exported to Spotify ✓"
                : isBatchExporting
                ? `Exporting Playlists... (${exportedCount}/${totalPlaylists})`
                : `Batch Export to Spotify (${unexportedCount} Playlists)`}
            </span>
          </button>
        </div>

        {generalError !== null && (
          <div className="rounded-xl border border-red-500/40 bg-red-950/20 p-3.5 text-xs text-red-300 flex items-center justify-between">
            <span className="flex items-center gap-2">
              ⚠️ <strong>Export Error:</strong> {generalError}
            </span>
            <button
              type="button"
              onClick={() => setGeneralError(null)}
              className="text-red-400 hover:text-white p-1 rounded transition-colors"
            >
              ×
            </button>
          </div>
        )}

        {/* Playlists Grid / List */}
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between px-1 text-xs font-semibold uppercase tracking-wider text-zinc-400">
            <span>Playlist Breakdown ({totalTracksCount} Total Tracks)</span>
            <span>Export Status</span>
          </div>

          <div className="flex flex-col gap-2.5">
            {validCategories.map((cat) => {
              const state = getEffectiveState(cat);
              const isExported = state.status === "success" || cat.exportedPlaylistId !== null || cat.isConfirmed;
              const isExporting = state.status === "exporting";
              const isError = state.status === "error";
              const exportedId = state.exportedId ?? cat.exportedPlaylistId;

              return (
                <div
                  key={cat.id}
                  className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 p-4 rounded-xl border transition-all duration-300 ${
                    isExported
                      ? "border-emerald-500/40 bg-emerald-950/15 shadow-sm"
                      : isError
                      ? "border-red-500/50 bg-red-950/20 shadow-md shadow-red-950/20"
                      : isExporting
                      ? "border-[#1DB954]/50 bg-zinc-900/90 animate-pulse"
                      : "border-zinc-800/80 bg-zinc-900/50 hover:border-zinc-700/80 hover:bg-zinc-900/80"
                  }`}
                >
                  {/* Left: Category Title & Info */}
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div
                      className="h-3 w-3 rounded-full shrink-0 shadow-sm"
                      style={{ backgroundColor: cat.color ?? "#1DB954" }}
                    />
                    <div className="flex flex-col min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm text-white truncate">{cat.name}</span>
                        <span className="rounded-full bg-zinc-800/90 px-2 py-0.5 text-[10px] font-semibold text-zinc-400 shrink-0">
                          {cat.trackIds.length} tracks
                        </span>
                      </div>
                      <p className="text-xs text-zinc-400 truncate mt-0.5 max-w-md" title={cat.description}>
                        {cat.description}
                      </p>
                    </div>
                  </div>

                  {/* Right: Real-time Checkmarks or Actionable Retry Buttons */}
                  <div className="flex items-center justify-end gap-3 shrink-0">
                    {isExported ? (
                      <div className="flex items-center gap-2.5">
                        <span className="flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-3 py-1 text-xs font-bold text-emerald-400 shadow-sm animate-in zoom-in-50 duration-300">
                          <svg className="h-3.5 w-3.5 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                          </svg>
                          <span>Exported</span>
                        </span>
                        {exportedId !== null && exportedId !== undefined && (
                          <a
                            href={getPlaylistUrl(exportedId)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-1 text-xs font-semibold text-zinc-300 hover:text-white bg-zinc-800/90 hover:bg-zinc-700/90 border border-zinc-700/60 px-3 py-1 rounded-full transition-all shadow-sm"
                          >
                            <span>Open on Spotify</span>
                            <span>↗</span>
                          </a>
                        )}
                      </div>
                    ) : isExporting ? (
                      <div className="flex items-center gap-2 text-xs font-semibold text-[#1DB954] bg-[#1DB954]/10 border border-[#1DB954]/20 px-3 py-1 rounded-full">
                        <span className="relative flex h-2 w-2">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#1DB954] opacity-75"></span>
                          <span className="relative inline-flex rounded-full h-2 w-2 bg-[#1DB954]"></span>
                        </span>
                        <span>Creating on Spotify...</span>
                      </div>
                    ) : isError ? (
                      <div className="flex flex-col sm:flex-row items-end sm:items-center gap-2">
                        <span
                          className="text-[11px] font-semibold text-red-400 bg-red-500/10 border border-red-500/20 px-2.5 py-1 rounded-lg max-w-[220px] truncate"
                          title={state.error?.message ?? "spotify/export-failed"}
                        >
                          ⚠️ {state.error?.message ?? "spotify/export-failed"}
                        </span>
                        <button
                          type="button"
                          onClick={() => exportSingleCategory(cat)}
                          disabled={isBatchExporting || isExporting}
                          className="flex items-center gap-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 px-3 py-1 text-xs font-bold text-red-200 hover:text-white transition-all shadow-sm cursor-pointer active:scale-95 shrink-0"
                        >
                          <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" />
                          </svg>
                          <span>Retry Export ↺</span>
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => exportSingleCategory(cat)}
                        disabled={isBatchExporting}
                        className="flex items-center gap-1.5 text-xs font-semibold text-zinc-400 hover:text-white bg-zinc-800/60 hover:bg-zinc-800 border border-zinc-700/60 px-3 py-1 rounded-lg transition-all cursor-pointer"
                      >
                        <span>Export Single</span>
                        <span>→</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
