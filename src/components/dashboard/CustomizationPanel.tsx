"use client";

import { useState, type ReactElement, type FormEvent, type KeyboardEvent } from "react";
import type {
  ClusterRecommendation,
  SpotifyTrack,
  SpotifyTrackId,
} from "@/types";
import { useSession, useSessionDispatch } from "@/context/SessionContext";

/**
 * Pre-execution AI customization panel allowing users to toggle between
 * Standard and Advanced customization modes, configuring target playlist counts,
 * custom category titles, and overlap allowances prior to LLM execution.
 */
export function CustomizationPanel(): ReactElement {
  const session = useSession();
  const dispatch = useSessionDispatch();

  const [mode, setMode] = useState<"standard" | "advanced">("standard");
  const [newTitleInput, setNewTitleInput] = useState<string>("");

  const { targetCategoryCount, customCategoryTitles = [], allowOverlaps } = session.customParams;

  const handleTargetCountChange = (val: string): void => {
    const num = parseInt(val, 10);
    const count = !Number.isNaN(num) && num > 0 ? num : undefined;
    dispatch({
      type: "SET_CUSTOM_PARAMS",
      payload: { params: { targetCategoryCount: count } },
    });
  };

  const handleAddTitle = (): void => {
    const trimmed = newTitleInput.trim();
    if (trimmed.length === 0) {
      return;
    }
    if (customCategoryTitles.includes(trimmed)) {
      setNewTitleInput("");
      return;
    }
    const updated = [...customCategoryTitles, trimmed];
    dispatch({
      type: "SET_CUSTOM_PARAMS",
      payload: { params: { customCategoryTitles: updated } },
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
    const updated = customCategoryTitles.filter((t) => t !== titleToRemove);
    dispatch({
      type: "SET_CUSTOM_PARAMS",
      payload: { params: { customCategoryTitles: updated } },
    });
  };

  const handleToggleOverlaps = (checked: boolean): void => {
    dispatch({
      type: "SET_CUSTOM_PARAMS",
      payload: { params: { allowOverlaps: checked } },
    });
  };

  return (
    <div className="mt-6 flex flex-col gap-4 rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-5 shadow-sm transition-all duration-300">
      {/* Mode Toggle Bar */}
      <div className="flex flex-col justify-between gap-3 border-b border-zinc-800/80 pb-4 sm:flex-row sm:items-center">
        <div>
          <h3 className="text-sm font-semibold tracking-tight text-zinc-100 sm:text-base">
            LLM Categorization Parameters
          </h3>
          <p className="mt-0.5 text-xs text-zinc-400">
            Configure clustering boundaries and prompt rules before running AI analysis.
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-900/80 p-1">
          <button
            type="button"
            onClick={() => setMode("standard")}
            className={`rounded-md px-3 py-1 font-mono text-xs font-semibold transition-all cursor-pointer ${
              mode === "standard"
                ? "bg-zinc-800 text-white shadow-sm"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Standard
          </button>
          <button
            type="button"
            onClick={() => setMode("advanced")}
            className={`rounded-md px-3 py-1 font-mono text-xs font-semibold transition-all cursor-pointer ${
              mode === "advanced"
                ? "bg-[#1DB954] text-black shadow-sm"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Advanced Customization
          </button>
        </div>
      </div>

      {/* Standard Mode Summary */}
      {mode === "standard" && (
        <div className="flex items-center gap-3 rounded-lg border border-zinc-800/50 bg-zinc-900/30 p-3.5 text-xs text-zinc-300">
          <svg
            className="h-4 w-4 shrink-0 text-[#1DB954]"
            viewBox="0 0 20 20"
            fill="currentColor"
            aria-hidden="true"
          >
            <path
              fillRule="evenodd"
              d="M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-7-4a1 1 0 1 1-2 0 1 1 0 0 1 2 0ZM9 9a.75.75 0 0 0 0 1.5h.253a.25.25 0 0 1 .244.304l-.459 2.066A1.75 1.75 0 0 0 10.747 15H11a.75.75 0 0 0 0-1.5h-.253a.25.25 0 0 1-.244-.304l.459-2.066A1.75 1.75 0 0 0 9.253 9H9Z"
              clipRule="evenodd"
            />
          </svg>
          <span>
            Standard mode uses optimized AI defaults: creates 4–10 playlists autonomously and assigns each track to exactly one category.
          </span>
        </div>
      )}

      {/* Advanced Mode Controls */}
      {mode === "advanced" && (
        <div className="flex flex-col gap-6 pt-1 animate-in fade-in duration-300">
          {/* Target Playlist Count */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col justify-center gap-1">
              <label htmlFor="target-count" className="text-xs font-semibold text-zinc-200">
                Target Playlist Count (Optional)
              </label>
              <span className="text-[11px] text-zinc-400">
                Guide the AI to produce roughly a specific number of playlists.
              </span>
            </div>
            <div className="flex items-center gap-3">
              <input
                id="target-count"
                type="number"
                min="1"
                max="25"
                value={targetCategoryCount ?? ""}
                onChange={(e) => handleTargetCountChange(e.target.value)}
                placeholder="Auto (4-10)"
                className="h-9 w-32 rounded-md border border-zinc-800 bg-zinc-900 px-3 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-[#1DB954] focus:outline-none focus:ring-1 focus:ring-[#1DB954]"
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

          {/* Custom Category Titles */}
          <div className="flex flex-col gap-3 border-t border-zinc-800/60 pt-4">
            <div className="flex flex-col gap-1">
              <label htmlFor="custom-titles" className="text-xs font-semibold text-zinc-200">
                Custom Playlist Titles (Optional)
              </label>
              <span className="text-[11px] text-zinc-400">
                Force the LLM to strictly use exact playlist names (e.g., &quot;Turkish Pop&quot;, &quot;Gym Anthems&quot;).
              </span>
            </div>

            <div className="flex gap-2">
              <input
                id="custom-titles"
                type="text"
                value={newTitleInput}
                onChange={(e) => setNewTitleInput(e.target.value)}
                onKeyDown={handleTitleKeyDown}
                placeholder="Type title and press Enter..."
                className="h-9 flex-1 rounded-md border border-zinc-800 bg-zinc-900 px-3 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-[#1DB954] focus:outline-none focus:ring-1 focus:ring-[#1DB954]"
              />
              <button
                type="button"
                onClick={handleAddTitle}
                className="inline-flex h-9 items-center justify-center rounded-md border border-zinc-700 bg-zinc-800 px-4 text-xs font-semibold text-zinc-200 transition-colors hover:bg-zinc-700 hover:text-white cursor-pointer"
              >
                Add Title
              </button>
            </div>

            {/* Tag Pills */}
            {customCategoryTitles.length > 0 ? (
              <div className="flex flex-wrap gap-2 pt-1">
                {customCategoryTitles.map((title) => (
                  <span
                    key={title}
                    className="inline-flex items-center gap-1.5 rounded-full border border-zinc-700/80 bg-zinc-900/90 py-1 pl-3 pr-2 text-xs font-medium text-zinc-200 shadow-sm"
                  >
                    <span>{title}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveTitle(title)}
                      className="rounded-full p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-red-400 cursor-pointer"
                      title={`Remove "${title}"`}
                      aria-label={`Remove ${title}`}
                    >
                      <svg className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor">
                        <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z" />
                      </svg>
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <span className="text-[11px] italic text-zinc-500">
                No custom titles added. The AI will autonomously name playlists based on library themes.
              </span>
            )}
          </div>

          {/* Overlaps Checkbox */}
          <div className="flex items-start gap-3 border-t border-zinc-800/60 pt-4">
            <input
              id="allow-overlaps"
              type="checkbox"
              checked={allowOverlaps}
              onChange={(e) => handleToggleOverlaps(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-zinc-700 bg-zinc-900 text-[#1DB954] focus:ring-0 focus:ring-offset-0 cursor-pointer"
            />
            <div className="flex flex-col gap-0.5">
              <label htmlFor="allow-overlaps" className="text-xs font-semibold text-zinc-200 cursor-pointer">
                Allow songs to appear in multiple playlists
              </label>
              <span className="text-[11px] text-zinc-400">
                When checked, tracks that fit multiple musical concepts can be assigned to more than one category without triggering duplicate errors.
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export interface RefinementInputBarProps {
  readonly recommendation: ClusterRecommendation;
  readonly trackMap: Readonly<Record<SpotifyTrackId, SpotifyTrack>>;
}

interface RefineApiResponse {
  readonly ok?: boolean;
  readonly value?: ClusterRecommendation;
  readonly error?: { readonly message?: string };
}

/**
 * Two-Pass AI Refinement Input Bar rendered at the bottom of the active categories view.
 * Accepts natural-language instructions (e.g., "Merge the two chill playlists into one")
 * and triggers a POST to `/api/refine` to update the active recommendation state.
 */
export function RefinementInputBar({
  recommendation,
  trackMap,
}: RefinementInputBarProps): ReactElement {
  const dispatch = useSessionDispatch();

  const [instruction, setInstruction] = useState<string>("");
  const [isRefining, setIsRefining] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const quickSuggestions: readonly string[] = [
    "Merge the two smallest playlists into one",
    "Separate workout tracks from chill songs",
    "Make playlist titles more creative and catchy",
    "Move all acoustic tracks into an Unplugged playlist",
  ];

  const handleRefineSubmit = async (e?: FormEvent): Promise<void> => {
    if (e !== undefined) {
      e.preventDefault();
    }
    const trimmed = instruction.trim();
    if (trimmed.length === 0 || isRefining) {
      return;
    }

    setIsRefining(true);
    setError(null);

    try {
      const response = await fetch("/api/refine", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tracks: Object.values(trackMap),
          currentState: recommendation,
          instruction: trimmed,
        }),
      });

      const data = (await response.json()) as RefineApiResponse;

      if (!response.ok || !data.ok || data.value === undefined) {
        setError(data.error?.message ?? "AI refinement failed to generate updated playlists.");
        setIsRefining(false);
        return;
      }

      dispatch({
        type: "SET_RECOMMENDATION",
        payload: {
          recommendation: data.value,
          makeActive: true,
        },
      });

      setInstruction("");
      setIsRefining(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Network error during AI refinement.");
      setIsRefining(false);
    }
  };

  return (
    <div className="mt-8 flex flex-col gap-4 rounded-2xl border border-zinc-800/90 bg-gradient-to-br from-zinc-950 via-zinc-900/60 to-zinc-950 p-6 shadow-xl">
      {/* Title & Description */}
      <div className="flex items-center gap-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#1DB954]/10 text-[#1DB954] border border-[#1DB954]/20">
          <svg
            className="h-5 w-5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 2v4" />
            <path d="m16.2 7.8 2.9-2.9" />
            <path d="M18 12h4" />
            <path d="m16.2 16.2 2.9 2.9" />
            <path d="M12 18v4" />
            <path d="m4.9 19.1 2.9-2.9" />
            <path d="M2 12h4" />
            <path d="m4.9 4.9 2.9 2.9" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        </div>
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-base font-semibold tracking-tight text-zinc-100">
              Two-Pass AI Refinement
            </h3>
            <span className="inline-flex items-center rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-amber-300 shadow-[0_0_10px_rgba(245,158,11,0.15)]">
              BETA
            </span>
          </div>
          <p className="text-xs text-zinc-400">
            Refine existing categories using natural language. Ask AI to merge, split, rename, or re-organize tracks.
          </p>
        </div>
      </div>

      {/* Beta Advisory Banner */}
      <div className="flex items-start gap-3 rounded-xl border border-amber-500/20 bg-gradient-to-r from-amber-500/10 via-amber-500/5 to-transparent p-3.5 text-xs text-amber-200/90 shadow-sm">
        <span className="text-amber-400 font-bold text-sm shrink-0 mt-0.5">⚠</span>
        <div className="flex flex-col gap-0.5">
          <span className="font-semibold text-amber-300">Beta Feature Notice</span>
          <span className="text-amber-200/80 leading-relaxed">
            Second-pass AI refinement is currently in Beta. For very large libraries or complex multi-track assignments, the AI may exceed output token limits and return an error.
          </span>
        </div>
      </div>

      {/* Error Banner */}
      {error !== null && (
        <div className="flex items-center justify-between rounded-xl border border-red-900/50 bg-red-950/20 p-3.5 text-xs text-red-300">
          <span>
            <strong>Refinement Error:</strong> {error}
          </span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-zinc-400 hover:text-white cursor-pointer font-semibold"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Refinement Input Form */}
      <form onSubmit={(e) => { void handleRefineSubmit(e); }} className="flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <input
            type="text"
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            disabled={isRefining}
            placeholder="e.g., 'Merge the two chill playlists into one' or 'Create a dedicated 80s playlist'..."
            className="h-11 w-full rounded-xl border border-zinc-800 bg-zinc-900/90 pl-4 pr-10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-[#1DB954] focus:outline-none focus:ring-1 focus:ring-[#1DB954] disabled:opacity-50"
          />
          {instruction.length > 0 && !isRefining && (
            <button
              type="button"
              onClick={() => setInstruction("")}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-300 cursor-pointer"
              title="Clear input"
            >
              <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z" />
              </svg>
            </button>
          )}
        </div>

        <button
          type="submit"
          disabled={isRefining || instruction.trim().length === 0}
          className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#1DB954] px-6 text-sm font-semibold text-black transition-all hover:bg-[#1ed760] active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40 cursor-pointer shrink-0 shadow-md shadow-[#1DB954]/10"
        >
          {isRefining ? (
            <>
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-black border-t-transparent" />
              <span>Refining Playlists...</span>
            </>
          ) : (
            <>
              <span>Refine with AI</span>
              <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                <path
                  fillRule="evenodd"
                  d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm3.857-9.809a.75.75 0 0 0-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 1 0-1.06 1.061l2.5 2.5a.75.75 0 0 0 1.137-.089l4-5.5Z"
                  clipRule="evenodd"
                />
              </svg>
            </>
          )}
        </button>
      </form>

      {/* Quick Suggestions */}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-500 mr-1">
          Suggestions:
        </span>
        {quickSuggestions.map((sug) => (
          <button
            key={sug}
            type="button"
            onClick={() => setInstruction(sug)}
            disabled={isRefining}
            className="rounded-full border border-zinc-800 bg-zinc-900/60 px-3 py-1 text-xs text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-200 disabled:opacity-40 cursor-pointer"
          >
            {sug}
          </button>
        ))}
      </div>
    </div>
  );
}
