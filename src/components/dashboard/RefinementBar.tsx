"use client";

import { useState, type ReactElement, type FormEvent } from "react";
import type {
  ClusterRecommendation,
  IsoDateTimeString,
  SpotifyTrack,
  SpotifyTrackId,
} from "@/types";
import { useSession, useSessionDispatch } from "@/context/SessionContext";

export interface RefinementBarProps {
  readonly recommendation?: ClusterRecommendation | null;
  readonly trackMap?: Readonly<Record<SpotifyTrackId, SpotifyTrack>>;
  readonly className?: string;
}

interface RefineApiResponse {
  readonly ok?: boolean;
  readonly value?: ClusterRecommendation;
  readonly error?: { readonly message?: string };
}

/**
 * Two-Pass Natural-Language AI Refinement Bar rendered on the dashboard.
 * Provides a text input where users can type natural-language adjustments
 * (e.g., 'Make categories more energetic'). On submission, sets a loading state,
 * dispatches a POST call to '/api/refine' passing current state and user prompt,
 * and dispatches the returned updated recommendation into React session context upon success.
 */
export function RefinementBar({
  recommendation: recommendationProp,
  trackMap: trackMapProp,
  className = "",
}: RefinementBarProps = {}): ReactElement | null {
  const session = useSession();
  const dispatch = useSessionDispatch();

  const activeRec =
    recommendationProp !== undefined
      ? recommendationProp
      : session.recommendations.find((r) => r.id === session.activeRecommendationId) ??
        session.recommendations[0] ??
        null;

  const trackMap = trackMapProp !== undefined ? trackMapProp : session.tracks;

  const [instruction, setInstruction] = useState<string>("");
  const [isRefining, setIsRefining] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  if (activeRec === null) {
    return null;
  }

  const quickSuggestions: readonly string[] = [
    "Make categories more energetic",
    "Merge the two smallest playlists into one",
    "Separate workout tracks from chill songs",
    "Move all acoustic tracks into an Unplugged playlist",
    "Make playlist titles more creative and catchy",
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

    const promptId = `refine_${Date.now()}`;
    dispatch({
      type: "ADD_REFINEMENT_PROMPT",
      payload: {
        prompt: {
          id: promptId,
          baseRecommendationId: activeRec.id,
          instruction: trimmed,
          createdAt: new Date().toISOString() as IsoDateTimeString,
        },
      },
    });

    try {
      const response = await fetch("/api/refine", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tracks: Object.values(trackMap),
          currentState: activeRec,
          instruction: trimmed,
          strictMode: session.customParams.strictMode,
        }),
      });

      const data = (await response.json()) as RefineApiResponse;

      if (!response.ok || !data.ok || data.value === undefined) {
        const errMsg = data.error?.message ?? "AI refinement failed to generate updated playlists.";
        setError(errMsg);
        setIsRefining(false);
        dispatch({
          type: "REMOVE_REFINEMENT_PROMPT",
          payload: { promptId },
        });
        return;
      }

      dispatch({
        type: "SET_RECOMMENDATION",
        payload: {
          recommendation: data.value,
          makeActive: true,
        },
      });

      dispatch({
        type: "REMOVE_REFINEMENT_PROMPT",
        payload: { promptId },
      });

      setInstruction("");
      setIsRefining(false);
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : "Network error during AI refinement.";
      setError(errMsg);
      setIsRefining(false);
      dispatch({
        type: "REMOVE_REFINEMENT_PROMPT",
        payload: { promptId },
      });
    }
  };

  return (
    <div
      className={`mt-8 flex flex-col gap-5 rounded-2xl border border-zinc-800/80 bg-gradient-to-br from-zinc-950 via-zinc-900/80 to-zinc-950 p-6 shadow-2xl transition-all duration-500 hover:border-zinc-700/80 ${className}`}
    >
      {/* Title & Description Header */}
      <div className="flex items-start justify-between gap-4 sm:items-center">
        <div className="flex items-center gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1DB954]/10 text-[#1DB954] border border-[#1DB954]/30 shadow-[0_0_15px_rgba(29,185,84,0.15)]">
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
            <div className="flex items-center gap-2.5">
              <h3 className="text-base font-bold tracking-tight text-zinc-100 sm:text-lg">
                Natural-Language AI Refinement
              </h3>
              <span className="inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-bold tracking-wide text-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.2)]">
                AI POWERED
              </span>
            </div>
            <p className="mt-0.5 text-xs text-zinc-400 sm:text-sm">
              Refine your playlists using natural language. Ask AI to merge categories, adjust energy levels, split eras, or rename vibes.
            </p>
          </div>
        </div>
      </div>

      {/* Beta Advisory Banner */}
      <div className="flex items-start gap-3 rounded-xl border border-amber-500/20 bg-gradient-to-r from-amber-500/10 via-amber-500/5 to-transparent p-3.5 text-xs text-amber-200/90 shadow-sm">
        <span className="text-amber-400 font-bold text-sm shrink-0 mt-0.5">⚠</span>
        <div className="flex flex-col gap-0.5">
          <span className="font-semibold text-amber-300">Beta Feature Notice</span>
          <span className="text-amber-200/80 leading-relaxed">
            Second-pass AI refinement is currently in Beta. For very large libraries or complex multi-track assignments, the AI may exceed output token limits.
          </span>
        </div>
      </div>

      {/* Error Banner */}
      {error !== null && (
        <div className="flex items-center justify-between rounded-xl border border-red-900/50 bg-red-950/30 p-4 text-xs text-red-300 animate-in fade-in duration-300">
          <div className="flex items-center gap-2.5">
            <svg className="h-4 w-4 shrink-0 text-red-400" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-8-5a.75.75 0 0 1 .75.75v4.5a.75.75 0 0 1-1.5 0v-4.5A.75.75 0 0 1 10 5Zm0 10a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" clipRule="evenodd" />
            </svg>
            <span>
              <strong>Refinement Error:</strong> {error}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            className="rounded-lg bg-red-900/40 px-2.5 py-1 text-zinc-300 hover:bg-red-900/60 hover:text-white cursor-pointer font-semibold transition-colors"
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
            placeholder="e.g., 'Make categories more energetic' or 'Merge chill playlists into one'..."
            className="h-12 w-full rounded-xl border border-zinc-800 bg-zinc-950/90 pl-4 pr-10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-[#1DB954] focus:outline-none focus:ring-2 focus:ring-[#1DB954]/30 disabled:opacity-50 transition-all duration-300 shadow-inner"
          />
          {instruction.length > 0 && !isRefining && (
            <button
              type="button"
              onClick={() => setInstruction("")}
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-300 cursor-pointer transition-colors"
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
          className="inline-flex h-12 items-center justify-center gap-2.5 rounded-xl bg-[#1DB954] px-7 text-sm font-semibold text-black transition-all duration-200 hover:bg-[#1ed760] hover:shadow-[0_0_20px_rgba(29,185,84,0.3)] active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40 cursor-pointer shrink-0 shadow-lg shadow-[#1DB954]/15"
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
            className="rounded-full border border-zinc-800/80 bg-zinc-900/70 px-3.5 py-1 text-xs text-zinc-400 transition-all duration-200 hover:border-[#1DB954]/40 hover:bg-[#1DB954]/10 hover:text-[#1DB954] disabled:opacity-40 cursor-pointer shadow-sm"
          >
            {sug}
          </button>
        ))}
      </div>
    </div>
  );
}
